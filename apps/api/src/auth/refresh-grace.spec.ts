import { describe, it, expect, vi } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';

function harness() {
  const old = { token: 'old', userId: 'u1', expiresAt: new Date(Date.now() + 60_000), replacedBy: null as string | null, rotatedAt: null as Date | null };
  const newer = { token: 'next', userId: 'u1', expiresAt: new Date(Date.now() + 60_000), replacedBy: null, rotatedAt: null };
  const records = new Map<string, any>([['old', old]]);
  const refreshToken = {
    findUnique: vi.fn(async ({ where }: any) => records.get(where.token) ?? null),
    deleteMany: vi.fn(async ({ where }: any) => {
      if (where.token) records.delete(where.token);
      return { count: 1 };
    }),
    updateMany: vi.fn(async ({ where, data }: any) => {
      const row = records.get(where.token);
      if (!row || row.replacedBy !== null) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    }),
    update: vi.fn(async ({ where, data }: any) => {
      Object.assign(records.get(where.token), data);
    }),
    create: vi.fn(async ({ data }: any) => {
      records.set(data.token, { ...data, replacedBy: null, rotatedAt: null });
    }),
  };
  const order: string[] = [];
  const $queryRaw = vi.fn(async () => { order.push('lock-user'); return []; });
  const claim = refreshToken.updateMany;
  refreshToken.updateMany = vi.fn(async (args: any) => { order.push('claim'); return claim(args); });
  const prisma: any = {
    refreshToken,
    // Rotation locks the user row first, like sign-in and password reset (#156).
    $transaction: (callback: any) => callback({ refreshToken, $queryRaw }),
  };
  const jwt: any = { sign: vi.fn().mockReturnValueOnce('access').mockReturnValueOnce('next').mockReturnValue('retried-access') };
  const service = new AuthService(prisma, jwt, {} as any, {} as any);
  return { service, records, old, newer, refreshToken, order, $queryRaw };
}

describe('refresh rotation retry grace (#111)', () => {
  it('locks the user row before claiming the old token, serializing with password resets (#156)', async () => {
    const { service, order, $queryRaw } = harness();
    await service.refresh('u1', 'u@example.com', 'MEMBER', 'old', 'fp');
    expect(order.slice(0, 2)).toEqual(['lock-user', 'claim']);
    expect(($queryRaw.mock.calls[0] as unknown[]).slice(1)).toEqual(['u1']);
  });

  it('signs a retry access token only under the user-row lock (#156)', async () => {
    const { service, order, refreshToken } = harness();
    await service.refresh('u1', 'u@example.com', 'MEMBER', 'old', 'fp');
    order.length = 0;
    const find = refreshToken.findUnique;
    refreshToken.findUnique = vi.fn(async (args: any) => { order.push('read'); return find(args); });
    const retry = await service.refresh('u1', 'u@example.com', 'MEMBER', 'old', 'fp');
    expect(retry.accessToken).toBe('retried-access');
    // The first read only routes to the retry path; the grace checks and signing run under the lock.
    expect(order).toEqual(['read', 'lock-user', 'read', 'read']);
  });

  it('rejects a retry when a password reset deleted the successor while it waited for the lock', async () => {
    const { service, records, $queryRaw } = harness();
    await service.refresh('u1', 'u@example.com', 'MEMBER', 'old', 'fp');
    // The reset holds the lock, deletes the tokens and commits before the retry gets it.
    $queryRaw.mockImplementationOnce(async () => { records.delete('next'); return []; });
    await expect(service.refresh('u1', 'u@example.com', 'MEMBER', 'old', 'fp')).rejects.toThrow(UnauthorizedException);
  });

  it('returns the same successor after the first response was lost', async () => {
    const { service, records, old } = harness();
    const first = await service.refresh('u1', 'u@example.com', 'MEMBER', 'old', 'fp');
    const retry = await service.refresh('u1', 'u@example.com', 'MEMBER', 'old', 'fp');
    expect(first.refreshToken).toBe('next');
    expect(retry.refreshToken).toBe('next');
    expect(old.replacedBy).toBe('next');
    expect(records.has('next')).toBe(true);
  });

  it('rejects the consumed token after the grace period once its successor has been used', async () => {
    const { service, old, records } = harness();
    old.replacedBy = 'next';
    old.rotatedAt = new Date(Date.now() - 21_000);
    records.set('next', { token: 'next', userId: 'u1', replacedBy: 'later', expiresAt: new Date(Date.now() + 60_000) });
    await expect(service.refresh('u1', 'u@example.com', 'MEMBER', 'old')).rejects.toThrow(UnauthorizedException);
  });

  it('hands out the unused successor again when the rotation response was lost minutes ago', async () => {
    // A phone suspended the page while the refresh was in flight: the browser kept the previous cookie.
    const { service, old, records } = harness();
    old.replacedBy = 'next';
    old.rotatedAt = new Date(Date.now() - 20 * 60_000);
    records.set('next', { token: 'next', userId: 'u1', replacedBy: null, expiresAt: new Date(Date.now() + 60_000) });
    const retry = await service.refresh('u1', 'u@example.com', 'MEMBER', 'old', 'fp');
    expect(retry.refreshToken).toBe('next');
  });

  it('rejects a lost-response retry after an hour, even with an unused successor', async () => {
    const { service, old, records } = harness();
    old.replacedBy = 'next';
    old.rotatedAt = new Date(Date.now() - 61 * 60_000);
    records.set('next', { token: 'next', userId: 'u1', replacedBy: null, expiresAt: new Date(Date.now() + 60_000) });
    await expect(service.refresh('u1', 'u@example.com', 'MEMBER', 'old')).rejects.toThrow(UnauthorizedException);
  });

  it('does not revive a revoked successor', async () => {
    const { service, old } = harness();
    old.replacedBy = 'next';
    old.rotatedAt = new Date();
    await expect(service.refresh('u1', 'u@example.com', 'MEMBER', 'old')).rejects.toThrow(UnauthorizedException);
  });

  it('revokes a rotated successor on logout with the original cookie', async () => {
    const { service, old, records } = harness();
    old.replacedBy = 'next';
    old.rotatedAt = new Date();
    records.set('next', { token: 'next', userId: 'u1', replacedBy: null, expiresAt: new Date(Date.now() + 60_000) });
    await service.logout('old');
    expect(records.size).toBe(0);
  });
});
