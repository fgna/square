import { describe, expect, it, vi } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { JwtStrategy, issuedAfter } from './jwt.strategy';

const baseUser = { id: 'u1', email: 'a@example.org', name: 'A', role: 'MEMBER', isActive: true, avatarUrl: null, membershipTier: null };

function strategyFor(user: Record<string, unknown> | null) {
  const prisma = { user: { findUnique: vi.fn().mockResolvedValue(user) } };
  return new JwtStrategy(prisma as any);
}

describe('JwtStrategy password-change invalidation (#88)', () => {
  const changedAt = new Date('2026-12-05T12:00:00.500Z');
  const changedSec = Math.floor(changedAt.getTime() / 1000);

  it('keeps existing sessions valid for users who never changed their password', async () => {
    const user = await strategyFor({ ...baseUser, passwordChangedAt: null }).validate({ sub: 'u1', email: 'a', role: 'MEMBER', iat: 1 });
    // Adults are marked as not managed (#113); internal fields never leak.
    expect(user).toEqual({ ...baseUser, profile: { managed: false } });
    expect(user).not.toHaveProperty('passwordChangedAt');
    expect(user).not.toHaveProperty('accountType');
  });

  it('rejects tokens issued before or in the same second as the change', async () => {
    const strategy = strategyFor({ ...baseUser, passwordChangedAt: changedAt });
    await expect(strategy.validate({ sub: 'u1', email: 'a', role: 'MEMBER', iat: changedSec - 60 })).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(strategy.validate({ sub: 'u1', email: 'a', role: 'MEMBER', iat: changedSec })).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(strategy.validate({ sub: 'u1', email: 'a', role: 'MEMBER' })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('accepts tokens issued after the change', async () => {
    const strategy = strategyFor({ ...baseUser, passwordChangedAt: changedAt });
    await expect(strategy.validate({ sub: 'u1', email: 'a', role: 'MEMBER', iat: changedSec + 1 })).resolves.toEqual({ ...baseUser, profile: { managed: false } });
  });

  it('issuedAfter compares second-resolution iat strictly', () => {
    expect(issuedAfter(undefined, changedAt)).toBe(false);
    expect(issuedAfter(changedSec, changedAt)).toBe(false);
    expect(issuedAfter(changedSec + 1, changedAt)).toBe(true);
  });
});
