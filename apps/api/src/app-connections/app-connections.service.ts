import {
  ConflictException, Inject, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes, randomInt } from 'crypto';
import type Redis from 'ioredis';
import { instanceCapabilities } from '../config/capabilities';
import { apiPlugins } from '../plugins/registry.generated';
import { PrismaService } from '../prisma/prisma.service';
import { REDIS_CLIENT } from '../redis/redis.module';
import { APP_KEY_PREFIX } from './app-key';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
/** Without characters that are easily confused when typed on a phone. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 8;
export const CODE_SECONDS = 10 * 60;
export const MAX_CONNECTIONS = 10;
/** Longer than summer holidays; every use counts again from the start. */
export const APP_IDLE_LIMIT_MS = 90 * 24 * 60 * 60 * 1000;
const SEEN_EVERY_MS = 60 * 60 * 1000;

export type AppPlugins = { id: string; childProfiles?: true; apps?: true }[];
export const APP_PLUGINS = Symbol('app plugins');
export const installedAppPlugins: AppPlugins = apiPlugins;

const MEMBER = {
  id: true, name: true, email: true, avatarUrl: true, membershipTier: true, isActive: true, accountType: true,
  passwordChangedAt: true, guardian: { select: { isActive: true, passwordChangedAt: true } },
} as const;

/** Connects a plugin's native app: a signed-in member gets a short code, the app swaps it for its own key. */
@Injectable()
export class AppConnectionsService {
  constructor(
    private prisma: PrismaService,
    @Inject(REDIS_CLIENT) private redis: Redis,
    @Inject(APP_PLUGINS) private plugins: AppPlugins,
  ) {}

  async createCode(userId: string, managed: boolean, pluginId: string) {
    this.checkPlugin(pluginId, managed);
    await this.prisma.appConnection.deleteMany({ where: { userId, lastSeenAt: { lt: new Date(Date.now() - APP_IDLE_LIMIT_MS) } } });
    if ((await this.prisma.appConnection.count({ where: { userId } })) >= MAX_CONNECTIONS) {
      throw new ConflictException(`At most ${MAX_CONNECTIONS} connected apps`);
    }
    const code = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    const mine = `app-code-of:${userId}:${pluginId}`;
    try {
      // Only the newest code counts.
      const previous = await this.redis.getset(mine, sha256(code));
      if (previous) await this.redis.del(`app-code:${previous}`);
      await this.redis.expire(mine, CODE_SECONDS);
      await this.redis.set(`app-code:${sha256(code)}`, JSON.stringify({ userId, pluginId, at: Date.now() }), 'EX', CODE_SECONDS);
    } catch {
      throw new ServiceUnavailableException('Connecting an app is temporarily unavailable');
    }
    return { code, expiresInSeconds: CODE_SECONDS };
  }

  /** A code works once. */
  async claim(input: string) {
    const code = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
    let stored: string | null;
    try {
      stored = await this.redis.getdel(`app-code:${sha256(code)}`);
    } catch {
      throw new ServiceUnavailableException('Connecting an app is temporarily unavailable');
    }
    if (!stored) throw new NotFoundException('Code unknown or expired');
    const { userId, pluginId, at } = JSON.parse(stored) as { userId: string; pluginId: string; at: number };
    const user = await this.member(userId, new Date(at), pluginId).catch(() => {
      throw new NotFoundException('Code unknown or expired');
    });
    const key = APP_KEY_PREFIX + randomBytes(32).toString('base64url');
    await this.prisma.appConnection.create({ data: { userId, pluginId, keyHash: sha256(key) } });
    return { key, pluginId, memberId: user.id, name: user.name };
  }

  async authenticate(key: string) {
    const connection = await this.prisma.appConnection.findUnique({ where: { keyHash: sha256(key) } });
    const idle = connection ? Date.now() - connection.lastSeenAt.getTime() : Infinity;
    if (!connection || idle > APP_IDLE_LIMIT_MS) throw new UnauthorizedException('App not connected');
    const user = await this.member(connection.userId, connection.createdAt, connection.pluginId);
    if (idle > SEEN_EVERY_MS) {
      await this.prisma.appConnection.updateMany({ where: { id: connection.id }, data: { lastSeenAt: new Date() } });
    }
    return { user, connection };
  }

  /** An adult sees the apps of the own account and of the child profiles. */
  async list(userId: string) {
    const rows = await this.prisma.appConnection.findMany({
      where: { ...this.owned(userId), lastSeenAt: { gt: new Date(Date.now() - APP_IDLE_LIMIT_MS) } },
      select: { id: true, pluginId: true, createdAt: true, lastSeenAt: true, userId: true, user: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(({ userId: member, user, ...row }) => ({ ...row, childName: member === userId ? null : user.name }));
  }

  async withdraw(userId: string, id: string) {
    const { count } = await this.prisma.appConnection.deleteMany({ where: { id, ...this.owned(userId) } });
    if (!count) throw new NotFoundException('App not found');
    return { withdrawn: true };
  }

  async disconnect(id: string) {
    await this.prisma.appConnection.deleteMany({ where: { id } });
    return { withdrawn: true };
  }

  private owned(userId: string) {
    return { user: { OR: [{ id: userId }, { guardianId: userId, accountType: 'MANAGED_PROFILE' as const }] } };
  }

  private checkPlugin(pluginId: string, managed: boolean) {
    const plugin = this.plugins.find((p) => p.id === pluginId);
    if (!plugin?.apps || (managed && !plugin.childProfiles)) throw new NotFoundException('No app for this plugin');
  }

  /** The member as CurrentUser() shows it, if a grant from `since` still counts. */
  private async member(id: string, since: Date, pluginId: string) {
    const found = await this.prisma.user.findUnique({ where: { id }, select: MEMBER });
    const managed = found?.accountType === 'MANAGED_PROFILE';
    // A reset password (#88) ends every grant given before it, for the children's apps as well.
    const adult = managed ? found?.guardian : found;
    if (!found?.isActive || !adult?.isActive || (adult.passwordChangedAt && since <= adult.passwordChangedAt) ||
        (managed && !instanceCapabilities.has('managed-profiles'))) {
      throw new UnauthorizedException('App not connected');
    }
    this.checkPlugin(pluginId, managed);
    // An app never acts as an administrator.
    return {
      id: found.id, name: found.name, email: managed ? null : found.email, role: 'MEMBER', avatarUrl: found.avatarUrl,
      membershipTier: found.membershipTier, profile: { managed },
    };
  }
}
