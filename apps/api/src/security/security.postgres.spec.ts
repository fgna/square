import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Sign-in, roles and limits (#154) through the complete application, limits switched
 * on. Same disposable set-up as family.postgres.spec.ts (docs/SECURITY.md).
 */
describe.skipIf(process.env.FAMILY_DISPOSABLE_DB !== '1')('public instance security with synthetic members', () => {
  const prisma = new PrismaClient();
  const password = 'Synthetic-1-' + randomUUID();
  const env = { ...process.env };
  let app: INestApplication;
  let base = '';
  let passwordHash = '';
  let address = 10;
  /** Each caller has its own address, as behind the reverse proxy. */
  const from = () => `198.51.100.${++address}`;
  const http = () => request(base);
  const bearer = (token: string) => ({ Authorization: 'Bearer ' + token });
  const cookie = (res: request.Response, name: string) =>
    ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []).find((c) => c.startsWith(name + '=')) ?? '';
  const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1001 - (Date.now() % 1000)));
  const login = (email: string, value = password, ip = from()) => http().post('/api/auth/login').set('X-Forwarded-For', ip).send({ email, password: value });
  async function member() {
    const email = randomUUID() + '@example.test';
    const { id } = await prisma.user.create({ data: { name: 'Synthetic member', email, passwordHash } });
    const res = await login(email).expect(200);
    return { id, email, token: res.body.accessToken as string, refresh: cookie(res, 'refresh_token'), device: cookie(res, 'known_device') };
  }
  /** The application's own route table, so routes added later are covered. */
  const routes = () => {
    const server = app.getHttpAdapter().getInstance();
    const stack = (server._router?.stack ?? server.router.stack) as { route?: { path: string; methods: Record<string, boolean> } }[];
    return stack.flatMap(({ route }) => !route?.path.startsWith('/api/') || route.path === '/api/{*path}' ? [] :
      (['get', 'post', 'put', 'patch', 'delete'] as const).filter((m) => route.methods[m])
        .map((method) => ({ method, path: route.path.replace(/:[a-zA-Z]+(\([^)]*\))?\??/g, 'x') })));
  };

  beforeAll(async () => {
    Object.assign(process.env, {
      JWT_SECRET: randomUUID() + randomUUID(), JWT_REFRESH_SECRET: randomUUID() + randomUUID(), NODE_ENV: 'production', THROTTLE_LIMIT: '1000',
      SQUARE_CAPABILITIES: 'feed,messages,events,courses,journal,assessments,testimonials,recordings,gamification,learning-groups,clubs,managed-profiles',
    });
    delete process.env.THROTTLE_DISABLE;
    passwordHash = await argon2.hash(password);
    const { AppModule } = await import('../app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication({ logger: false });
    app.getHttpAdapter().getInstance().set('trust proxy', 1);
    app.use(cookieParser());
    app.setGlobalPrefix('api', { exclude: ['health'] });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  }, 60_000);
  afterAll(async () => { await app?.close(); await prisma.$disconnect(); process.env = env; });

  it('answers 401 without a sign-in on every route that is not public by decision', async () => {
    const open: string[] = [];
    const all = routes();
    expect(all.length).toBeGreaterThan(200);
    for (const { method, path } of all) {
      const { status } = await http()[method](path).set('X-Forwarded-For', from().replace('198.51.100', '203.0.113')).send(method === 'get' ? undefined : {});
      if (status !== 401) open.push(`${method.toUpperCase()} ${path} ${status}`);
    }
    expect(open.map((r) => r.replace(/ \d+$/, '')).filter((r) =>
      !/^(GET|POST) \/api\/(calendar\/(all\/)?x\/feed\.ics|categories(\/x)?|platform\/branding|testimonials|auth\/.*|family\/devices\/current(\/\w+)?|billing\/webhook|gamification\/issuer\/(events|spends)|gdpr\/consent\/anonymous)$/.test(r))).toEqual([]);
  }, 60_000);

  it('gives a member no admin route and no way to a higher role', async () => {
    const m = await member();
    const stored = () => prisma.user.findUnique({ where: { id: m.id }, select: { role: true, name: true, membershipTier: true, accountType: true, guardianId: true } });
    const before = await stored();
    const reached: string[] = [];
    for (const { method, path } of routes().filter((r) => /\/admin(\/|$)|\/covers\//.test(r.path))) {
      const { status } = await http()[method](path).set(bearer(m.token)).send(method === 'get' ? undefined : {});
      if (status !== 403) reached.push(`${method} ${path} ${status}`);
    }
    expect(reached).toEqual([]);
    for (const forged of [{ role: 'ADMIN' }, { membershipTier: 'FREE' }, { accountType: 'MANAGED_PROFILE' }, { guardianId: 'x' }, { isActive: true }]) {
      await http().patch('/api/users/me').set(bearer(m.token)).send({ name: 'Changed', ...forged }).expect(400);
    }
    expect(before?.role).toBe('MEMBER');
    expect(await stored()).toEqual(before);
  });

  it('gives an account registered in advance to the person the provider confirms, and to nobody else', async () => {
    const { OAuthService } = await import('../auth/oauth.service');
    const oauth = app.get(OAuthService) as any;
    const signIn = (email: string) => oauth.handleOAuthLogin('google', { providerAccountId: randomUUID(), email, emailVerified: true, name: 'Owner' });
    const email = randomUUID() + '@example.test';
    const early = await http().post('/api/auth/register').set('X-Forwarded-For', from()).send({ email, name: 'Somebody else', password }).expect(201);
    await prisma.oAuthAccount.create({ data: { userId: early.body.user.id, provider: 'linkedin', providerAccountId: randomUUID(), email: 'other@example.test' } });

    const owner = await signIn(email);
    expect(owner.user).toMatchObject({ id: early.body.user.id });
    expect(owner.user).not.toHaveProperty('emailVerifiedAt');
    expect(owner.passwordRemoved).toBe(true);
    await http().get('/api/users/me').set(bearer(owner.accessToken)).expect(200);
    await http().get('/api/users/me').set(bearer(early.body.accessToken)).expect(401);
    await http().post('/api/auth/refresh').set('Cookie', cookie(early, 'refresh_token')).send({}).expect(401);
    await login(email).expect(401);
    expect((await prisma.oAuthAccount.findMany({ where: { userId: owner.user.id } })).map((a) => a.provider)).toEqual(['google']);

    // Two providers at once: only the first ends the older ways in, and both sign-ins hold.
    const twice = await member();
    const both = await Promise.all(['google', 'linkedin'].map((provider) =>
      oauth.handleOAuthLogin(provider, { providerAccountId: randomUUID(), email: twice.email, emailVerified: true, name: 'Owner' })));
    expect((await prisma.oAuthAccount.findMany({ where: { userId: twice.id } })).map((a) => a.provider).sort()).toEqual(['google', 'linkedin']);
    expect(both.filter((result) => result.passwordRemoved)).toHaveLength(1);
    for (const { refreshToken } of both) expect(await prisma.refreshToken.count({ where: { token: refreshToken } })).toBe(1);
    await login(twice.email).expect(401);

    // An address that was already confirmed keeps its password and sessions.
    const known = await member();
    await prisma.user.update({ where: { id: known.id }, data: { emailVerifiedAt: new Date() } });
    expect(await signIn(known.email)).not.toHaveProperty('passwordRemoved');
    await http().get('/api/users/me').set(bearer(known.token)).expect(200);
    await login(known.email).expect(200);
  });

  it('ends a session when one of its replaced refresh tokens is used again later', async () => {
    const m = await member();
    const elsewhere = await login(m.email).expect(200);
    const refresh = (value: string) => http().post('/api/auth/refresh').set('Cookie', value).send({});
    const second = cookie(await refresh(m.refresh).expect(200), 'refresh_token');
    const third = cookie(await refresh(second).expect(200), 'refresh_token');
    await prisma.refreshToken.updateMany({ where: { userId: m.id, rotatedAt: { not: null } }, data: { rotatedAt: new Date(Date.now() - 60_000) } });
    await refresh(m.refresh).expect(401);
    await refresh(third).expect(401);
    await refresh(cookie(elsewhere, 'refresh_token')).expect(200);
  });

  it('takes as long for an unknown address as for a wrong password', async () => {
    const m = await member();
    const timed = async (email: string) => { const start = performance.now(); await login(email, 'Wrong-password-1').expect(401); return performance.now() - start; };
    const [wrong, unknown] = [[] as number[], [] as number[]];
    for (let i = 0; i < 5; i++) { wrong.push(await timed(m.email)); unknown.push(await timed(randomUUID() + '@example.test')); }
    const median = (values: number[]) => values.sort((a, b) => a - b)[2];
    expect(median(unknown)).toBeGreaterThan(median(wrong) / 2);
  });

  it('signs every device out when the password is replaced', async () => {
    const m = await member();
    const second = await login(m.email).expect(200);
    const family = await member();
    await http().post('/api/family/profiles').set(bearer(family.token)).send({ password, name: 'Kind A', avatar: 'fox' }).expect(201);
    const device = await http().post('/api/auth/family-device').set(bearer(family.token)).set('Cookie', family.refresh).send({ password }).expect(201);
    expect(cookie(device, 'family_device')).not.toBe('');
    const next = 'Another-2-' + randomUUID();
    await nextSecond();
    const adult = await login(family.email).expect(200);
    for (const token of [m.token, adult.body.accessToken]) {
      const changed = await http().post('/api/users/me/password').set(bearer(token)).send({ currentPassword: password, newPassword: next }).expect(201);
      expect(changed.body.signedOut).toBe(true);
    }
    for (const token of [m.token, second.body.accessToken]) await http().get('/api/users/me').set(bearer(token)).expect(401);
    for (const old of [m.refresh, cookie(second, 'refresh_token')]) await http().post('/api/auth/refresh').set('Cookie', old).send({}).expect(401);
    await http().get('/api/family/devices/current').set('Cookie', cookie(device, 'family_device')).expect(401);
    await login(m.email).expect(401);
    await nextSecond();
    const again = await login(m.email, next).expect(200);
    await http().get('/api/users/me').set(bearer(again.body.accessToken)).expect(200);
  });

  it('keeps the session cookie away from scripts, plain HTTP and other sites', async () => {
    const m = await member();
    expect(m.refresh).toMatch(/HttpOnly/);
    expect(m.refresh).toMatch(/Secure/);
    expect(m.refresh).toMatch(/SameSite=Lax/);
    expect(m.refresh).toMatch(/Path=\/api\/auth/);
  });

  it('stops guessing by address and by account, without stopping others', async () => {
    const m = await member();
    const other = await member();
    const attacker = from();
    // One address against many accounts.
    for (let i = 0; i < 10; i++) await login(randomUUID() + '@example.test', 'Wrong-password-1', attacker).expect(401);
    await login(m.email, password, attacker).expect(429);
    await login(m.email).expect(200);
    // Many addresses against one account.
    let refused = '';
    for (let i = 0; i < 12 && !refused; i++) {
      const { body } = await login(m.email, 'Wrong-password-1');
      if (/Too many/.test(body.message)) refused = body.message;
    }
    expect(refused).not.toBe('');
    await login(m.email).expect(401);
    await login(other.email).expect(200);
    // The owner still gets in where they signed in before, but cannot guess without end there either.
    const known = (value: string, mark: string) => login(m.email, value).set('Cookie', mark);
    const again = await known(password, m.device).expect(200);
    expect(cookie(again, 'known_device')).not.toBe('');
    await known(password, other.device).expect(401);
    for (let i = 0; i < 10; i++) await known('Wrong-password-1', m.device).expect(401);
    expect((await known(password, m.device).expect(401)).body.message).toMatch(/Too many/);
    // A stolen session cannot try out the current password either.
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await http().post('/api/users/me/password').set(bearer(other.token)).send({ currentPassword: 'wrong', newPassword: 'Another-2-x' })).status);
    expect(statuses).toEqual([...Array(10).fill(401), 429]);
  }, 30_000);

  it('limits what one member can post, also from many addresses', async () => {
    const [m, other] = [await member(), await member()];
    const send = (token: string) => http().post('/api/testimonials').set(bearer(token)).set('X-Forwarded-For', from()).send({});
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await send(m.token)).status);
    expect(statuses).toEqual([...Array(10).fill(400), 429]);
    expect((await send(other.token)).status).toBe(400);
  });
});
