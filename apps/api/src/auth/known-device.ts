import { createHmac, timingSafeEqual } from 'crypto';
import type { Response } from 'express';

/**
 * Marks a browser in which somebody signed in to an account with its password.
 * It grants nothing: failed sign-ins from there are only counted apart from
 * those of strangers (see AuthService.login). It names no address or member.
 */
export const KNOWN_DEVICE_COOKIE = 'known_device';
const LIFETIME_MS = 180 * 24 * 60 * 60 * 1000;

function seal(email: string, expires: number): string {
  const secret = process.env.JWT_REFRESH_SECRET || 'default-refresh-secret';
  return createHmac('sha256', secret).update(`known-device:${email}:${expires}`).digest('hex');
}

const normalized = (email: string) => email.toLowerCase().trim();

export function knownDeviceValue(email: string, now = Date.now()): string {
  const expires = now + LIFETIME_MS;
  return `${expires}.${seal(normalized(email), expires)}`;
}

export function isKnownDevice(value: unknown, email: string, now = Date.now()): boolean {
  const match = typeof value === 'string' ? /^(\d{1,15})\.([a-f0-9]{64})$/.exec(value) : null;
  if (!match || Number(match[1]) <= now) return false;
  return timingSafeEqual(Buffer.from(match[2]), Buffer.from(seal(normalized(email), Number(match[1]))));
}

export function setKnownDeviceCookie(res: Response, email: string): void {
  res.cookie(KNOWN_DEVICE_COOKIE, knownDeviceValue(email), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: LIFETIME_MS,
    path: '/api/auth/login',
  });
}
