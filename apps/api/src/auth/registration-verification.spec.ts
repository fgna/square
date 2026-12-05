import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { RegistrationVerificationService, VERIFICATION_PENDING } from './registration-verification.service';
import { AuthService } from './auth.service';

const cache = new Map<string, string>();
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
const prisma = {
  user: { findUnique: vi.fn(), create: vi.fn() },
  platformSettings: { findUnique: vi.fn() },
  refreshToken: { create: vi.fn(), deleteMany: vi.fn() },
};
const email = { isConfigured: true, send: vi.fn() };
const jwt = { sign: vi.fn().mockReturnValue('signed') };
const invites = { validateInvite: vi.fn(), consumeInvite: vi.fn() };
const verification = new RegistrationVerificationService(prisma as any, email as any, redis as any);
const auth = new AuthService(prisma as any, jwt as any, invites as any, redis as any, verification);

const linkToken = (call = 0) => (email.send.mock.calls[call][0].html as string).match(/verify-email\?token=([a-f0-9]{64})/)?.[1];
const dto = { email: 'New.Parent@Example.org', name: 'Synthetic Parent', password: 'Secret-pass-123' };

describe('verified public registration (#152)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cache.clear();
    process.env.PUBLIC_BASE_URL = 'https://example.org';
    email.isConfigured = true;
    email.send.mockResolvedValue(true);
    prisma.platformSettings.findUnique.mockResolvedValue({ allowSignups: true, requireEmailVerification: true });
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockImplementation(async ({ data }: any) => ({ id: 'u-new', email: data.email, name: data.name, role: 'MEMBER', avatarUrl: null, membershipTier: null, createdAt: new Date() }));
    prisma.refreshToken.create.mockResolvedValue({});
    prisma.refreshToken.deleteMany.mockResolvedValue({ count: 0 });
  });

  it('creates no account and no session until the link is opened', async () => {
    const result = await auth.signUp(dto);
    expect(result).toEqual(VERIFICATION_PENDING);
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(email.send).toHaveBeenCalledOnce();
    expect(email.send.mock.calls[0][0].to).toBe('new.parent@example.org');
    expect(linkToken()).toBeTruthy();
    // The password is stored only as a hash in the pending entry.
    expect([...cache.values()].join()).not.toContain(dto.password);
  });

  it('answers identically for an existing address and tells only the owner', async () => {
    const fresh = await auth.signUp(dto);
    cache.clear();
    prisma.user.findUnique.mockResolvedValueOnce({ id: 'u-old' });
    const existing = await auth.signUp({ ...dto, email: 'old@example.org' });
    expect(existing).toEqual(fresh);
    const notice = email.send.mock.calls[1][0];
    expect(notice.to).toBe('old@example.org');
    expect(notice.html).not.toMatch(/verify-email/);
    expect(notice.html).toContain('https://example.org/forgot-password');
  });

  it('verifies once, creates the account with the chosen password and signs in', async () => {
    await auth.signUp(dto);
    const token = linkToken()!;
    const result = await auth.verifyRegistration(token);
    expect(result.user.email).toBe('new.parent@example.org');
    expect(result.accessToken).toBe('signed');
    const data = prisma.user.create.mock.calls[0][0].data;
    expect(await argon2.verify(data.passwordHash, dto.password)).toBe(true);
    await expect(auth.verifyRegistration(token)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.create).toHaveBeenCalledOnce();
  });

  it('rejects expired, malformed and failed-delivery tokens', async () => {
    await auth.signUp(dto);
    const token = linkToken()!;
    cache.clear(); // Redis TTL elapsed
    await expect(auth.verifyRegistration(token)).rejects.toBeInstanceOf(BadRequestException);
    await expect(auth.verifyRegistration('nope')).rejects.toBeInstanceOf(BadRequestException);
    email.send.mockResolvedValueOnce(false);
    await auth.signUp({ ...dto, email: 'other@example.org' });
    await expect(auth.verifyRegistration(linkToken(1)!)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('rejects the link when the address was taken in the meantime', async () => {
    await auth.signUp(dto);
    prisma.user.create.mockRejectedValueOnce(Object.assign(new Error('unique'), { code: 'P2002' }));
    await expect(auth.verifyRegistration(linkToken()!)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects the link when sign-ups were closed after it was sent', async () => {
    await auth.signUp(dto);
    prisma.platformSettings.findUnique.mockResolvedValue({ allowSignups: false, requireEmailVerification: true });
    await expect(auth.verifyRegistration(linkToken()!)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('sends at most one email per address per minute', async () => {
    await auth.signUp(dto);
    await expect(auth.signUp({ ...dto, email: 'new.parent@example.org' })).resolves.toEqual(VERIFICATION_PENDING);
    expect(email.send).toHaveBeenCalledOnce();
  });

  it('fails closed without email transport or a trusted origin', async () => {
    email.isConfigured = false;
    await expect(auth.signUp(dto)).rejects.toBeInstanceOf(ServiceUnavailableException);
    email.isConfigured = true;
    process.env.PUBLIC_BASE_URL = 'http://insecure.example.org';
    await expect(auth.signUp(dto)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(email.send).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('leaves invite-only instances and invitations unchanged', async () => {
    prisma.platformSettings.findUnique.mockResolvedValue({ allowSignups: false, requireEmailVerification: true });
    await expect(auth.signUp(dto)).rejects.toBeInstanceOf(ForbiddenException);
    invites.validateInvite.mockResolvedValue({ email: 'new.parent@example.org' });
    const invited = await auth.signUp({ ...dto, inviteToken: 'invite-1' });
    expect(invited).toHaveProperty('accessToken');
    expect(invites.consumeInvite).toHaveBeenCalledWith('invite-1');
    expect(email.send).not.toHaveBeenCalled();
  });

  it('keeps immediate sign-up when verification is off', async () => {
    prisma.platformSettings.findUnique.mockResolvedValue({ allowSignups: true, requireEmailVerification: false });
    const result = await auth.signUp(dto);
    expect(result).toHaveProperty('accessToken');
    expect(email.send).not.toHaveBeenCalled();
  });
});
