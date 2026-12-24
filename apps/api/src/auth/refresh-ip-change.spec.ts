import { describe, expect, it, vi } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { JwtRefreshStrategy } from './strategies/jwt-refresh.strategy';
import { AuthService } from './auth.service';

const UA = 'Mozilla/5.0 (Linux; Android 16; wv) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36';

function setup(ip: string, userAgent = UA) {
  const req = { cookies: { refresh_token: 'current' }, headers: { 'user-agent': userAgent }, ip };
  const records = new Map<string, any>([['current', {
    token: 'current', userId: 'user1', user: { id: 'user1', isActive: true },
    expiresAt: new Date(Date.now() + 60_000), replacedBy: null,
  }]]);
  const prisma: any = { refreshToken: {
    findUnique: vi.fn(async ({ where }: any) => records.get(where.token) ?? null),
    deleteMany: vi.fn(async ({ where }: any) => ({ count: Number(records.delete(where.token)) })),
  }, $queryRaw: vi.fn(async () => []), $transaction: (callback: any) => callback(prisma) };
  return { req, strategy: new JwtRefreshStrategy(prisma), records };
}

describe('refresh token survives a new network address', () => {
  it('fingerprints the client software only', () => {
    expect(AuthService.computeFingerprint(UA)).toBe(AuthService.computeFingerprint(UA));
    expect(AuthService.computeFingerprint(UA)).not.toBe(AuthService.computeFingerprint(`${UA} changed`));
  });

  it('keeps the session when the phone moves from Wi-Fi to mobile data', async () => {
    const { req, strategy, records } = setup('198.51.100.20');
    const fhp = AuthService.computeFingerprint(UA);
    await expect(strategy.validate(req, { fhp })).resolves.toMatchObject({ id: 'user1', refreshToken: 'current' });
    expect(records.size).toBe(1);
  });

  it('accepts a token issued before the change from the address it was bound to', async () => {
    const { req, strategy } = setup('203.0.113.7');
    const fhp = AuthService.legacyFingerprint(UA, '203.0.113.7');
    await expect(strategy.validate(req, { fhp })).resolves.toMatchObject({ id: 'user1' });
  });

  it('binds a client without a user agent too, so it keeps the retry grace', async () => {
    const { req, strategy, records } = setup('198.51.100.20', '');
    await expect(strategy.validate(req, { fhp: AuthService.computeFingerprint('') }))
      .resolves.toMatchObject({ id: 'user1' });
    const other = setup('198.51.100.20', 'curl/8.0');
    await expect(other.strategy.validate(other.req, { fhp: AuthService.computeFingerprint('') }))
      .rejects.toThrow(UnauthorizedException);
    expect(records.size).toBe(1);
  });

  it('still revokes a token presented by different client software', async () => {
    const { req, strategy, records } = setup('198.51.100.20', 'curl/8.0');
    const fhp = AuthService.computeFingerprint(UA);
    await expect(strategy.validate(req, { fhp })).rejects.toThrow(UnauthorizedException);
    expect(records.size).toBe(0);
  });
});
