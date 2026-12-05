import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable,
  NotFoundException, ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'crypto';
import * as argon2 from 'argon2';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.module';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import {
  CHILD_ACCESS_TOKEN_TTL, ChildTokenClaims, DEVICE_IDLE_LIMIT_MS, MAX_PROFILES_PER_GUARDIAN, ProfileAvatar, avatarUrlFor,
} from './child-context';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const DEVICE_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UNLOCK_LIMIT = 5;
const UNLOCK_WINDOW_SECONDS = 15 * 60;
const PROFILE_FIELDS = { id: true, name: true, avatarUrl: true, isActive: true, createdAt: true } as const;

type Guardian = { id: string; email: string; name: string; role: string; avatarUrl: string | null; membershipTier: string; passwordHash: string };

/**
 * Managed child profiles (#113): a guardian creates profiles, turns a shared
 * device into a family device, children pick their profile there, and only the
 * guardian's password unlocks the adult account again. See
 * docs/design/MANAGED-CHILD-PROFILES.md.
 */
@Injectable()
export class FamilyService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private auth: AuthService,
    @Inject(REDIS_CLIENT) private redis: Redis,
  ) {}

  // ── Adult: profiles ──────────────────────────────────────────────────────

  listProfiles(guardianId: string) {
    return this.prisma.user.findMany({
      where: { guardianId, accountType: 'MANAGED_PROFILE' },
      select: PROFILE_FIELDS,
      orderBy: { createdAt: 'asc' },
    });
  }

  async createProfile(guardianId: string, password: string, name: string, avatar: ProfileAvatar) {
    await this.verifiedGuardian(guardianId, password);
    return this.prisma.$transaction(async (db) => {
      // Serialise concurrent creations so the limit holds.
      await db.$queryRaw`SELECT id FROM "User" WHERE id = ${guardianId} FOR UPDATE`;
      const count = await db.user.count({ where: { guardianId } });
      if (count >= MAX_PROFILES_PER_GUARDIAN) {
        throw new ConflictException(`At most ${MAX_PROFILES_PER_GUARDIAN} profiles per family`);
      }
      return db.user.create({
        data: {
          accountType: 'MANAGED_PROFILE',
          guardianId,
          name,
          avatarUrl: avatarUrlFor(avatar),
          email: null,
          passwordHash: null,
          role: 'MEMBER',
          // Profiles never receive email.
          emailDigest: 'NONE',
          calendarInvites: false,
          eventReminders: false,
          announcementEmails: false,
          journalReminder: 'off',
        },
        select: PROFILE_FIELDS,
      });
    });
  }

  async updateProfile(guardianId: string, profileId: string, password: string, changes: { name?: string; avatar?: ProfileAvatar; isActive?: boolean }) {
    await this.verifiedGuardian(guardianId, password);
    await this.ownProfile(guardianId, profileId);
    return this.prisma.user.update({
      where: { id: profileId },
      data: {
        ...(changes.name !== undefined && { name: changes.name }),
        ...(changes.avatar !== undefined && { avatarUrl: avatarUrlFor(changes.avatar) }),
        ...(changes.isActive !== undefined && { isActive: changes.isActive }),
      },
      select: PROFILE_FIELDS,
    });
  }

  /** Deletes the profile; its own data cascades with the user row. */
  async deleteProfile(guardianId: string, profileId: string, password: string) {
    await this.verifiedGuardian(guardianId, password);
    await this.ownProfile(guardianId, profileId);
    await this.prisma.$transaction([
      this.prisma.profileDevice.updateMany({ where: { guardianId, activeId: profileId }, data: { activeId: null, version: { increment: 1 } } }),
      this.prisma.user.delete({ where: { id: profileId } }),
    ]);
    return { deleted: true };
  }

  // ── Adult: devices ───────────────────────────────────────────────────────

  /**
   * Turns this device into a family device. Returns the device token for the
   * httpOnly cookie; the caller revokes the adult's refresh token on this device.
   */
  async startFamilyDevice(guardianId: string, password: string) {
    await this.verifiedGuardian(guardianId, password);
    const active = await this.prisma.user.count({ where: { guardianId, accountType: 'MANAGED_PROFILE', isActive: true } });
    if (!active) throw new BadRequestException('Create a profile first');
    const token = randomBytes(32).toString('base64url');
    // Adult access tokens still held by other tabs of this browser would bypass
    // the parent unlock, so every adult access token issued so far ends here.
    const [device] = await this.prisma.$transaction([
      this.prisma.profileDevice.create({ data: { guardianId, tokenHash: hashToken(token) }, select: { id: true } }),
      this.prisma.user.update({ where: { id: guardianId }, data: { accessTokensNotBefore: new Date() }, select: { id: true } }),
    ]);
    return { token, deviceId: device.id };
  }

  listDevices(guardianId: string) {
    return this.prisma.profileDevice.findMany({
      where: { guardianId, revokedAt: null, lastSeenAt: { gt: new Date(Date.now() - DEVICE_IDLE_LIMIT_MS) } },
      select: { id: true, createdAt: true, lastSeenAt: true },
      orderBy: { lastSeenAt: 'desc' },
    });
  }

  async revokeDevice(guardianId: string, deviceId: string) {
    const { count } = await this.prisma.profileDevice.updateMany({
      where: { id: deviceId, guardianId, revokedAt: null },
      data: { revokedAt: new Date(), activeId: null, version: { increment: 1 } },
    });
    if (!count) throw new NotFoundException('Device not found');
    return { revoked: true };
  }

  // ── Family device (cookie) ───────────────────────────────────────────────

  /** The profiles the picker shows: names and avatars only. */
  async deviceState(token: string | undefined) {
    const device = await this.device(token);
    const profiles = await this.prisma.user.findMany({
      where: { guardianId: device.guardianId, accountType: 'MANAGED_PROFILE', isActive: true },
      select: { id: true, name: true, avatarUrl: true },
      orderBy: { createdAt: 'asc' },
    });
    return { activeId: profiles.some((p) => p.id === device.activeId) ? device.activeId : null, profiles };
  }

  /** Selects a profile and mints its access token. Any token minted earlier on this device goes stale. */
  async select(token: string | undefined, profileId: string) {
    const device = await this.device(token);
    const profile = await this.prisma.user.findFirst({
      where: { id: profileId, guardianId: device.guardianId, accountType: 'MANAGED_PROFILE', isActive: true },
      select: { id: true, name: true, avatarUrl: true },
    });
    if (!profile) throw new NotFoundException('Profile not found');
    const updated = await this.prisma.profileDevice.update({
      where: { id: device.id },
      data: { activeId: profile.id, version: { increment: 1 }, lastSeenAt: new Date() },
      select: { version: true },
    });
    return { accessToken: this.childToken(profile.id, device.guardianId, device.id, updated.version), profile: { ...profile, managed: true } };
  }

  /** A fresh access token for the profile that is already active, without a switch. */
  async refresh(token: string | undefined) {
    const device = await this.device(token);
    if (!device.activeId) throw new UnauthorizedException('No profile selected');
    const profile = await this.prisma.user.findFirst({
      where: { id: device.activeId, guardianId: device.guardianId, accountType: 'MANAGED_PROFILE', isActive: true },
      select: { id: true, name: true, avatarUrl: true },
    });
    if (!profile) throw new UnauthorizedException('No profile selected');
    await this.prisma.profileDevice.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
    return { accessToken: this.childToken(profile.id, device.guardianId, device.id, device.version), profile: { ...profile, managed: true } };
  }

  /** Back to the picker: the current child's tokens go stale at once. */
  async picker(token: string | undefined) {
    const device = await this.device(token);
    await this.prisma.profileDevice.update({
      where: { id: device.id },
      data: { activeId: null, version: { increment: 1 }, lastSeenAt: new Date() },
    });
    return { picker: true };
  }

  /**
   * Parent unlock (D2: the guardian's account password). Counted per device and
   * per guardian: after 5 wrong passwords in 15 minutes the unlock is locked for
   * 15 minutes. On success the device stops being a family device and the
   * guardian gets a normal session.
   */
  async unlock(token: string | undefined, password: string, fingerprint?: string) {
    const device = await this.device(token);
    const keys = [`family-unlock:device:${device.id}`, `family-unlock:guardian:${device.guardianId}`];
    await this.checkUnlockLimit(keys);
    const guardian = await this.guardian(device.guardianId);
    if (!guardian.passwordHash || !(await argon2.verify(guardian.passwordHash, password))) {
      await this.countUnlockFailure(keys);
      throw new ForbiddenException('Password incorrect');
    }
    await this.redis.del(...keys).catch(() => undefined);
    const { count } = await this.prisma.profileDevice.updateMany({
      where: { id: device.id, revokedAt: null },
      data: { revokedAt: new Date(), activeId: null, version: { increment: 1 } },
    });
    if (!count) throw new UnauthorizedException('Family device signed out');
    return this.auth.sessionForVerifiedPassword(guardian as Guardian, fingerprint);
  }

  // ── Internals ────────────────────────────────────────────────────────────

  private childToken(sub: string, act: string, dev: string, cv: number): string {
    const claims: ChildTokenClaims = { sub, act, dev, cv, ctx: 'child', role: 'MEMBER' };
    return this.jwt.sign(claims, { expiresIn: CHILD_ACCESS_TOKEN_TTL, secret: process.env.JWT_SECRET });
  }

  private async guardian(id: string) {
    const guardian = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, email: true, name: true, role: true, avatarUrl: true, membershipTier: true, passwordHash: true, isActive: true, accountType: true, passwordChangedAt: true },
    });
    if (!guardian?.isActive || guardian.accountType === 'MANAGED_PROFILE') throw new UnauthorizedException('Family device signed out');
    return guardian;
  }

  /** Re-entered password for family changes. Accounts without a password must set one first. */
  private async verifiedGuardian(id: string, password: string) {
    const guardian = await this.guardian(id);
    if (!guardian.passwordHash) throw new BadRequestException('Set an account password first');
    if (!(await argon2.verify(guardian.passwordHash, password))) throw new ForbiddenException('Password incorrect');
    return guardian;
  }

  private async ownProfile(guardianId: string, profileId: string) {
    const profile = await this.prisma.user.findFirst({ where: { id: profileId, guardianId, accountType: 'MANAGED_PROFILE' }, select: { id: true } });
    if (!profile) throw new NotFoundException('Profile not found');
  }

  /** The family device behind the cookie, if it is still valid. */
  private async device(token: string | undefined) {
    if (!token || !DEVICE_TOKEN.test(token)) throw new UnauthorizedException('No family device');
    const device = await this.prisma.profileDevice.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!device || device.revokedAt || Date.now() - device.lastSeenAt.getTime() > DEVICE_IDLE_LIMIT_MS) {
      throw new UnauthorizedException('Family device signed out');
    }
    const guardian = await this.guardian(device.guardianId);
    // A guardian password reset (#88) signs out every family device created before it.
    if (guardian.passwordChangedAt && device.createdAt <= guardian.passwordChangedAt) {
      throw new UnauthorizedException('Family device signed out');
    }
    return device;
  }

  private async checkUnlockLimit(keys: string[]) {
    let counts: (string | null)[];
    try {
      counts = await this.redis.mget(...keys);
    } catch {
      throw new ServiceUnavailableException('Unlock temporarily unavailable');
    }
    if (counts.some((c) => Number(c) >= UNLOCK_LIMIT)) {
      throw new HttpException('Too many attempts. Try again in 15 minutes.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  private async countUnlockFailure(keys: string[]) {
    try {
      for (const key of keys) {
        const count = await this.redis.incr(key);
        // The window starts with the first failure; reaching the limit locks for a full window.
        if (count === 1 || count === UNLOCK_LIMIT) await this.redis.expire(key, UNLOCK_WINDOW_SECONDS);
      }
    } catch {
      throw new ServiceUnavailableException('Unlock temporarily unavailable');
    }
  }
}
