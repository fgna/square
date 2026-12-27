import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Managed child profiles (#113) through the complete application: real HTTP,
 * all global guards, PostgreSQL and Redis, with synthetic families. The
 * journal is the neutral activity. Run it only against a disposable database:
 *
 *   FAMILY_DISPOSABLE_DB=1 DATABASE_URL=… REDIS_URL=… pnpm --dir apps/api exec vitest run src/family/family.postgres.spec.ts
 */
describe.skipIf(process.env.FAMILY_DISPOSABLE_DB !== '1')('managed child profiles on PostgreSQL with synthetic families', () => {
  const prisma = new PrismaClient();
  const secret = randomUUID() + randomUUID();
  const password = 'synthetic-' + randomUUID();
  const day = '/api/p/journal/2026-01-05';
  type Family = { email: string; guardian: string; adult: string; refresh: string; kids: string[]; device: string };
  let app: INestApplication;
  let base = '';
  let passwordHash = '';

  const http = () => request(base);
  const bearer = (token: string) => ({ Authorization: 'Bearer ' + token });
  const cookieOf = (res: request.Response, name: string) =>
    ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []).find((c) => c.startsWith(name + '='))?.split(';')[0] ?? '';

  async function signIn(email: string) {
    const res = await http().post('/api/auth/login').send({ email, password }).expect(200);
    return { token: res.body.accessToken as string, refresh: cookieOf(res, 'refresh_token') };
  }
  const ok = (r: request.Response) => expect(r.status).toBeLessThan(300);
  /** JWT times have one-second resolution; a token from the second of a revocation counts as older. */
  const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1001 - (Date.now() % 1000)));

  async function family(kids: string[], start = true): Promise<Family> {
    const email = randomUUID() + '@example.test';
    const { id: guardian } = await prisma.user.create({ data: { name: 'Synthetic guardian', email, passwordHash } });
    const { token: adult, refresh } = await signIn(email);
    const ids: string[] = [];
    for (const name of kids) {
      const res = await http().post('/api/family/profiles').set(bearer(adult)).send({ password, name, avatar: 'fox' }).expect(201);
      ids.push(res.body.id);
    }
    let device = '';
    if (start) {
      const res = await http().post('/api/auth/family-device').set(bearer(adult)).set('Cookie', refresh).send({ password }).expect(201);
      device = cookieOf(res, 'family_device');
      expect(device).not.toBe('');
    }
    return { email, guardian, adult, refresh, kids: ids, device };
  }
  const pick = (f: Family, profileId: string) => http().post('/api/family/devices/current/select').set('Cookie', f.device).send({ profileId });
  const token = async (f: Family, profileId: string) => (await pick(f, profileId).expect(200)).body.accessToken as string;
  const entry = (thoughts: string) => ({ threeGoals: [], mustDoTasks: [], whoIWantToBe: '', lookingForwardTo: '', importantPeople: '', thoughts });
  const write = (t: string, text: string) => http().put(day).set(bearer(t)).send({ content: entry(text) });
  const read = (t: string) => http().get(day).set(bearer(t));
  const stored = async (userId: string) => (await prisma.journalEntry.findMany({ where: { userId } })).map((e) => (e.content as { thoughts: string }).thoughts);

  beforeAll(async () => {
    Object.assign(process.env, {
      JWT_SECRET: secret, JWT_REFRESH_SECRET: secret + 'refresh', THROTTLE_DISABLE: 'true', NODE_ENV: 'test',
      SQUARE_CAPABILITIES: 'feed,messages,events,courses,journal,assessments,testimonials,recordings,gamification,learning-groups,clubs,managed-profiles',
    });
    passwordHash = await argon2.hash(password);
    // Imported late: capabilities and secrets are read when the modules load.
    const { AppModule } = await import('../app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication({ logger: ['error'] });
    app.use(cookieParser());
    app.setGlobalPrefix('api', { exclude: ['health'] });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  }, 60_000);
  afterAll(async () => { await app?.close(); await prisma.$disconnect(); });

  it('keeps one activity separate for the adult and both children after switching, refresh and a new sign-in', async () => {
    const f = await family(['Kind A', 'Kind B'], false);
    const [a, b] = f.kids;
    expect(await prisma.user.findMany({ where: { guardianId: f.guardian }, select: { email: true, passwordHash: true } }))
      .toEqual([{ email: null, passwordHash: null }, { email: null, passwordHash: null }]);
    await write(f.adult, 'adult').expect(ok);
    const start = await http().post('/api/auth/family-device').set(bearer(f.adult)).set('Cookie', f.refresh).send({ password }).expect(201);
    f.device = cookieOf(start, 'family_device');
    await write(await token(f, a), 'child A').expect(ok);
    await write(await token(f, b), 'child B').expect(ok);
    // Page reload: the device mints a fresh token for the same child.
    const again = await http().post('/api/family/devices/current/refresh').set('Cookie', f.device).expect(200);
    expect(again.body.profile.id).toBe(b);
    expect((await read(again.body.accessToken).expect(200)).body.content.thoughts).toBe('child B');
    expect((await read(await token(f, a)).expect(200)).body.content.thoughts).toBe('child A');
    // Parent unlock, sign-out, sign-in: the adult still sees only the adult's entry.
    await nextSecond();
    const unlocked = await http().post('/api/family/devices/current/unlock').set('Cookie', f.device).send({ password }).expect(200);
    expect((await read(unlocked.body.accessToken).expect(200)).body.content.thoughts).toBe('adult');
    await http().post('/api/auth/logout').set(bearer(unlocked.body.accessToken)).set('Cookie', cookieOf(unlocked, 'refresh_token')).send({}).expect(ok);
    expect((await read((await signIn(f.email)).token).expect(200)).body.content.thoughts).toBe('adult');
    expect([await stored(f.guardian), await stored(a), await stored(b)]).toEqual([['adult'], ['child A'], ['child B']]);
  });

  it('gives a child nothing of a sibling or another family through forged ids or tokens', async () => {
    const f = await family(['Kind A', 'Kind B']);
    const other = await family(['Fremdes Kind']);
    const [a, b] = f.kids;
    await write(await token(other, other.kids[0]), 'other family').expect(ok);
    await write(await token(f, b), 'child B').expect(ok);
    const childA = await token(f, a);
    const jwt = new JwtService({ secret });
    const claims = jwt.decode(childA) as Record<string, unknown>;

    // Ids in the query or body never choose whose data is used.
    for (const id of [b, f.guardian, other.kids[0]]) {
      const seen = await read(childA).query({ userId: id });
      expect(JSON.stringify(seen.body ?? null)).not.toMatch(/child B|other family/);
      const res = await http().put(day).set(bearer(childA)).send({ userId: id, content: entry('forged') });
      expect(res.status).toBe(400);
    }
    // Another family's profile cannot be picked, and a device needs its own cookie.
    await pick(f, other.kids[0]).expect(404);
    await pick(f, f.guardian).expect(404);
    await http().post('/api/family/devices/current/select').send({ profileId: a }).expect(401);
    const current = await token(f, a);
    const cv = (jwt.decode(current) as { cv: number }).cv;
    // Even a correctly signed token is refused when its claims do not match the database.
    const { exp: _exp, iat: _iat, ...good } = { ...claims, cv } as Record<string, unknown>;
    expect((await read(jwt.sign(good))).status).not.toBe(401);
    for (const wrong of [{ sub: b }, { sub: other.kids[0] }, { act: other.guardian }, { cv: cv + 1 }, { cv: cv - 1 }, { role: 'ADMIN' }, { ctx: 'adult' }, { ctx: undefined }, { dev: 'x' }]) {
      await read(jwt.sign(JSON.parse(JSON.stringify({ ...good, ...wrong })))).expect(401);
    }
    await read(new JwtService({ secret: 'some-other-secret' }).sign(good)).expect(401);
    expect([await stored(a), await stored(b), await stored(other.kids[0])]).toEqual([[], ['child B'], ['other family']]);
  });

  it('answers 403 to a child on every other route and never returns adult rights without the password', async () => {
    const f = await family(['Kind A']);
    // The application's own route table: a route added later is covered as well.
    const routes = (app.getHttpAdapter().getInstance()._router?.stack ?? app.getHttpAdapter().getInstance().router.stack) as { route?: { path: string; methods: Record<string, boolean> } }[];
    const allowed = /^\/api\/(?:p\/journal|family\/devices\/current|app-connections\/codes)(?:\/|$)|^\/api\/users\/me$/;
    const checked: string[] = [];
    const reached: string[] = [];
    let child = await token(f, f.kids[0]);
    for (const { route } of routes) {
      if (!route || !route.path.startsWith('/api/') || route.path === '/api/{*path}') continue;
      for (const method of ['get', 'post', 'put', 'patch', 'delete'].filter((m) => route.methods[m])) {
        const path = route.path.replace(/:\w+/g, 'x').replace(/\*.*$/, 'x');
        if (allowed.test(path) && !(path === '/api/users/me' && method !== 'get')) continue;
        const res = await (http() as unknown as Record<string, (p: string) => request.Test>)[method](path).set(bearer(child)).send({});
        checked.push(method + ' ' + path);
        expect(res.status, `${method} ${path}`).toBeLessThan(500);
        if (res.status !== 403) reached.push(`${method} ${route.path}`);
      }
    }
    expect(checked.length).toBeGreaterThan(150);
    // Public routes ignore the token altogether; they are listed so that a new one is a decision, not an accident.
    expect(reached.sort()).toEqual([...PUBLIC_ROUTES].sort());

    // The adult's own sessions on this browser ended when family mode started.
    await read(f.adult).expect(401);
    await http().post('/api/auth/refresh').set('Cookie', f.refresh).expect(401);
    await http().post('/api/auth/refresh').set('Cookie', f.device).expect(401);
    for (let i = 0; i < 5; i++) await http().post('/api/family/devices/current/unlock').set('Cookie', f.device).send({ password: 'wrong-' + i }).expect(403);
    // Locked now, even with the right password; the child can carry on.
    await http().post('/api/family/devices/current/unlock').set('Cookie', f.device).send({ password }).expect(429);
    child = await token(f, f.kids[0]);
    await write(child, 'still playing').expect(ok);
  }, 30_000);

  it('never stores a delayed or concurrent write under the wrong child', async () => {
    const f = await family(['Kind A', 'Kind B']);
    const [a, b] = f.kids;
    const late = await token(f, a);
    await token(f, b);
    await write(late, 'late A').expect(401);
    expect([await stored(a), await stored(b)]).toEqual([[], []]);
    // Switches and writes at the same time: each write lands with its own child or is refused.
    for (let round = 0; round < 10; round++) {
      const tokenA = await token(f, a);
      const [switched, written] = await Promise.all([pick(f, b), write(tokenA, 'from A')]);
      expect(switched.status).toBe(200);
      expect([200, 201, 401]).toContain(written.status);
      await write(switched.body.accessToken, 'from B').expect(ok);
    }
    expect((await stored(a)).every((t) => t === 'from A')).toBe(true);
    expect(await stored(b)).toEqual(['from B']);
  });

  it('ends access at once on deactivation, device removal and a password reset', async () => {
    const f = await family(['Kind A', 'Kind B']);
    const [a, b] = f.kids;
    await nextSecond();
    const { token: adult } = await signIn(f.email);
    let child = await token(f, a);
    await http().patch('/api/family/profiles/' + a).set(bearer(adult)).send({ password, isActive: false }).expect(200);
    await write(child, 'after deactivation').expect(401);
    await pick(f, a).expect(404);
    await http().post('/api/family/devices/current/refresh').set('Cookie', f.device).expect(401);

    child = await token(f, b);
    const [device] = (await http().get('/api/family/devices').set(bearer(adult)).expect(200)).body;
    // Another family cannot sign the device out.
    const other = await family(['Fremdes Kind'], false);
    await http().delete('/api/family/devices/' + device.id).set(bearer(other.adult)).expect(404);
    await http().patch('/api/family/profiles/' + b).set(bearer(other.adult)).send({ password, isActive: false }).expect(404);
    await http().delete('/api/family/profiles/' + b).set(bearer(other.adult)).send({ password }).expect(404);
    await write(child, 'before removal').expect(ok);
    await http().delete('/api/family/devices/' + device.id).set(bearer(adult)).expect(200);
    await write(child, 'after removal').expect(401);
    await pick(f, b).expect(401);
    expect(await stored(b)).toEqual(['before removal']);

    const g = await family(['Kind C']);
    child = await token(g, g.kids[0]);
    await prisma.user.update({ where: { id: g.guardian }, data: { passwordChangedAt: new Date() } });
    await write(child, 'after reset').expect(401);
    await pick(g, g.kids[0]).expect(401);
  });

  it('exports a child\'s progress to the guardian and removes everything on deletion', async () => {
    const f = await family(['Kind A', 'Kind B']);
    const [a, b] = f.kids;
    for (const [userId, text] of [[f.guardian, 'adult save'], [a, 'save A'], [b, 'save B']]) {
      await prisma.taskAttempt.create({ data: { userId, taskId: 'sample.save', taskVersion: 1, response: { text }, correct: true, idempotencyKey: 'sample-save' } });
      await prisma.taskHintSession.create({ data: { userId, taskId: 'sample.save', taskVersion: 1, idempotencyKey: 'sample-hint' } });
      await prisma.gameWallet.create({ data: { userId, balance: 7 } });
      await prisma.gameTransaction.create({ data: { userId, delta: 7, kind: 'sample', reference: randomUUID() } });
    }
    await prisma.allCalendarSubscription.create({ data: { userId: f.guardian, token: randomUUID() } });
    await write(await token(f, a), 'child A').expect(ok);
    await nextSecond();
    const { token: adult } = await signIn(f.email);
    const data = (await http().get('/api/gdpr/export').set(bearer(adult)).expect(200)).body;
    expect(data.user.taskAttempts.map((t: any) => t.response.text)).toEqual(['adult save']);
    expect(data.profiles.map((p: any) => [p.id, p.taskAttempts[0].response.text, p.taskHintSessions.length, p.gameWallet.balance, p.gameTransactions.length, p.journalEntries.length]))
      .toEqual([[a, 'save A', 1, 7, 1, 1], [b, 'save B', 1, 7, 1, 0]]);
    expect(JSON.stringify(data)).not.toContain(passwordHash);

    const rows = async (userId: string) => [
      await prisma.taskAttempt.count({ where: { userId } }), await prisma.taskHintSession.count({ where: { userId } }),
      await prisma.gameWallet.count({ where: { userId } }), await prisma.gameTransaction.count({ where: { userId } }),
      await prisma.journalEntry.count({ where: { userId } }), await prisma.allCalendarSubscription.count({ where: { userId } }),
    ];
    // Deleting one child leaves the sibling alone.
    await http().delete('/api/family/profiles/' + a).set(bearer(adult)).send({ password: 'wrong' }).expect(403);
    await http().delete('/api/family/profiles/' + a).set(bearer(adult)).send({ password }).expect(200);
    expect(await prisma.user.findUnique({ where: { id: a } })).toBeNull();
    expect([await rows(a), await rows(b)]).toEqual([[0, 0, 0, 0, 0, 0], [1, 1, 1, 1, 0, 0]]);
    const unrelated = await family(['Fremdes Kind'], false);
    await prisma.taskAttempt.create({ data: { userId: unrelated.kids[0], taskId: 'sample.save', taskVersion: 1, response: {}, correct: true, idempotencyKey: 'sample-save' } });
    const childB = await token(f, b);
    await http().delete('/api/gdpr/account').set(bearer(adult)).expect(200);
    await read(childB).expect(401);
    expect(await prisma.user.count({ where: { guardianId: f.guardian } })).toBe(0);
    expect(await prisma.profileDevice.count({ where: { guardianId: f.guardian } })).toBe(0);
    expect([await rows(f.guardian), await rows(b)]).toEqual([[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]]);
    expect(await prisma.taskAttempt.count({ where: { userId: unrelated.kids[0] } })).toBe(1);
  });

  it('exports what a member wrote without credentials or others\' messages, and removes their traces on deletion', async () => {
    const f = await family([], false);
    const other = await family([], false);
    const calendarToken = randomUUID();
    const picture = `/uploads/avatars/${randomUUID()}.png`;
    const file = join(process.cwd(), picture);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'synthetic');
    await prisma.user.update({ where: { id: f.guardian }, data: { calendarToken, avatarUrl: picture } });
    await prisma.goal.create({ data: { userId: f.guardian, title: 'my goal' } });
    await prisma.assessment.create({ data: { userId: f.guardian, scores: {}, answers: { create: { questionId: 'q', dimension: 'd', text: 'my answer', score: 3 } } } });
    await prisma.conversation.create({ data: {
      participants: { create: [{ userId: f.guardian }, { userId: other.guardian }] },
      messages: { create: [{ senderId: f.guardian, content: 'my message' }, { senderId: other.guardian, content: 'private reply' }] },
    } });
    await prisma.invite.create({ data: { email: f.email.toUpperCase(), token: randomUUID(), invitedById: other.guardian, expiresAt: new Date() } });

    // The notice is recorded once per version, only for the current one and never for a child.
    await prisma.platformSettings.upsert({ where: { id: 'default' }, create: { privacyNoticeEnabled: true, privacyNoticeVersion: '2026-01' }, update: { privacyNoticeEnabled: true, privacyNoticeVersion: '2026-01' } });
    const confirm = (version: unknown) => http().post('/api/gdpr/privacy-notice').set(bearer(f.adult)).send({ version });
    const first = await confirm('2026-01').expect(201);
    expect((await confirm('2026-01').expect(201)).body).toEqual(first.body);
    await confirm('2025-12').expect(409);
    await confirm(undefined).expect(409);
    await prisma.platformSettings.update({ where: { id: 'default' }, data: { privacyNoticeVersion: '2026-02' } });
    await confirm('2026-01').expect(409);
    await confirm('2026-02').expect(201);
    expect((await http().get('/api/gdpr/export').set(bearer(f.adult)).expect(200)).body.user.privacyAcknowledgements.map((a: any) => a.version)).toEqual(['2026-02', '2026-01']);

    const text = JSON.stringify((await http().get('/api/gdpr/export').set(bearer(f.adult)).expect(200)).body);
    for (const own of ['my goal', 'my answer', 'my message', picture]) expect(text).toContain(own);
    for (const secret of ['private reply', other.email, calendarToken, passwordHash, f.refresh.split('=')[1]]) expect(text).not.toContain(secret);

    await http().delete('/api/gdpr/account').set(bearer(f.adult)).expect(200);
    expect(existsSync(file)).toBe(false);
    expect(await prisma.invite.count({ where: { email: { equals: f.email, mode: 'insensitive' } } })).toBe(0);
    expect(await prisma.goal.count({ where: { userId: f.guardian } })).toBe(0);
    // The conversation stays readable for the other side.
    expect(await prisma.message.count({ where: { senderId: f.guardian } })).toBe(1);
    await http().post('/api/auth/login').send({ email: f.email, password }).expect(401);
    await http().get('/api/users/me').set(bearer(other.adult)).expect(200);
  });
});

/** Routes that work without any sign-in, so a child's token changes nothing there. */
const PUBLIC_ROUTES = [
  'post /api/auth/register', 'post /api/auth/register/verify', 'post /api/auth/login', 'post /api/auth/refresh', 'post /api/auth/logout',
  'post /api/auth/password-reset/request', 'post /api/auth/password-reset/confirm', 'post /api/auth/oauth/google', 'post /api/auth/oauth/linkedin',
  // Each needs its own secret: a feed address, a payment signature or an issuer credential.
  'get /api/calendar/:token/feed.ics', 'get /api/calendar/all/:token/feed.ics', 'post /api/billing/webhook',
  'post /api/gamification/issuer/events', 'post /api/gamification/issuer/spends',
  'get /api/platform/branding', 'post /api/gdpr/consent/anonymous', 'get /api/categories', 'get /api/categories/:slug',
  'get /api/testimonials', 'get /api/platform/trailer',
  // Needs the short code a signed-in member was shown.
  'post /api/app-connections',
];
