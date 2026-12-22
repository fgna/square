import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { UsersService } from './users.service';

// #156: a settings password change must not overwrite a password set by a recovery
// that committed while this request was verifying and hashing.
describe('UsersService.setPassword compare-and-set', () => {
  const prisma = {
    user: { findUnique: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
    refreshToken: { deleteMany: vi.fn() }, $queryRaw: vi.fn(),
    $transaction: vi.fn(async (work: (db: unknown) => unknown): Promise<unknown> => work(prisma)),
  };
  const service = new UsersService(prisma as any);
  let oldHash: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    oldHash = await argon2.hash('Old-password-1');
    prisma.user.findUnique.mockResolvedValue({ passwordHash: oldHash });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
  });

  it('updates only while the verified hash is still current', async () => {
    await expect(service.setPassword('u1', 'Old-password-1', 'New-password-2')).resolves.toEqual({ message: 'Password updated', signedOut: true });
    const call = prisma.user.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({ id: 'u1', passwordHash: oldHash });
    expect(await argon2.verify(call.data.passwordHash, 'New-password-2')).toBe(true);
    expect(prisma.user.update).not.toHaveBeenCalled();
    // #154: whoever knew the old password does not stay signed in.
    expect(call.data.passwordChangedAt).toBeInstanceOf(Date);
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
  });

  it('rejects the change when a reset replaced the hash in the meantime', async () => {
    prisma.user.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.setPassword('u1', 'Old-password-1', 'New-password-2')).rejects.toThrow(ConflictException);
    expect(prisma.refreshToken.deleteMany).not.toHaveBeenCalled();
  });

  it('still requires the current password', async () => {
    await expect(service.setPassword('u1', 'Wrong-password-1', 'New-password-2')).rejects.toThrow(UnauthorizedException);
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('lets an account without a password set its first one, guarded on the null hash', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({ passwordHash: null });
    await service.setPassword('u1', undefined, 'New-password-2');
    expect(prisma.user.updateMany.mock.calls[0][0].where).toEqual({ id: 'u1', passwordHash: null });
    // Nothing was known before, so nobody has to be signed out.
    expect(prisma.user.updateMany.mock.calls[0][0].data).not.toHaveProperty('passwordChangedAt');
    expect(prisma.refreshToken.deleteMany).not.toHaveBeenCalled();
  });
});
