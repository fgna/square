import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenException, HttpException, NotFoundException, UnauthorizedException, ConflictException, BadRequestException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { CHILD_CONTEXT, AllowInChildContext, DEVICE_IDLE_LIMIT_MS, childContextOf } from './child-context';
import { ProfileContextGuard } from './profile-context.guard';
import { FamilyService } from './family.service';

// Synthetic family: guardian g1 with children c1, c2; another family g2 with child x1.
const NOW = Date.now();
const iatNow = () => Math.floor(Date.now() / 1000);

function db() {
  const users: Record<string, any> = {
    g1: { id: 'g1', accountType: 'MEMBER', isActive: true, guardianId: null, passwordChangedAt: null, name: 'Parent', avatarUrl: null, membershipTier: 'PREMIUM' },
    c1: { id: 'c1', accountType: 'MANAGED_PROFILE', isActive: true, guardianId: 'g1', name: 'Ada', avatarUrl: '/profile-avatars/fox.svg', membershipTier: 'PREMIUM' },
    c2: { id: 'c2', accountType: 'MANAGED_PROFILE', isActive: true, guardianId: 'g1', name: 'Ben', avatarUrl: '/profile-avatars/owl.svg', membershipTier: 'PREMIUM' },
    g2: { id: 'g2', accountType: 'MEMBER', isActive: true, guardianId: null, passwordChangedAt: null },
    x1: { id: 'x1', accountType: 'MANAGED_PROFILE', isActive: true, guardianId: 'g2', name: 'X' },
  };
  const devices: Record<string, any> = {
    d1: { id: 'd1', guardianId: 'g1', activeId: 'c1', version: 3, revokedAt: null, lastSeenAt: new Date(NOW), createdAt: new Date(NOW - 1000) },
  };
  const prisma = {
    user: { findUnique: vi.fn(async ({ where }: any) => users[where.id] ?? null) },
    profileDevice: { findUnique: vi.fn(async ({ where }: any) => devices[where.id] ?? null) },
  };
  return { users, devices, strategy: new JwtStrategy(prisma as any) };
}

const childClaims = (over: Record<string, unknown> = {}) => ({ sub: 'c1', act: 'g1', dev: 'd1', cv: 3, ctx: 'child', role: 'MEMBER', iat: iatNow(), ...over });

describe('child access tokens are checked against the database (#113)', () => {
  it('accepts the active profile and hides the guardian from the serialised user', async () => {
    const { strategy } = db();
    const user = await strategy.validate(childClaims() as any);
    expect(user).toMatchObject({ id: 'c1', name: 'Ada', role: 'MEMBER', email: null, profile: { managed: true } });
    expect(childContextOf(user)).toEqual({ guardianId: 'g1', deviceId: 'd1' });
    expect(JSON.stringify(user)).not.toContain('g1');
    expect(Object.keys(user)).not.toContain(CHILD_CONTEXT as unknown as string);
  });

  const rejected: [string, (f: ReturnType<typeof db>) => Record<string, unknown>][] = [
    ['a sibling id in sub (child A token edited to B)', () => childClaims({ sub: 'c2' })],
    ['another guardian in act', () => childClaims({ act: 'g2' })],
    ['a profile of another family', () => childClaims({ sub: 'x1' })],
    ['a stale context version after a switch', () => childClaims({ cv: 2 })],
    ['a revoked device', (f) => { f.devices.d1.revokedAt = new Date(); return childClaims(); }],
    ['a device idle for more than 30 days', (f) => { f.devices.d1.lastSeenAt = new Date(NOW - DEVICE_IDLE_LIMIT_MS - 1000); return childClaims(); }],
    ['a deactivated profile', (f) => { f.users.c1.isActive = false; return childClaims(); }],
    ['a deactivated guardian', (f) => { f.users.g1.isActive = false; return childClaims(); }],
    ['a guardian password reset after the token', (f) => { f.users.g1.passwordChangedAt = new Date(); return childClaims({ iat: iatNow() - 5 }); }],
    ['an elevated role claim', () => childClaims({ role: 'ADMIN' })],
    ['an unknown context', () => childClaims({ ctx: 'admin' })],
    ['a missing device version', () => childClaims({ cv: undefined })],
  ];
  for (const [name, setup] of rejected) {
    it(`rejects ${name}`, async () => {
      const f = db();
      await expect(f.strategy.validate(setup(f) as any)).rejects.toBeInstanceOf(UnauthorizedException);
    });
  }

  it('rejects an adult-style token whose subject is a managed profile', async () => {
    const { strategy } = db();
    await expect(strategy.validate({ sub: 'c1', email: 'x', role: 'MEMBER', iat: iatNow() })).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('child context is default-deny (#113)', () => {
  const reflector = new Reflector();
  const guard = new ProfileContextGuard(reflector);
  class Open { @AllowInChildContext() allowed() {} denied() {} }
  @AllowInChildContext() class OptedInPlugin { any() {} }
  const ctx = (user: unknown, cls: any, handler: string) => ({
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
    getHandler: () => cls.prototype[handler],
    getClass: () => cls,
  }) as any;
  const child = Object.defineProperty({ id: 'c1' }, CHILD_CONTEXT, { value: { guardianId: 'g1', deviceId: 'd1' } });

  it('answers 403 on every route that is not marked, whatever the role', () => {
    expect(() => guard.canActivate(ctx(child, Open, 'denied'))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx({ ...child, role: 'ADMIN' }, Open, 'denied'))).not.toThrow(); // spread drops the symbol: an adult
    const admin = Object.defineProperty({ id: 'c1', role: 'ADMIN' }, CHILD_CONTEXT, { value: { guardianId: 'g1', deviceId: 'd1' } });
    expect(() => guard.canActivate(ctx(admin, Open, 'denied'))).toThrow(ForbiddenException);
  });
  it('allows marked routes and controllers of opted-in plugins', () => {
    expect(guard.canActivate(ctx(child, Open, 'allowed'))).toBe(true);
    expect(guard.canActivate(ctx(child, OptedInPlugin, 'any'))).toBe(true);
  });
  it('leaves adults and public requests unchanged', () => {
    expect(guard.canActivate(ctx({ id: 'g1', role: 'MEMBER' }, Open, 'denied'))).toBe(true);
    expect(guard.canActivate(ctx(undefined, Open, 'denied'))).toBe(true);
  });
});

describe('FamilyService (#113)', () => {
  let hash: string;
  const redisStore = new Map<string, number>();
  const redis = {
    mget: vi.fn(async (...keys: string[]) => keys.map((k) => (redisStore.has(k) ? String(redisStore.get(k)) : null))),
    incr: vi.fn(async (k: string) => { redisStore.set(k, (redisStore.get(k) ?? 0) + 1); return redisStore.get(k); }),
    expire: vi.fn(async () => 1),
    del: vi.fn(async (...keys: string[]) => { keys.forEach((k) => redisStore.delete(k)); return keys.length; }),
  };
  const jwt = new JwtService({ secret: 'test-secret' });
  let prisma: any;
  let auth: any;
  let service: FamilyService;
  let device: any;
  let guardian: any;

  beforeEach(async () => {
    redisStore.clear();
    hash ??= await argon2.hash('Parent-pass-1');
    guardian = { id: 'g1', email: 'p@example.invalid', name: 'P', role: 'MEMBER', avatarUrl: null, membershipTier: 'PREMIUM', passwordHash: hash, isActive: true, accountType: 'MEMBER', passwordChangedAt: null };
    device = { id: 'd1', guardianId: 'g1', tokenHash: 'h', activeId: null, version: 0, revokedAt: null, lastSeenAt: new Date(), createdAt: new Date() };
    const tx = {
      $queryRaw: vi.fn(async () => []),
      user: { count: vi.fn(async () => 0), create: vi.fn(async ({ data }: any) => ({ id: 'new', name: data.name, avatarUrl: data.avatarUrl, isActive: true, createdAt: new Date() })) },
    };
    prisma = {
      tx,
      $transaction: vi.fn(async (work: any) => (typeof work === 'function' ? work(tx) : Promise.all(work))),
      user: {
        findUnique: vi.fn(async ({ where }: any) => (where.id === 'g1' ? guardian : null)),
        findFirst: vi.fn(async ({ where }: any) => (where.id === 'c1' && where.guardianId === 'g1' ? { id: 'c1', name: 'Ada', avatarUrl: null } : null)),
        findMany: vi.fn(async () => [{ id: 'c1', name: 'Ada', avatarUrl: null }]),
        count: vi.fn(async () => 1),
        update: vi.fn(), delete: vi.fn(),
      },
      profileDevice: {
        findUnique: vi.fn(async () => device),
        create: vi.fn(async () => ({ id: 'd1' })),
        update: vi.fn(async ({ data }: any) => { if (data.version?.increment) device.version += 1; device.activeId = data.activeId ?? device.activeId; return { version: device.version }; }),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
    };
    auth = { sessionForVerifiedPassword: vi.fn(async (u: any) => ({ user: { id: u.id }, accessToken: 'adult', refreshToken: 'r' })) };
    service = new FamilyService(prisma, jwt, auth, redis as any);
  });

  const token = 'A'.repeat(43);

  it('creates a profile without email or password after the guardian re-enters the password', async () => {
    await expect(service.createProfile('g1', 'wrong', 'Ada', 'fox')).rejects.toBeInstanceOf(ForbiddenException);
    await service.createProfile('g1', 'Parent-pass-1', 'Ada', 'fox');
    const data = prisma.tx.user.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ accountType: 'MANAGED_PROFILE', guardianId: 'g1', email: null, passwordHash: null, role: 'MEMBER', avatarUrl: '/profile-avatars/fox.svg', emailDigest: 'NONE' });
    // The guardian row is locked before counting, so concurrent creations cannot pass the limit.
    expect(prisma.tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(prisma.tx.user.count.mock.invocationCallOrder[0]);
  });

  it('allows at most 6 profiles per guardian', async () => {
    prisma.tx.user.count.mockResolvedValueOnce(6);
    await expect(service.createProfile('g1', 'Parent-pass-1', 'Ada', 'fox')).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.tx.user.create).not.toHaveBeenCalled();
  });

  it('needs an account password before family mode can start', async () => {
    guardian.passwordHash = null;
    await expect(service.startFamilyDevice('g1', 'x')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('starting family mode ends adult access tokens still held by other tabs (#113 review)', async () => {
    const before = Date.now();
    await service.startFamilyDevice('g1', 'Parent-pass-1');
    expect(prisma.profileDevice.create).toHaveBeenCalled();
    const stamp = prisma.user.update.mock.calls[0][0];
    expect(stamp.where).toEqual({ id: 'g1' });
    expect(stamp.data.accessTokensNotBefore.getTime()).toBeGreaterThanOrEqual(before);
    // Device and stamp are written together.
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it('picks only a profile of this family and makes earlier tokens stale', async () => {
    await expect(service.select(token, 'x1')).rejects.toBeInstanceOf(NotFoundException);
    const { accessToken } = await service.select(token, 'c1');
    const claims = jwt.decode(accessToken) as any;
    expect(claims).toMatchObject({ sub: 'c1', act: 'g1', dev: 'd1', cv: 1, ctx: 'child', role: 'MEMBER' });
    await service.select(token, 'c1');
    expect(device.version).toBe(2);
  });

  it('rejects missing, malformed, revoked and pre-reset device cookies', async () => {
    await expect(service.deviceState(undefined)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.deviceState('short')).rejects.toBeInstanceOf(UnauthorizedException);
    device.revokedAt = new Date();
    await expect(service.deviceState(token)).rejects.toBeInstanceOf(UnauthorizedException);
    device.revokedAt = null;
    guardian.passwordChangedAt = new Date(Date.now() + 1000);
    await expect(service.deviceState(token)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('shows names and avatars only in the picker', async () => {
    await service.deviceState(token);
    expect(prisma.user.findMany.mock.calls[0][0]).toMatchObject({
      where: { guardianId: 'g1', accountType: 'MANAGED_PROFILE', isActive: true },
      select: { id: true, name: true, avatarUrl: true },
    });
  });

  it('counts wrong unlock passwords and locks after 5 per device and guardian', async () => {
    for (let i = 0; i < 5; i++) {
      await expect(service.unlock(token, 'wrong')).rejects.toBeInstanceOf(ForbiddenException);
    }
    const locked = service.unlock(token, 'Parent-pass-1');
    await expect(locked).rejects.toBeInstanceOf(HttpException);
    await expect(locked).rejects.toMatchObject({ status: 429 });
    expect(auth.sessionForVerifiedPassword).not.toHaveBeenCalled();
  });

  it('unlocks with the guardian password: the device stops being a family device', async () => {
    const session = await service.unlock(token, 'Parent-pass-1', 'fp');
    expect(prisma.profileDevice.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'd1', revokedAt: null }, data: { activeId: null } });
    expect(auth.sessionForVerifiedPassword).toHaveBeenCalledWith(guardian, 'fp');
    expect(session.accessToken).toBe('adult');
  });

  it('refuses the unlock when Redis is unavailable rather than skipping the limit', async () => {
    redis.mget.mockRejectedValueOnce(new Error('down'));
    await expect(service.unlock(token, 'Parent-pass-1')).rejects.toMatchObject({ status: 503 });
  });
});

describe('family controllers (#113 review)', () => {
  const cookieCalls = () => ({ cookie: vi.fn(), clearCookie: vi.fn() });

  it('family mode starts under /api/auth, where the browser sends the refresh cookie, and revokes it there', async () => {
    const { FamilyStartController } = await import('./family.controller');
    const { PATH_METADATA } = await import('@nestjs/common/constants');
    expect(Reflect.getMetadata(PATH_METADATA, FamilyStartController)).toBe('auth/family-device');
    const family: any = { startFamilyDevice: vi.fn(async () => ({ token: 't'.repeat(43), deviceId: 'd1' })) };
    const auth: any = { logout: vi.fn(async () => ({})) };
    const res = cookieCalls();
    const req: any = { cookies: { refresh_token: 'adult-refresh' } };
    await new FamilyStartController(family, auth).start('g1', { password: 'pw' } as any, req, res as any);
    expect(auth.logout).toHaveBeenCalledWith('adult-refresh');
    expect(res.clearCookie).toHaveBeenCalledWith('refresh_token', expect.objectContaining({ path: '/api/auth' }));
    expect(res.cookie).toHaveBeenCalledWith('family_device', 't'.repeat(43), expect.objectContaining({ path: '/api/family', httpOnly: true }));
  });

  it('renews the family cookie on device activity, so 30 days count from the last use', async () => {
    const { FamilyController } = await import('./family.controller');
    const token = 'A'.repeat(43);
    const family: any = {
      deviceState: vi.fn(async () => ({ activeId: null, profiles: [] })),
      select: vi.fn(async () => ({ accessToken: 'x' })),
      refresh: vi.fn(async () => ({ accessToken: 'y' })),
      picker: vi.fn(async () => ({ picker: true })),
    };
    const controller = new FamilyController(family);
    for (const call of [
      (res: any) => controller.current({ cookies: { family_device: token } } as any, res),
      (res: any) => controller.select({ cookies: { family_device: token } } as any, { profileId: 'c1' } as any, res),
      (res: any) => controller.refresh({ cookies: { family_device: token } } as any, res),
      (res: any) => controller.picker({ cookies: { family_device: token } } as any, res),
    ]) {
      const res = cookieCalls();
      await call(res);
      expect(res.cookie).toHaveBeenCalledWith('family_device', token, expect.objectContaining({ maxAge: DEVICE_IDLE_LIMIT_MS, path: '/api/family' }));
    }
    // A request the device did not answer leaves the cookie alone.
    family.refresh.mockRejectedValueOnce(new UnauthorizedException());
    const res = cookieCalls();
    await expect(controller.refresh({ cookies: { family_device: token } } as any, res as any)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(res.cookie).not.toHaveBeenCalled();
  });
});
