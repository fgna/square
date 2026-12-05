import { BadRequestException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes, createHash } from 'crypto';
import * as argon2 from 'argon2';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.module';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';

const TTL_SECONDS = 20 * 60;
const REQUEST_LOCK_SECONDS = 60;
const CONFIRMATION = { message: 'If an eligible account exists, a password reset email will be sent.' };
const INVALID_LINK = 'Invalid or expired reset link';
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The trusted public origin for reset links. It is configured, never derived
 * from request headers. HTTPS is required; plain HTTP is accepted only for a
 * loopback origin so isolated local acceptance runs work.
 */
export function trustedResetOrigin(raw: string | undefined): URL | null {
  if (!raw) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
  if (url.protocol === 'https:') return url;
  if (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)) return url;
  return null;
}

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

@Injectable()
export class PasswordRecoveryService {
  private readonly logger = new Logger(PasswordRecoveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  async request(emailInput: string) {
    const email = emailInput.toLowerCase().trim();
    // Recovery stays off without working email transport and a trusted public origin.
    const baseUrl = trustedResetOrigin(process.env.PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_APP_URL);
    if (!this.email.isConfigured || !baseUrl) return CONFIRMATION;

    // Fail closed if Redis is unavailable: no unthrottled reset email flood.
    try {
      const lockKey = 'password-reset:request:' + hashToken(email);
      if (await this.redis.set(lockKey, '1', 'EX', REQUEST_LOCK_SECONDS, 'NX') !== 'OK') return CONFIRMATION;
      const user = await this.prisma.user.findUnique({ where: { email }, select: { id: true, isActive: true, passwordHash: true } });
      if (!user?.isActive || !user.passwordHash) return CONFIRMATION;
      const token = randomBytes(32).toString('hex');
      const tokenKey = 'password-reset:token:' + hashToken(token);
      await this.redis.set(tokenKey, user.id, 'EX', TTL_SECONDS);
      const link = new URL('/reset-password', baseUrl);
      link.searchParams.set('token', token);
      const href = escapeHtml(link.toString());
      const delivered = await this.email.send({
        to: email,
        subject: 'Passwort zurücksetzen / Reset your password',
        html:
          '<p>Mit diesem Link kannst du dein Passwort zurücksetzen. Er ist 20 Minuten gültig und nur einmal verwendbar.</p>' +
          '<p><a href="' + href + '">Passwort zurücksetzen</a></p>' +
          '<p>Falls du das nicht angefordert hast, ignoriere diese E-Mail.</p><hr>' +
          '<p>Use this link to reset your password. It expires in 20 minutes and works once.</p>' +
          '<p><a href="' + href + '">Reset password</a></p>' +
          '<p>If you did not request this, ignore this email.</p>',
      });
      if (!delivered) {
        await this.redis.del(tokenKey);
        this.logger.warn('Password recovery delivery failed');
      }
    } catch {
      this.logger.warn('Password recovery request unavailable');
    }
    return CONFIRMATION;
  }

  async reset(token: string, password: string) {
    if (!/^[a-f0-9]{64}$/.test(token)) throw new BadRequestException(INVALID_LINK);
    if (password.length < 8 || password.length > 128) throw new BadRequestException('Invalid password length');
    // GETDEL is atomic: at most one request can consume a token.
    let userId: string | null;
    try {
      userId = await this.redis.call('GETDEL', 'password-reset:token:' + hashToken(token)) as string | null;
    } catch {
      throw new ServiceUnavailableException('Password reset temporarily unavailable');
    }
    if (!userId) throw new BadRequestException(INVALID_LINK);
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { isActive: true } });
    if (!user?.isActive) throw new BadRequestException(INVALID_LINK);
    const passwordHash = await argon2.hash(password);
    // passwordChangedAt rejects access tokens issued before this reset (see JwtStrategy);
    // deleting refresh tokens ends every signed-in session.
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash, passwordChangedAt: new Date() } }),
      this.prisma.refreshToken.deleteMany({ where: { userId } }),
    ]);
    return { message: 'Password updated. Please sign in again.' };
  }
}
