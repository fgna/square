import { Injectable, UnauthorizedException, ConflictException, BadRequestException, ForbiddenException, Inject, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { JwtService, type JwtSignOptions } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { InvitesService } from '../invites/invites.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { REDIS_CLIENT } from '../redis/redis.module';
import { INVALID_VERIFICATION_LINK, RegistrationVerificationService } from './registration-verification.service';
import { isKnownDevice } from './known-device';
import * as argon2 from 'argon2';
import { v4 as uuidv4 } from 'uuid';
import { createHash, randomBytes } from 'crypto';
import type Redis from 'ioredis';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly MAX_LOGIN_ATTEMPTS = 10;
  private readonly LOGIN_ATTEMPT_WINDOW_SECS = 15 * 60;

  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private invitesService: InvitesService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Optional() private readonly verification?: RegistrationVerificationService,
  ) {}

  /**
   * Binds a refresh token to the client software, not to its network address:
   * phones switch between Wi-Fi and mobile data and providers hand out new
   * addresses daily, which used to end the session every few days.
   */
  static computeFingerprint(userAgent: string): string {
    return createHash('sha256').update(userAgent).digest('hex');
  }

  /** Fingerprint of refresh tokens issued with the address; still accepted until they rotate. */
  static legacyFingerprint(userAgent: string, ip: string): string {
    return createHash('sha256').update(`${userAgent}|${ip}`).digest('hex');
  }

  /**
   * Admin → Settings → "Allow sign-ups". When it is off, new accounts need an
   * invitation; this applies to e-mail registration and to Google/LinkedIn.
   */
  async signupsAllowed(): Promise<boolean> {
    return (await this.registrationPolicy()).allowSignups;
  }

  /**
   * "Require email verification" (#152) applies to sign-ups without an
   * invitation; an invitation already proves the address.
   */
  private async registrationPolicy(): Promise<{ allowSignups: boolean; requireEmailVerification: boolean }> {
    const settings = await this.prisma.platformSettings.findUnique({
      where: { id: 'default' },
      select: { allowSignups: true, requireEmailVerification: true },
    });
    return {
      allowSignups: settings?.allowSignups ?? true,
      requireEmailVerification: settings?.requireEmailVerification ?? false,
    };
  }

  /**
   * Entry point for POST /auth/register. With "Require email verification" on,
   * a sign-up without an invitation only sends a verification link; otherwise
   * (and for every invitation) the account is created at once, as before.
   */
  async signUp(dto: RegisterDto, fingerprint?: string) {
    if (!dto.inviteToken) {
      const policy = await this.registrationPolicy();
      if (policy.allowSignups && policy.requireEmailVerification) {
        if (!this.verification) throw new ServiceUnavailableException('Registration is temporarily unavailable');
        return this.verification.start(dto.email, dto.name, dto.password);
      }
    }
    return this.register(dto, fingerprint);
  }

  /** Creates the account immediately. Public sign-ups go through signUp(). */
  async register(dto: RegisterDto, fingerprint?: string) {
    const email = dto.email.toLowerCase().trim();

    if (!dto.inviteToken && !(await this.signupsAllowed())) {
      throw new ForbiddenException('Registration is by invitation only');
    }

    if (dto.inviteToken) {
      const invite = await this.invitesService.validateInvite(dto.inviteToken);
      if (invite.email.toLowerCase().trim() !== email) {
        throw new BadRequestException('Invite was issued for a different email address');
      }
    }

    const existing = await this.prisma.user.findUnique({
      where: { email },
    });

    if (existing) {
      // Return generic message to prevent email enumeration
      throw new ConflictException('Registration failed — please check your details or try again later');
    }

    const passwordHash = await argon2.hash(dto.password);

    const user = await this.prisma.user.create({
      data: {
        email,
        name: dto.name,
        passwordHash,
        // The invitation was sent to exactly this address.
        ...(dto.inviteToken && { emailVerifiedAt: new Date() }),
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        avatarUrl: true,
        membershipTier: true,
        createdAt: true,
      },
    });

    if (dto.inviteToken) {
      await this.invitesService.consumeInvite(dto.inviteToken);
    }

    const tokens = await this.generateTokens(user.id, user.email, user.role, fingerprint);

    return {
      user,
      ...tokens,
    };
  }

  /** Second step of verified registration: the emailed link creates the account and signs in. */
  async verifyRegistration(token: string, fingerprint?: string) {
    if (!this.verification) throw new ServiceUnavailableException('Registration is temporarily unavailable');
    const pending = await this.verification.consume(token);
    // Sign-ups may have been closed since the email was sent.
    if (!(await this.registrationPolicy()).allowSignups) {
      throw new ForbiddenException('Registration is by invitation only');
    }
    let user;
    try {
      user = await this.prisma.user.create({
        data: { email: pending.email, name: pending.name, passwordHash: pending.passwordHash, emailVerifiedAt: new Date() },
        select: { id: true, email: true, name: true, role: true, avatarUrl: true, membershipTier: true, createdAt: true },
      });
    } catch (error) {
      // The address was registered in the meantime (another link, invite or OAuth).
      if ((error as { code?: string }).code === 'P2002') throw new BadRequestException(INVALID_VERIFICATION_LINK);
      throw error;
    }
    const tokens = await this.generateTokens(user.id, user.email, user.role, fingerprint);
    return { user, ...tokens };
  }

  /** Verified when there is no password to check, so the answer takes equally long for every address. */
  private static readonly placeholderHash = argon2.hash(randomBytes(32));

  private static async verifyNothing(password: string): Promise<void> {
    await argon2.verify(await AuthService.placeholderHash, password);
  }

  async login(dto: LoginDto, fingerprint?: string, knownDevice?: string) {
    const email = dto.email.toLowerCase().trim();
    // Browsers that signed in to this account before count apart from everyone else:
    // strangers guessing its password cannot lock its owner out there.
    const counter = isKnownDevice(knownDevice, email) ? `known:${email}` : email;

    await this.checkLoginAttempts(counter);

    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user?.isActive || !user.passwordHash) {
      await AuthService.verifyNothing(dto.password);
      await this.recordFailedAttempt(counter);
      throw new UnauthorizedException('Invalid credentials');
    }

    const isPasswordValid = await argon2.verify(user.passwordHash, dto.password);
    if (!isPasswordValid) {
      await this.recordFailedAttempt(counter);
      throw new UnauthorizedException('Invalid credentials');
    }

    await this.clearLoginAttempts(counter);

    const tokens = await this.issueForCurrentPassword(user.id, user.email, user.role, user.passwordHash, fingerprint);

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        avatarUrl: user.avatarUrl,
        membershipTier: user.membershipTier,
      },
      ...tokens,
    };
  }

  /**
   * #113 parent unlock: a normal adult session for a member whose password the
   * caller has just verified. Same issuing path as sign-in, so a password reset
   * that lands meanwhile still wins.
   */
  async sessionForVerifiedPassword(
    user: { id: string; email: string; name: string; role: string; avatarUrl: string | null; membershipTier: string; passwordHash: string },
    fingerprint?: string,
  ) {
    const tokens = await this.issueForCurrentPassword(user.id, user.email, user.role, user.passwordHash, fingerprint);
    const { passwordHash: _hash, ...visible } = user;
    return { user: visible, ...tokens };
  }

  private async checkLoginAttempts(email: string): Promise<void> {
    try {
      const val = await this.redis.get(`login_attempts:${email}`);
      if (val && parseInt(val, 10) >= this.MAX_LOGIN_ATTEMPTS) {
        throw new UnauthorizedException('Too many login attempts. Please try again later.');
      }
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      this.logger.warn(`Redis unavailable — brute-force check skipped: ${(err as Error).message}`);
    }
  }

  private async recordFailedAttempt(email: string): Promise<void> {
    try {
      const key = `login_attempts:${email}`;
      const count = await this.redis.incr(key);
      if (count === 1) {
        await this.redis.expire(key, this.LOGIN_ATTEMPT_WINDOW_SECS);
      }
    } catch (err) {
      this.logger.warn(`Redis unavailable — attempt not recorded: ${(err as Error).message}`);
    }
  }

  private async clearLoginAttempts(email: string): Promise<void> {
    try {
      await this.redis.del(`login_attempts:${email}`);
    } catch (err) {
      this.logger.warn(`Redis unavailable — attempts not cleared: ${(err as Error).message}`);
    }
  }

  /** Any retry of a just-rotated token is accepted for this long (concurrent requests, a quick reload). */
  static readonly REFRESH_GRACE_MS = 20_000;
  /**
   * A browser whose rotation response was lost (a phone suspends the page while the refresh is in flight) still holds
   * the previous cookie. It may hand it in again for this long, but only while the successor has never been used:
   * once the successor rotates, the previous token is dead. Without this, the next refresh after the grace signed the
   * member out for no visible reason.
   */
  static readonly REFRESH_LOST_RESPONSE_MS = 60 * 60 * 1000;

  /** Whether a rotated token may be handed in again for its successor (see the two windows above). */
  static mayRetryRotated(
    consumed: { userId: string; rotatedAt: Date | null },
    successor: { userId: string; expiresAt: Date; replacedBy?: string | null } | null,
    now = Date.now(),
  ): boolean {
    if (!consumed.rotatedAt || !successor) return false;
    const age = now - consumed.rotatedAt.getTime();
    if (age < 0 || successor.userId !== consumed.userId || successor.expiresAt.getTime() <= now) return false;
    if (age <= AuthService.REFRESH_GRACE_MS) return true;
    return age <= AuthService.REFRESH_LOST_RESPONSE_MS && !successor.replacedBy;
  }

  async refresh(userId: string, email: string, role: string, oldRefreshToken: string, fingerprint?: string) {
    const old = await this.prisma.refreshToken.findUnique({ where: { token: oldRefreshToken } });
    if (!old || old.userId !== userId || old.expiresAt <= new Date()) {
      throw new UnauthorizedException('Refresh token already used or revoked');
    }

    // Exactly one concurrent request can rotate the token. The successor is
    // recorded in the same transaction, so interrupted responses can be retried.
    if (!old.replacedBy) {
      const rotated = await this.prisma.$transaction(async (db) => {
        // Same user-row lock as sign-in and password reset (#156): a reset either
        // waits for this rotation and then deletes its successor, or commits first
        // so the old token is already gone and nothing is rotated.
        await db.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
        const claimed = await db.refreshToken.updateMany({
          where: { token: oldRefreshToken, replacedBy: null },
          data: { rotatedAt: new Date() },
        });
        if (!claimed.count) return null;
        const tokens = await this.generateTokens(userId, email, role, fingerprint, db);
        await db.refreshToken.update({
          where: { token: oldRefreshToken },
          data: { replacedBy: tokens.refreshToken },
        });
        return tokens;
      });
      if (rotated) return rotated;
    }

    // Re-read after the competing transaction commits. Never mint a second
    // successor for a consumed token. The retry signs an access token, so it takes
    // the same user-row lock as rotation and password reset (#156): a reset that
    // committed first has deleted the successor; one that waits stamps
    // passwordChangedAt after this token was signed, so JwtStrategy rejects it.
    return this.prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      const consumed = await db.refreshToken.findUnique({ where: { token: oldRefreshToken } });
      if (!consumed?.replacedBy || !consumed.rotatedAt) {
        throw new UnauthorizedException('Refresh token already used or revoked');
      }
      const successor = await db.refreshToken.findUnique({ where: { token: consumed.replacedBy } });
      if (!successor || successor.userId !== userId) {
        throw new UnauthorizedException('Refresh token successor revoked');
      }
      if (!AuthService.mayRetryRotated(consumed, successor)) {
        throw new UnauthorizedException('Refresh token already used or revoked');
      }
      return {
        accessToken: this.jwtService.sign({ sub: userId, email, role }, {
          expiresIn: (process.env.JWT_EXPIRES_IN || '15m') as JwtSignOptions['expiresIn'],
          secret: process.env.JWT_SECRET,
        }),
        refreshToken: consumed.replacedBy,
      };
    });
  }

  /**
   * Deletes a refresh token and everything it was rotated into. Under the
   * user-row lock, so a rotation running meanwhile cannot leave a successor behind.
   */
  static async revokeSession(prisma: PrismaService, refreshToken: string): Promise<void> {
    const first = await prisma.refreshToken.findUnique({ where: { token: refreshToken }, select: { userId: true } });
    if (!first) return;
    await prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT id FROM "User" WHERE id = ${first.userId} FOR UPDATE`;
      // One rotation per access token lifetime for a week is well below the bound.
      let token: string | null = refreshToken;
      for (let i = 0; token && i < 5000; i++) {
        const record: { replacedBy: string | null } | null = await db.refreshToken.findUnique({ where: { token }, select: { replacedBy: true } });
        if (!record) break;
        await db.refreshToken.deleteMany({ where: { token } });
        token = record.replacedBy;
      }
    }, { timeout: 30_000 });
  }

  async logout(refreshToken: string) {
    // Also revoke the active descendant when a response to a rotation was lost,
    // so an old cookie cannot be used to reinstate the session after logout.
    await AuthService.revokeSession(this.prisma, refreshToken);
    return { message: 'Logged out successfully' };
  }

  /**
   * Issues a sign-in only if the verified password is still the current one.
   * The user row is locked for the check and the insert, and a password reset
   * updates that row before deleting refresh tokens, so a sign-in with the old
   * password that overlaps a reset either finishes first (and its refresh token
   * is deleted by the reset) or sees the new hash and is refused.
   */
  private async issueForCurrentPassword(userId: string, email: string, role: string, verifiedHash: string, fingerprint?: string) {
    return this.prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      const current = await db.user.findUnique({ where: { id: userId }, select: { passwordHash: true, isActive: true } });
      if (!current?.isActive || current.passwordHash !== verifiedHash) {
        throw new UnauthorizedException('Invalid credentials');
      }
      return this.generateTokens(userId, email, role, fingerprint, db);
    });
  }

  async generateTokens(userId: string, email: string, role: string, fingerprint?: string, db: { refreshToken: any } = this.prisma) {
    const payload = { sub: userId, email, role };

    const accessToken = this.jwtService.sign(payload, {
      expiresIn: (process.env.JWT_EXPIRES_IN || '15m') as JwtSignOptions['expiresIn'],
      secret: process.env.JWT_SECRET,
    });

    // jti (JWT ID) makes every refresh token unique even when signed within
    // the same second for the same user, preventing DB unique-constraint
    // collisions and enabling per-token revocation.
    // fhp (fingerprint hash) binds the token to a specific client, preventing
    // token replay from different browsers or IPs.
    const refreshPayload: Record<string, any> = { ...payload, jti: uuidv4() };
    if (fingerprint) {
      refreshPayload.fhp = fingerprint;
    }
    const refreshToken = this.jwtService.sign(
      refreshPayload,
      {
        expiresIn: (process.env.JWT_REFRESH_EXPIRES_IN || '7d') as JwtSignOptions['expiresIn'],
        secret: process.env.JWT_REFRESH_SECRET,
      },
    );

    // Purge expired tokens for this user to prevent unbounded token storage.
    await db.refreshToken.deleteMany({
      where: { userId, expiresAt: { lt: new Date() } },
    });

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    await db.refreshToken.create({
      data: {
        token: refreshToken,
        userId,
        expiresAt,
      },
    });

    return {
      accessToken,
      refreshToken,
    };
  }
}
