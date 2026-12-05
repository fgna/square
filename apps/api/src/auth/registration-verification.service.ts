import { BadRequestException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes, createHash } from 'crypto';
import * as argon2 from 'argon2';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.module';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { trustedResetOrigin } from './password-recovery.service';

const TTL_SECONDS = 24 * 60 * 60;
const REQUEST_LOCK_SECONDS = 60;
export const INVALID_VERIFICATION_LINK = 'Invalid or expired verification link';
/** Same body for new, existing and rate-limited addresses: nothing about accounts leaks. */
export const VERIFICATION_PENDING = {
  verificationRequired: true as const,
  message: 'Check your email to finish creating your account.',
};
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export interface PendingRegistration {
  email: string;
  name: string;
  passwordHash: string;
}

/**
 * Verified public registration (Square #152). The account is created only when
 * the emailed link is opened, so an address nobody controls never becomes a
 * member and the register response cannot reveal whether an address exists.
 */
@Injectable()
export class RegistrationVerificationService {
  private readonly logger = new Logger(RegistrationVerificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  /** Verification needs working email and a trusted origin; otherwise it fails closed. */
  private origin(): URL {
    const origin = trustedResetOrigin(process.env.PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_APP_URL);
    if (!this.email.isConfigured || !origin) {
      throw new ServiceUnavailableException('Registration is temporarily unavailable');
    }
    return origin;
  }

  async start(emailInput: string, name: string, password: string) {
    const email = emailInput.toLowerCase().trim();
    const origin = this.origin();
    // Hash first on every path so response time does not depend on the address.
    const passwordHash = await argon2.hash(password);
    try {
      const lockKey = 'registration:request:' + hash(email);
      if (await this.redis.set(lockKey, '1', 'EX', REQUEST_LOCK_SECONDS, 'NX') !== 'OK') return VERIFICATION_PENDING;
      const existing = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
      if (existing) {
        await this.notifyExisting(email, origin);
        return VERIFICATION_PENDING;
      }
      const token = randomBytes(32).toString('hex');
      const tokenKey = 'registration:token:' + hash(token);
      const pending: PendingRegistration = { email, name, passwordHash };
      await this.redis.set(tokenKey, JSON.stringify(pending), 'EX', TTL_SECONDS);
      const link = new URL('/verify-email', origin);
      link.searchParams.set('token', token);
      const href = escapeHtml(link.toString());
      const delivered = await this.email.send({
        to: email,
        subject: 'E-Mail-Adresse bestätigen / Confirm your email address',
        html:
          '<p>Bitte bestätige deine E-Mail-Adresse, um dein Konto anzulegen. Der Link ist 24 Stunden gültig und nur einmal verwendbar.</p>' +
          '<p><a href="' + href + '">E-Mail-Adresse bestätigen</a></p>' +
          '<p>Falls du dich nicht registriert hast, ignoriere diese E-Mail.</p><hr>' +
          '<p>Please confirm your email address to create your account. The link is valid for 24 hours and works once.</p>' +
          '<p><a href="' + href + '">Confirm email address</a></p>' +
          '<p>If you did not sign up, ignore this email.</p>',
      });
      if (!delivered) {
        await this.redis.del(tokenKey);
        this.logger.warn('Registration verification delivery failed');
      }
    } catch {
      this.logger.warn('Registration verification request unavailable');
    }
    return VERIFICATION_PENDING;
  }

  /** Tells the real owner of an existing account; the requester sees the usual response. */
  private async notifyExisting(email: string, origin: URL) {
    const login = escapeHtml(new URL('/login', origin).toString());
    const forgot = escapeHtml(new URL('/forgot-password', origin).toString());
    await this.email.send({
      to: email,
      subject: 'Du hast bereits ein Konto / You already have an account',
      html:
        '<p>Jemand wollte mit dieser E-Mail-Adresse ein neues Konto anlegen. Es gibt bereits eines.</p>' +
        '<p><a href="' + login + '">Anmelden</a> · <a href="' + forgot + '">Passwort vergessen?</a></p>' +
        '<p>Falls du das nicht warst, kannst du diese E-Mail ignorieren.</p><hr>' +
        '<p>Someone tried to create a new account with this email address. One already exists.</p>' +
        '<p><a href="' + login + '">Sign in</a> · <a href="' + forgot + '">Forgot password?</a></p>' +
        '<p>If this was not you, you can ignore this email.</p>',
    });
  }

  /** Consumes the token atomically: a link works at most once. */
  async consume(token: string): Promise<PendingRegistration> {
    if (!/^[a-f0-9]{64}$/.test(token)) throw new BadRequestException(INVALID_VERIFICATION_LINK);
    let raw: string | null;
    try {
      raw = await this.redis.call('GETDEL', 'registration:token:' + hash(token)) as string | null;
    } catch {
      throw new ServiceUnavailableException('Registration is temporarily unavailable');
    }
    if (!raw) throw new BadRequestException(INVALID_VERIFICATION_LINK);
    try {
      const pending = JSON.parse(raw) as PendingRegistration;
      if (typeof pending.email === 'string' && typeof pending.name === 'string' && typeof pending.passwordHash === 'string') return pending;
    } catch { /* fall through */ }
    throw new BadRequestException(INVALID_VERIFICATION_LINK);
  }
}
