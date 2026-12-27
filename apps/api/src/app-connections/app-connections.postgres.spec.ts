import { randomUUID } from 'node:crypto';
import { Controller, Get, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import type { PluginApiContext } from '@community/plugin-sdk/api';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The journal with an app, a plugin whose app is not for children, and one without an app.
vi.mock('../plugins/registry.generated', async (original) => {
  const { apiPlugins } = await original<typeof import('../plugins/registry.generated')>();
  const small = {
    register({ CurrentUser }: PluginApiContext) {
      @Controller()
      class SmallController {
        @Get('me')
        me(@CurrentUser() user: unknown) { return user; }
      }
      return { controllers: [SmallController] };
    },
  };
  return { apiPlugins: [...apiPlugins.map((p) => ({ ...p, apps: true })), { id: 'grown-up', plugin: small, apps: true }, { id: 'no-app', plugin: small, childProfiles: true }] };
});

/**
 * App keys through the complete application: real HTTP, all global guards,
 * PostgreSQL and Redis. Run it only against a disposable database:
 *
 *   FAMILY_DISPOSABLE_DB=1 DATABASE_URL=… REDIS_URL=… pnpm --dir apps/api exec vitest run src/app-connections/app-connections.postgres.spec.ts
 */
describe.skipIf(process.env.FAMILY_DISPOSABLE_DB !== '1')('apps connected with a short code', () => {
  const prisma = new PrismaClient();
  const secret = randomUUID() + randomUUID();
  const password = 'synthetic-' + randomUUID();
  const day = '/api/p/journal/2026-01-05';
  let app: INestApplication;
  let base = '';
  let passwordHash = '';

  const http = () => request(base);
  const bearer = (token: string) => ({ Authorization: 'Bearer ' + token });
  const cookieOf = (res: request.Response, name: string) =>
    ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []).find((c) => c.startsWith(name + '='))?.split(';')[0] ?? '';
  const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1001 - (Date.now() % 1000)));
  const signIn = async (email: string) => (await http().post('/api/auth/login').send({ email, password }).expect(200)).body.accessToken as string;
  const code = async (token: string, pluginId = 'journal') => (await http().post('/api/app-connections/codes').set(bearer(token)).send({ pluginId }).expect(201)).body.code as string;
  const claim = (value: string) => http().post('/api/app-connections').send({ code: value });
  const connect = async (token: string, pluginId?: string) => (await claim(await code(token, pluginId)).expect(201)).body as { key: string; memberId: string; name: string; pluginId: string };
  const write = (key: string, thoughts: string) => http().put(day).set(bearer(key))
    .send({ content: { threeGoals: [], mustDoTasks: [], whoIWantToBe: '', lookingForwardTo: '', importantPeople: '', thoughts } });
  const stored = async (userId: string) => (await prisma.journalEntry.findMany({ where: { userId } })).map((e) => (e.content as { thoughts: string }).thoughts);

  async function family() {
    const email = randomUUID() + '@example.test';
    const { id } = await prisma.user.create({ data: { name: 'Synthetic guardian', email, passwordHash, role: 'ADMIN' } });
    const first = await signIn(email);
    const kids: string[] = [];
    for (const name of ['Kind A', 'Kind B']) {
      kids.push((await http().post('/api/family/profiles').set(bearer(first)).send({ password, name, avatar: 'fox' }).expect(201)).body.id);
    }
    const device = cookieOf(await http().post('/api/auth/family-device').set(bearer(first)).send({ password }).expect(201), 'family_device');
    await nextSecond();
    const adult = await signIn(email);
    const child = async (profileId: string) =>
      (await http().post('/api/family/devices/current/select').set('Cookie', device).send({ profileId }).expect(200)).body.accessToken as string;
    return { id, email, adult, kids, child };
  }

  beforeAll(async () => {
    Object.assign(process.env, {
      JWT_SECRET: secret, JWT_REFRESH_SECRET: secret + 'refresh', THROTTLE_DISABLE: 'true', NODE_ENV: 'test',
      SQUARE_CAPABILITIES: 'feed,messages,events,courses,journal,assessments,testimonials,recordings,gamification,learning-groups,clubs,managed-profiles',
    });
    passwordHash = await argon2.hash(password);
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

  it('lets the app of one child save as this child, also after the browser changed to a sibling', async () => {
    const f = await family();
    const [a, b] = f.kids;
    const link = await connect(await f.child(a));
    expect(link).toEqual({ key: expect.stringMatching(/^sqa_/), pluginId: 'journal', memberId: a, name: 'Kind A' });
    await f.child(b);
    await write(link.key, 'from the app').expect(200);
    expect([await stored(a), await stored(b), await stored(f.id)]).toEqual([['from the app'], [], []]);
    // Only a hash is stored.
    expect(JSON.stringify(await prisma.appConnection.findMany({ where: { userId: a } }))).not.toContain(link.key);
  });

  it('takes a code once, however it is typed, and only the newest one', async () => {
    const { adult } = await family();
    const old = await code(adult);
    const fresh = await code(adult);
    await claim(old).expect(404);
    const typed = fresh.toLowerCase().replace(/^(....)/, '$1 - ');
    const answers = await Promise.all([claim(typed), claim(typed), claim(typed)]);
    expect(answers.map((r) => r.status).sort()).toEqual([201, 404, 404]);
    await claim('AAAAAAAA').expect(404);
    await claim('').expect(404);
    await http().post('/api/app-connections').send({}).expect(400);
  });

  it('gives a key for its own plugin and nothing else', async () => {
    const f = await family();
    const { key } = await connect(f.adult);
    const routes = (app.getHttpAdapter().getInstance()._router?.stack ?? app.getHttpAdapter().getInstance().router.stack) as { route?: { path: string; methods: Record<string, boolean> } }[];
    const reached: string[] = [];
    let refused = 0;
    for (const { route } of routes) {
      if (!route || !route.path.startsWith('/api/') || route.path === '/api/{*path}' || route.path.startsWith('/api/p/journal')) continue;
      for (const method of ['get', 'post', 'put', 'patch', 'delete'].filter((m) => route.methods[m])) {
        if (method === 'delete' && route.path === '/api/app-connections/current') continue;
        const path = route.path.replace(/:\w+/g, 'x').replace(/\*.*$/, 'x');
        const res = await (http() as unknown as Record<string, (p: string) => request.Test>)[method](path).set(bearer(key)).send({});
        if (res.status === 403) refused++;
        else reached.push(`${method} ${route.path}`);
      }
    }
    expect(refused).toBeGreaterThan(150);
    // The same routes answer without any sign-in, so the key opened none of them.
    for (const entry of reached) {
      const [method, path] = entry.split(' ');
      const res = await (http() as unknown as Record<string, (p: string) => request.Test>)[method](path.replace(/:\w+/g, 'x')).send({});
      expect(/Invalid or expired token/.test(res.text), entry).toBe(false);
    }
    // The administrator's own app is not an administrator.
    const other = await connect(f.adult, 'grown-up');
    expect((await http().get('/api/p/grown-up/me').set(bearer(other.key)).expect(200)).body).toMatchObject({ id: f.id, role: 'MEMBER', profile: { managed: false } });
    await http().get(day).set(bearer(other.key)).expect(403);
    await http().get('/api/p/no-app/me').set(bearer(key)).expect(403);
    for (const wrong of ['sqa_', key + 'x', key.slice(0, -1), 'sqa_' + 'A'.repeat(43)]) await http().get(day).set(bearer(wrong)).expect(401);
  });

  it('offers codes only for plugins with an app, and to a child only for its own plugins', async () => {
    const f = await family();
    const ask = (token: string, pluginId: string) => http().post('/api/app-connections/codes').set(bearer(token)).send({ pluginId });
    await http().post('/api/app-connections/codes').send({ pluginId: 'journal' }).expect(401);
    await ask(f.adult, 'no-app').expect(404);
    await ask(f.adult, 'unknown').expect(404);
    const child = await f.child(f.kids[0]);
    await ask(child, 'grown-up').expect(404);
    await http().get('/api/app-connections').set(bearer(child)).expect(403);
  });

  it('lets only the family withdraw access, at once, and keeps the data', async () => {
    const f = await family();
    const stranger = await family();
    const [a, b] = f.kids;
    const own = await connect(f.adult);
    const childs = await connect(await f.child(a));
    const siblings = await connect(await f.child(b));
    const list = (await http().get('/api/app-connections').set(bearer(f.adult)).expect(200)).body as { id: string; childName: string | null }[];
    expect(list.map((c) => c.childName)).toEqual(['Kind B', 'Kind A', null]);
    expect(JSON.stringify(list)).not.toMatch(/keyHash|sqa_/);
    expect((await http().get('/api/app-connections').set(bearer(stranger.adult)).expect(200)).body).toEqual([]);
    const id = list.find((c) => c.childName === 'Kind A')!.id;
    await http().delete('/api/app-connections/' + id).set(bearer(stranger.adult)).expect(404);
    await http().delete('/api/app-connections/' + id).set(bearer(await f.child(a))).expect(403);
    await write(childs.key, 'before').expect(200);
    await http().delete('/api/app-connections/' + id).set(bearer(f.adult)).expect(200);
    await write(childs.key, 'after').expect(401);
    expect(await stored(a)).toEqual(['before']);
    await write(siblings.key, 'sibling').expect(200);
    // The app disconnects itself, and only itself.
    await http().delete('/api/app-connections/current').set(bearer(siblings.key)).expect(200);
    await write(siblings.key, 'after').expect(401);
    await write(own.key, 'adult').expect(200);
  });

  it('stops for a paused or deleted profile, a reset password and an app nobody used', async () => {
    const f = await family();
    const [a, b] = f.kids;
    const first = await connect(await f.child(a));
    const second = await connect(await f.child(b));
    const waiting = await code(await f.child(b));
    await http().patch('/api/family/profiles/' + a).set(bearer(f.adult)).send({ password, isActive: false }).expect(200);
    await write(first.key, 'paused').expect(401);
    await http().patch('/api/family/profiles/' + a).set(bearer(f.adult)).send({ password, isActive: true }).expect(200);
    await write(first.key, 'again').expect(200);

    await prisma.appConnection.updateMany({ where: { userId: a }, data: { lastSeenAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } });
    await write(first.key, 'used').expect(200);
    expect(Date.now() - (await prisma.appConnection.findFirstOrThrow({ where: { userId: a } })).lastSeenAt.getTime()).toBeLessThan(60_000);
    await prisma.appConnection.updateMany({ where: { userId: a }, data: { lastSeenAt: new Date(Date.now() - 91 * 24 * 60 * 60 * 1000) } });
    await write(first.key, 'forgotten').expect(401);

    await prisma.user.update({ where: { id: f.id }, data: { passwordChangedAt: new Date() } });
    await write(second.key, 'after reset').expect(401);
    await claim(waiting).expect(404);

    await nextSecond();
    await http().delete('/api/family/profiles/' + b).set(bearer(await signIn(f.email))).send({ password }).expect(200);
    expect(await prisma.appConnection.count({ where: { userId: b } })).toBe(0);
  });

  it('is part of the export without the key, and goes with the account', async () => {
    const f = await family();
    const own = await connect(f.adult);
    const childs = await connect(await f.child(f.kids[0]));
    const data = (await http().get('/api/gdpr/export').set(bearer(f.adult)).expect(200)).body;
    expect(data.user.appConnections).toEqual([{ pluginId: 'journal', createdAt: expect.any(String), lastSeenAt: expect.any(String) }]);
    expect(data.profiles[0].appConnections).toHaveLength(1);
    await http().delete('/api/gdpr/account').set(bearer(f.adult)).expect(200);
    await write(own.key, 'gone').expect(401);
    await write(childs.key, 'gone').expect(401);
    expect(await prisma.appConnection.count({ where: { userId: { in: [f.id, ...f.kids] } } })).toBe(0);
  });

  it('keeps the number of apps small', async () => {
    const f = await family();
    for (let i = 0; i < 10; i++) await connect(f.adult);
    await http().post('/api/app-connections/codes').set(bearer(f.adult)).send({ pluginId: 'journal' }).expect(409);
  }, 30_000);
});
