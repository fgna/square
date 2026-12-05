import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PasswordRecoveryService, trustedResetOrigin } from './password-recovery.service';

describe('PasswordRecoveryService', () => {
  const cache = new Map<string, string>();
  const prisma = {
    user: { findUnique: vi.fn(), updateMany: vi.fn() },
    refreshToken: { deleteMany: vi.fn() },
    $queryRaw: vi.fn(async (_sql: TemplateStringsArray, ..._values: unknown[]) => [] as unknown[]),
    $transaction: vi.fn(async (work: (db: any) => unknown) => work(prisma)),
  };
  const email = { isConfigured: true, send: vi.fn() };
  const redis = {
    set: vi.fn(async (key: string, value: string, _ex: string, _ttl: number, nx?: string) => {
      if (nx === 'NX' && cache.has(key)) return null;
      cache.set(key, value);
      return 'OK';
    }),
    del: vi.fn(async (key: string) => { cache.delete(key); }),
    call: vi.fn(async (_command: string, key: string) => {
      const value = cache.get(key) ?? null;
      cache.delete(key);
      return value;
    }),
  };
  const service = new PasswordRecoveryService(prisma as any, email as any, redis as any);

  beforeEach(() => {
    vi.clearAllMocks();
    cache.clear();
    process.env.PUBLIC_BASE_URL = 'https://example.org';
    delete process.env.NEXT_PUBLIC_APP_URL;
    email.isConfigured = true;
    email.send.mockResolvedValue(true);
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1', isActive: true, passwordHash: 'old' });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
  });

  it('returns the same confirmation for known and unknown emails', async () => {
    const found = await service.request('known@example.org');
    prisma.user.findUnique.mockResolvedValueOnce(null);
    const missing = await service.request('missing@example.org');
    expect(found).toEqual(missing);
    expect(email.send).toHaveBeenCalledTimes(1);
  });

  it('uses a one-time token and invalidates sessions after changing the password', async () => {
    await service.request('known@example.org');
    const html = email.send.mock.calls[0][0].html as string;
    const token = html.match(/token=([a-f0-9]{64})/)?.[1];
    expect(token).toBeTruthy();
    const before = Date.now();
    await expect(service.reset(token!, 'A-new-password-123')).resolves.toHaveProperty('message');
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    const update = prisma.user.updateMany.mock.calls[0][0];
    expect(update.where).toEqual({ id: 'user-1', isActive: true, passwordHash: 'old' });
    expect(update.data.passwordHash).not.toBe('A-new-password-123');
    expect(update.data.passwordChangedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    await expect(service.reset(token!, 'A-new-password-123')).rejects.toThrow();
  });

  it('locks the user row before reading the clock for passwordChangedAt', async () => {
    await service.request('known@example.org');
    const token = (email.send.mock.calls[0][0].html as string).match(/token=([a-f0-9]{64})/)![1];
    let lockedAt = 0;
    prisma.$queryRaw.mockImplementationOnce(async (sql: TemplateStringsArray) => {
      expect(sql.join('?')).toContain('FOR UPDATE');
      // A competing sign-in holds the lock across a second boundary.
      await new Promise(resolve => setTimeout(resolve, 20));
      lockedAt = Date.now();
      return [];
    });
    await service.reset(token, 'A-new-password-123');
    const update = prisma.user.updateMany.mock.calls[0][0];
    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(prisma.user.updateMany.mock.invocationCallOrder[0]);
    expect(update.data.passwordChangedAt.getTime()).toBeGreaterThanOrEqual(lockedAt);
  });

  it('rate limits repeated requests for the same email', async () => {
    await service.request('KNOWN@example.org');
    await service.request('known@example.org');
    expect(email.send).toHaveBeenCalledTimes(1);
  });

  it('disables recovery without SMTP or a trusted public origin', async () => {
    email.isConfigured = false;
    await service.request('known@example.org');
    email.isConfigured = true;
    process.env.PUBLIC_BASE_URL = 'http://insecure.example.org';
    await service.request('other@example.org');
    expect(email.send).not.toHaveBeenCalled();
  });

  it('removes the token when the email provider fails', async () => {
    email.send.mockResolvedValue(false);
    await service.request('known@example.org');
    expect(redis.del).toHaveBeenCalledOnce();
  });

  it('rejects an expired token without updating the account', async () => {
    await service.request('known@example.org');
    const token = (email.send.mock.calls[0][0].html as string).match(/token=([a-f0-9]{64})/)?.[1];
    expect(token).toBeTruthy();
    // Simulate Redis TTL expiration; no persistence change is allowed.
    cache.clear();
    await expect(service.reset(token!, 'A-new-password-123')).rejects.toThrow('Invalid or expired reset link');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a recovery token after delivery failed', async () => {
    email.send.mockResolvedValue(false);
    await service.request('known@example.org');
    const token = (email.send.mock.calls[0][0].html as string).match(/token=([a-f0-9]{64})/)?.[1];
    expect(token).toBeTruthy();
    await expect(service.reset(token!, 'A-new-password-123')).rejects.toThrow('Invalid or expired reset link');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects expired or reused tokens', async () => {
    await expect(service.reset('0'.repeat(64), 'A-new-password-123')).rejects.toThrow();
    await expect(service.reset('invalid', 'A-new-password-123')).rejects.toThrow();
  });

  it('stays silent for inactive and OAuth-only accounts', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({ id: 'user-2', isActive: false, passwordHash: 'x' });
    const inactive = await service.request('inactive@example.org');
    prisma.user.findUnique.mockResolvedValueOnce({ id: 'user-3', isActive: true, passwordHash: null });
    const oauthOnly = await service.request('oauth@example.org');
    expect(inactive).toEqual(oauthOnly);
    expect(email.send).not.toHaveBeenCalled();
  });

  it('returns the generic confirmation when Redis is unavailable', async () => {
    redis.set.mockRejectedValueOnce(new Error('down'));
    await expect(service.request('known@example.org')).resolves.toEqual({ message: expect.any(String) });
    expect(email.send).not.toHaveBeenCalled();
  });

  it('falls back to NEXT_PUBLIC_APP_URL for the link origin', async () => {
    delete process.env.PUBLIC_BASE_URL;
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.org';
    await service.request('known@example.org');
    expect(email.send.mock.calls[0][0].html).toContain('https://app.example.org/reset-password?token=');
  });

  it('voids older links once the password changed (#156 review)', async () => {
    await service.request('known@example.org');
    const first = (email.send.mock.calls[0][0].html as string).match(/token=([a-f0-9]{64})/)?.[1];
    cache.delete([...cache.keys()].find(k => k.startsWith('password-reset:request:'))!); // a minute later
    await service.request('known@example.org');
    const second = (email.send.mock.calls[1][0].html as string).match(/token=([a-f0-9]{64})/)?.[1];
    await service.reset(second!, 'A-new-password-123');
    // The stored hash is now the new one.
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1', isActive: true, passwordHash: 'new-hash' });
    await expect(service.reset(first!, 'Attacker-pass-123')).rejects.toThrow('Invalid or expired reset link');
    expect(prisma.user.updateMany).toHaveBeenCalledOnce();
  });

  it('enforces the registration password rule without using up the link', async () => {
    await service.request('known@example.org');
    const token = (email.send.mock.calls[0][0].html as string).match(/token=([a-f0-9]{64})/)?.[1];
    await expect(service.reset(token!, 'aaaaaaaa')).rejects.toThrow('Password does not meet the requirements');
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    await expect(service.reset(token!, 'A-new-password-123')).resolves.toHaveProperty('message');
  });

  it('lets only one of two concurrent links win', async () => {
    await service.request('known@example.org');
    const token = (email.send.mock.calls[0][0].html as string).match(/token=([a-f0-9]{64})/)?.[1];
    prisma.user.updateMany.mockResolvedValueOnce({ count: 0 }); // the hash changed under us
    await expect(service.reset(token!, 'A-new-password-123')).rejects.toThrow('Invalid or expired reset link');
    expect(prisma.refreshToken.deleteMany).not.toHaveBeenCalled();
  });
});

describe('trustedResetOrigin', () => {
  it('accepts https origins and loopback http only', () => {
    expect(trustedResetOrigin('https://example.org')?.origin).toBe('https://example.org');
    expect(trustedResetOrigin('http://127.0.0.1:3000')?.origin).toBe('http://127.0.0.1:3000');
    expect(trustedResetOrigin('http://localhost:3000')?.origin).toBe('http://localhost:3000');
    expect(trustedResetOrigin('http://example.org')).toBeNull();
    expect(trustedResetOrigin('https://example.org/app')).toBeNull();
    expect(trustedResetOrigin('https://user:pw@example.org')).toBeNull();
    expect(trustedResetOrigin('https://example.org/?x=1')).toBeNull();
    expect(trustedResetOrigin('not a url')).toBeNull();
    expect(trustedResetOrigin(undefined)).toBeNull();
  });
});
