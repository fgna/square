import { randomUUID } from 'node:crypto';
import { Body, Controller, Delete, Get, INestApplication, Param, Post, Query } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { ApiPlugin } from '@community/plugin-sdk/api';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { CapabilityGuard } from '../config/capabilities.guard';
import { instanceCapabilities, type Capability } from '../config/capabilities';
import { GdprService } from '../gdpr/gdpr.service';
import { PrismaService } from '../prisma/prisma.service';
import { PluginsModule } from './plugins.module';

/** A thin plugin that forwards to ctx.data.clubs; the acting member always comes from the token. */
const plugin: ApiPlugin = {
  register({ CurrentUser, data: { clubs } }) {
    @Controller('clubs')
    class ClubsController {
      @Get() mine(@CurrentUser('id') me: string) { return clubs.mine(me); }
      @Post() create(@CurrentUser('id') me: string, @Body() body: { name: string; nickname: string; animal: string }) {
        return clubs.create(me, body);
      }
      @Post('join') join(@CurrentUser('id') me: string, @Body() body: { code: string; nickname: string; animal: string }) {
        return clubs.requestJoin(me, body.code, body);
      }
      @Delete('requests/:id') withdraw(@CurrentUser('id') me: string, @Param('id') id: string) { return clubs.withdraw(me, id); }
      @Get(':id') get(@CurrentUser('id') me: string, @Param('id') id: string) { return clubs.get(me, id); }
      @Post(':id/requests/:request/approve') approve(@CurrentUser('id') me: string, @Param('id') id: string, @Param('request') r: string) {
        return clubs.approve(me, id, r);
      }
      @Post(':id/requests/:request/decline') decline(@CurrentUser('id') me: string, @Param('id') id: string, @Param('request') r: string) {
        return clubs.decline(me, id, r);
      }
      @Delete(':id/members/:member') remove(@CurrentUser('id') me: string, @Param('id') id: string, @Param('member') m: string) {
        return clubs.remove(me, id, m);
      }
      @Post(':id/leave') leave(@CurrentUser('id') me: string, @Param('id') id: string) { return clubs.leave(me, id); }
      @Post(':id/code') renew(@CurrentUser('id') me: string, @Param('id') id: string) { return clubs.renewCode(me, id); }
      @Post(':id/records') record(@CurrentUser('id') me: string, @Param('id') id: string, @Body() body: { kind: string; key: string; data: unknown }) {
        return clubs.record(me, id, body);
      }
      @Get(':id/records') records(@CurrentUser('id') me: string, @Param('id') id: string, @Query('kind') kind?: string) {
        return clubs.records(me, id, kind ? { kind } : {});
      }
    }
    return { controllers: [ClubsController] };
  },
};

type View = { id: string; name: string; code: string | null; me: string; members: Array<{ id: string; nickname: string; animal: string; creator: boolean }>; requests: Array<{ id: string }> };

describe.skipIf(process.env.PLUGIN_CLUBS_DISPOSABLE_DB !== '1')('plugin clubs on PostgreSQL with synthetic learners', () => {
  const prisma = new PrismaClient();
  const secret = randomUUID();
  const jwt = new JwtService({ secret });
  const previousSecret = process.env.JWT_SECRET;
  const capabilities = instanceCapabilities as Set<Capability>;
  const previouslyEnabled = capabilities.has('clubs');
  const ids: Record<string, string> = {};
  const names = ['kid0', 'kid1', 'kid2', 'kid3', 'kid4', 'kid5', 'kid6', 'kid7', 'kid8', 'kid9', 'outsider'];
  let app: INestApplication;
  const pathA = '/api/p/club-a/clubs';
  const pathB = '/api/p/club-b/clubs';
  let base = '';
  // One listening server: dozens of simultaneous requests must not each open their own.
  const http = () => request(base);
  const as = (name: string) => 'Bearer ' + jwt.sign({ sub: ids[name] });
  // Nicknames are ids of the plugin's fixed choices; "Star kid7" becomes "star-hazel".
  const WORDS = ['amber', 'birch', 'cedar', 'dune', 'ember', 'fern', 'gale', 'hazel', 'iris', 'juniper'];
  const choice = (label: string) => label.toLowerCase().replace(/kid(\d)/g, (_, d: string) => WORDS[Number(d)]).replace(/\s+/g, '-');
  const fox = (nickname: string) => ({ nickname: choice(nickname), animal: 'fox' });

  async function club(creator: string, joiners: string[], name = 'sky-builders'): Promise<View> {
    const created = await http().post(pathA).set('Authorization', as(creator)).send({ name, ...fox('Captain ' + creator) }).expect(201);
    for (const kid of joiners) {
      const asked = await http().post(pathA + '/join').set('Authorization', as(kid)).send({ code: created.body.code, ...fox('Star ' + kid) }).expect(201);
      await http().post(`${pathA}/${created.body.id}/requests/${asked.body.id}/approve`).set('Authorization', as(creator)).expect(201);
    }
    return (await http().get(`${pathA}/${created.body.id}`).set('Authorization', as(creator)).expect(200)).body;
  }

  /** Waits until a request is blocked on a lock in PostgreSQL. */
  async function untilBlocked() {
    for (let i = 0; i < 300; i++) {
      const [{ n }] = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*)::bigint AS n FROM pg_locks WHERE NOT granted`;
      if (n > 0n) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('The request never waited for the lock');
  }

  /**
   * Runs `work` in a transaction and keeps it open, starts the request, waits until the
   * request is blocked by that transaction, then commits: a fixed, reproducible order.
   */
  async function whileHolding<T>(work: (db: Prisma.TransactionClient) => Promise<unknown>, start: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let held!: () => void;
    const holding = new Promise<void>((resolve) => { held = resolve; });
    const tx = prisma.$transaction(async (db) => { await work(db); held(); await gate; }, { timeout: 30_000 });
    await holding;
    const result = start();
    try { await untilBlocked(); } finally { release(); }
    await tx;
    return result;
  }

  beforeAll(async () => {
    process.env.JWT_SECRET = secret;
    capabilities.add('clubs');
    for (const name of names) {
      const user = await prisma.user.create({ data: { name: 'Real Name ' + name, email: randomUUID() + '@example.test', isActive: true } });
      ids[name] = user.id;
    }
    const module = await Test.createTestingModule({
      imports: [PluginsModule.register([{ id: 'club-a', plugin }, { id: 'club-b', plugin }])],
      providers: [JwtStrategy, { provide: APP_GUARD, useClass: JwtAuthGuard }, { provide: APP_GUARD, useClass: CapabilityGuard }],
    }).overrideProvider(PrismaService).useValue(prisma).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  afterAll(async () => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
    if (!previouslyEnabled) capabilities.delete('clubs');
    await app?.close();
    try {
      const all = Object.values(ids);
      await prisma.pluginClub.deleteMany({ where: { members: { some: { userId: { in: all } } } } });
      await prisma.pluginClub.deleteMany({ where: { members: { none: {} } } });
      if (all.length) await prisma.user.deleteMany({ where: { id: { in: all } } });
    } finally {
      await prisma.$disconnect();
    }
  });

  it('joins only by code and the creator’s approval, and shows nicknames only', async () => {
    await http().get(pathA).expect(401);
    const created = await http().post(pathA).set('Authorization', as('kid0'))
      .send({ name: 'sky-builders', ...fox('Captain'), userId: ids.outsider }).expect(201);
    const clubId = created.body.id;
    expect(created.body).toMatchObject({ name: 'sky-builders', requests: [], members: [{ nickname: 'captain', animal: 'fox', creator: true }] });
    expect(created.body.code).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);

    // No search: an unknown code and a club id are both "not found" for non-members.
    await http().post(pathA + '/join').set('Authorization', as('kid1')).send({ code: 'AAAAAAAA', ...fox('Star') }).expect(404);
    await http().get(`${pathA}/${clubId}`).set('Authorization', as('outsider')).expect(404);
    await http().get(`${pathA}/${clubId}/records`).set('Authorization', as('outsider')).expect(404);
    await http().post(`${pathA}/${clubId}/records`).set('Authorization', as('outsider')).send({ kind: 'gift', key: 'k-outsider-1', data: 1 }).expect(404);

    const code = created.body.code.toLowerCase().replace(/^(....)/, '$1-');
    const asked = await http().post(pathA + '/join').set('Authorization', as('kid1')).send({ code, ...fox('Star') }).expect(201);
    expect(asked.body).toEqual({ id: expect.any(String), clubName: 'sky-builders' });
    // Asking twice is the same request.
    const again = await http().post(pathA + '/join').set('Authorization', as('kid1')).send({ code, ...fox('Star') }).expect(201);
    expect(again.body.id).toBe(asked.body.id);
    expect((await http().get(pathA).set('Authorization', as('kid1')).expect(200)).body)
      .toEqual({ clubs: [], pending: [{ id: asked.body.id, nickname: 'star', animal: 'fox', clubName: 'sky-builders' }] });
    // A request does not let anyone in: the asking child still sees nothing of the club.
    await http().get(`${pathA}/${clubId}`).set('Authorization', as('kid1')).expect(404);
    await http().post(`${pathA}/${clubId}/requests/${asked.body.id}/approve`).set('Authorization', as('kid1')).expect(404);
    await http().post(`${pathA}/${clubId}/requests/${asked.body.id}/approve`).set('Authorization', as('kid0')).expect(201);

    const kid2 = await http().post(pathA + '/join').set('Authorization', as('kid2')).send({ code, nickname: 'moon', animal: 'owl' }).expect(201);
    // Members other than the creator decide nothing and see neither the code nor the requests.
    const memberView = (await http().get(`${pathA}/${clubId}`).set('Authorization', as('kid1')).expect(200)).body as View;
    expect(memberView.code).toBeNull();
    expect(memberView.requests).toEqual([]);
    expect(memberView.members.map((m) => [m.nickname, m.creator])).toEqual([['captain', true], ['star', false]]);
    await http().post(`${pathA}/${clubId}/requests/${kid2.body.id}/approve`).set('Authorization', as('kid1')).expect(403);
    await http().post(`${pathA}/${clubId}/code`).set('Authorization', as('kid1')).expect(403);
    const creatorView = (await http().get(`${pathA}/${clubId}`).set('Authorization', as('kid0')).expect(200)).body as View;
    expect(creatorView.requests).toEqual([{ id: kid2.body.id, nickname: 'moon', animal: 'owl' }]);
    await http().post(`${pathA}/${clubId}/requests/${kid2.body.id}/decline`).set('Authorization', as('kid0')).expect(201);
    await http().get(`${pathA}/${clubId}`).set('Authorization', as('kid2')).expect(404);

    // Nothing about the accounts leaves the Core: no account ids, real names or e-mail addresses.
    const text = JSON.stringify(creatorView) + JSON.stringify(memberView);
    for (const name of names) expect(text).not.toContain(ids[name]);
    expect(text).not.toMatch(/Real Name|example\.test|email|avatar/i);

    // A new code stops the old one.
    const renewed = (await http().post(`${pathA}/${clubId}/code`).set('Authorization', as('kid0')).expect(201)).body as View;
    expect(renewed.code).not.toBe(created.body.code);
    await http().post(pathA + '/join').set('Authorization', as('kid3')).send({ code: created.body.code, ...fox('Sun') }).expect(404);

    // No free text: only ids of fixed choices pass, never sentences, addresses, numbers or names with capitals.
    for (const bad of [{ nickname: '', animal: 'fox' }, { nickname: 'a'.repeat(33), animal: 'fox' }, { nickname: 'anna.schmidt@mail.de', animal: 'fox' },
      { nickname: 'https://x', animal: 'fox' }, { nickname: 'Anna Schmidt', animal: 'fox' }, { nickname: 'anna-is-nine-years', animal: 'fox' },
      { nickname: 'call-0176', animal: 'fox' }, { nickname: 'ok', animal: 'Fox!' }, { nickname: 'ok', animal: 'meet me at the park' }]) {
      await http().post(pathA + '/join').set('Authorization', as('kid3')).send({ code: renewed.code, ...bad }).expect(400);
    }
  });

  it('keeps each plugin’s clubs apart', async () => {
    const a = (await http().post(pathA).set('Authorization', as('kid4')).send({ name: 'plugin-club', ...fox('Ada') }).expect(201)).body as View;
    await http().get(`${pathB}/${a.id}`).set('Authorization', as('kid4')).expect(404);
    await http().post(pathB + '/join').set('Authorization', as('kid5')).send({ code: a.code, ...fox('Bo') }).expect(404);
    await http().post(`${pathB}/${a.id}/records`).set('Authorization', as('kid4')).send({ kind: 'gift', key: 'cross-plugin-1', data: 1 }).expect(404);
    expect((await http().get(pathB).set('Authorization', as('kid4')).expect(200)).body).toEqual({ clubs: [], pending: [] });
    await http().post(`${pathA}/${a.id}/leave`).set('Authorization', as('kid4')).expect(201);
    expect(await prisma.pluginClub.count({ where: { id: a.id } })).toBe(0);
  });

  it('never lets more than 8 children in, even when the creator approves all at once', async () => {
    const created = (await http().post(pathA).set('Authorization', as('kid9')).send({ name: 'full-club', ...fox('Nine') }).expect(201)).body as View;
    const requests: string[] = [];
    for (const kid of ['kid0', 'kid1', 'kid2', 'kid3', 'kid4', 'kid5', 'kid6', 'kid7', 'kid8']) {
      requests.push((await http().post(pathA + '/join').set('Authorization', as(kid)).send({ code: created.code, ...fox('Kay ' + kid) }).expect(201)).body.id);
    }
    const results = await Promise.all(requests.map((r) => http().post(`${pathA}/${created.id}/requests/${r}/approve`).set('Authorization', as('kid9'))));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(7);
    expect(statuses.filter((s) => s === 409)).toHaveLength(2);
    expect(await prisma.pluginClubMember.count({ where: { clubId: created.id } })).toBe(8);
    await http().post(`${pathA}/${created.id}/leave`).set('Authorization', as('kid9')).expect(201);
    // The longest-standing member is now the creator and alone sees the code.
    const next = (await prisma.pluginClubMember.findMany({ where: { clubId: created.id }, orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }] }))[0];
    const name = Object.keys(ids).find((k) => ids[k] === next.userId)!;
    const view = (await http().get(`${pathA}/${created.id}`).set('Authorization', as(name)).expect(200)).body as View;
    expect(view.code).toMatch(/^[A-Z2-9]{8}$/);
    expect(view.members[0]).toMatchObject({ id: view.me, creator: true });
    for (const member of await prisma.pluginClubMember.findMany({ where: { clubId: created.id } })) {
      const kid = Object.keys(ids).find((k) => ids[k] === member.userId)!;
      await http().post(`${pathA}/${created.id}/leave`).set('Authorization', as(kid)).expect(201);
    }
    expect(await prisma.pluginClub.count({ where: { id: created.id } })).toBe(0);
  });

  it('never lets two children in who look the same, even when the creator approves both at once', async () => {
    const created = (await http().post(pathA).set('Authorization', as('kid9')).send({ name: 'twin-club', ...fox('Nine') }).expect(201)).body as View;
    const ask = async (kid: string, who: { nickname: string; animal: string }) =>
      (await http().post(pathA + '/join').set('Authorization', as(kid)).send({ code: created.code, ...who }).expect(201)).body.id as string;
    const twins = [await ask('kid0', { nickname: 'comet', animal: 'owl' }), await ask('kid1', { nickname: 'comet', animal: 'owl' })];
    const other = await ask('kid2', { nickname: 'comet', animal: 'cat' });
    const results = await Promise.all([...twins, other].map((r) => http().post(`${pathA}/${created.id}/requests/${r}/approve`).set('Authorization', as('kid9'))));
    const twinStatuses = results.slice(0, 2).map((r) => r.status).sort();
    expect(twinStatuses).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.message).toBe('Club name taken');
    expect(results[2].status).toBe(201);
    const members = await prisma.pluginClubMember.findMany({ where: { clubId: created.id } });
    expect(members.filter((m) => m.nickname === 'comet' && m.animal === 'owl')).toHaveLength(1);
    expect(members).toHaveLength(3);
    // The refused request stays open for the creator to decline; the creator's own pair is taken, too.
    const view = (await http().get(`${pathA}/${created.id}`).set('Authorization', as('kid9')).expect(200)).body as View;
    expect(view.requests).toHaveLength(1);
    await http().post(`${pathA}/${created.id}/requests/${view.requests[0].id}/decline`).set('Authorization', as('kid9')).expect(201);
    const copycat = await ask('kid3', fox('Nine'));
    await http().post(`${pathA}/${created.id}/requests/${copycat}/approve`).set('Authorization', as('kid9')).expect(409);
    // The database itself refuses a second member with the same pair, whatever the path.
    await expect(prisma.pluginClubMember.create({ data: { clubId: created.id, userId: ids.kid4, nickname: 'comet', animal: 'owl' } })).rejects.toMatchObject({ code: 'P2002' });
    for (const member of await prisma.pluginClubMember.findMany({ where: { clubId: created.id } })) {
      const kid = Object.keys(ids).find((k) => ids[k] === member.userId)!;
      await http().post(`${pathA}/${created.id}/leave`).set('Authorization', as(kid)).expect(201);
    }
  });

  it('limits each child to 3 clubs and 3 open requests per plugin', async () => {
    const made: View[] = [];
    for (const n of ['one', 'two', 'three']) made.push((await http().post(pathA).set('Authorization', as('kid5')).send({ name: 'club-' + n, ...fox('Five') }).expect(201)).body);
    await http().post(pathA).set('Authorization', as('kid5')).send({ name: 'club-four', ...fox('Five') }).expect(409);
    for (const c of made) await http().post(pathA + '/join').set('Authorization', as('kid6')).send({ code: c.code, ...fox('Six') }).expect(201);
    const fourth = (await http().post(pathA).set('Authorization', as('kid7')).send({ name: 'other', ...fox('Seven') }).expect(201)).body as View;
    await http().post(pathA + '/join').set('Authorization', as('kid6')).send({ code: fourth.code, ...fox('Six') }).expect(409);
    const pending = (await http().get(pathA).set('Authorization', as('kid6')).expect(200)).body.pending as Array<{ id: string }>;
    await http().delete(`${pathA}/requests/${pending[0].id}`).set('Authorization', as('outsider')).expect(404);
    await http().delete(`${pathA}/requests/${pending[0].id}`).set('Authorization', as('kid6')).expect(200);
    await http().post(pathA + '/join').set('Authorization', as('kid6')).send({ code: fourth.code, ...fox('Six') }).expect(201);
    for (const c of [...made, fourth]) {
      const owner = c === fourth ? 'kid7' : 'kid5';
      await http().post(`${pathA}/${c.id}/leave`).set('Authorization', as(owner)).expect(201);
    }
    expect((await http().get(pathA).set('Authorization', as('kid6')).expect(200)).body).toEqual({ clubs: [], pending: [] });
  });

  it('counts every contribution exactly once and lets the first decision win, under concurrency', async () => {
    const team = await club('kid0', ['kid1', 'kid2', 'kid3', 'kid4', 'kid5', 'kid6', 'kid7'], 'contributors');
    const kids = ['kid0', 'kid1', 'kid2', 'kid3', 'kid4', 'kid5', 'kid6', 'kid7'];
    // Every child sends 5 gifts of 3 stones, each delivered twice (a retry), all at the same time.
    const sends = kids.flatMap((kid) => [0, 1, 2, 3, 4].flatMap((n) => [0, 1].map(() =>
      http().post(`${pathA}/${team.id}/records`).set('Authorization', as(kid)).send({ kind: 'gift', key: `gift-${kid}-${n}`, data: { stones: 3 } }))));
    const sent = await Promise.all(sends);
    expect(sent.every((r) => r.status === 201)).toBe(true);
    expect(sent.filter((r) => r.body.created)).toHaveLength(40);
    const gifts = (await http().get(`${pathA}/${team.id}/records?kind=gift`).set('Authorization', as('kid3')).expect(200)).body as Array<{ data: { stones: number }; by: string }>;
    expect(gifts).toHaveLength(40);
    expect(gifts.reduce((sum, g) => sum + g.data.stones, 0)).toBe(120);
    expect(new Set(gifts.map((g) => g.by)).size).toBe(8);

    // A vote's result: everyone closes it at once with a different random tie-break; one result stands.
    const closes = await Promise.all(kids.map((kid, i) => http().post(`${pathA}/${team.id}/records`)
      .set('Authorization', as(kid)).send({ kind: 'decision', key: 'vote-1', data: { colour: i % 2 ? 'red' : 'blue' } })));
    expect(closes.filter((r) => r.body.created)).toHaveLength(1);
    expect(new Set(closes.map((r) => JSON.stringify(r.body.record.data))).size).toBe(1);
    // The same author reusing a key for something else is refused.
    const winner = closes.find((r) => r.body.created)!;
    const author = kids[closes.indexOf(winner)];
    const other = winner.body.record.data.colour === 'red' ? 'blue' : 'red';
    await http().post(`${pathA}/${team.id}/records`).set('Authorization', as(author)).send({ kind: 'decision', key: 'vote-1', data: { colour: other } }).expect(409);
    // Records are small plain JSON.
    // Records hold numbers, booleans and choice ids only: they cannot carry text, contact details or a chat.
    for (const data of ['x'.repeat(3000), 'Hallo, ich bin Anna', 'anna@mail.de', { note: 'meet me at the park at five' },
      { phone: 1761234567 }, { colour: 'red', text: ['hi there'] }, { 'Free Text': 1 }, null, { a: { b: { c: { d: 1 } } } }, Array(33).fill(1)]) {
      await http().post(`${pathA}/${team.id}/records`).set('Authorization', as('kid1')).send({ kind: 'gift', key: 'bad-data-1', data }).expect(400);
    }
    await http().post(`${pathA}/${team.id}/records`).set('Authorization', as('kid1')).send({ kind: 'Gift!', key: 'bad-1', data: 1 }).expect(400);

    // A removed child no longer sees the club; their gifts stay, without an author.
    const removed = team.members.find((m) => m.nickname === 'star-hazel')!;
    await http().delete(`${pathA}/${team.id}/members/${removed.id}`).set('Authorization', as('kid1')).expect(403);
    await http().delete(`${pathA}/${team.id}/members/${team.me}`).set('Authorization', as('kid0')).expect(409);
    await http().delete(`${pathA}/${team.id}/members/${removed.id}`).set('Authorization', as('kid0')).expect(200);
    await http().get(`${pathA}/${team.id}/records`).set('Authorization', as('kid7')).expect(404);
    const after = (await http().get(`${pathA}/${team.id}/records?kind=gift`).set('Authorization', as('kid0')).expect(200)).body as Array<{ by: string | null; data: { stones: number } }>;
    expect(after.reduce((sum, g) => sum + g.data.stones, 0)).toBe(120);
    expect(after.filter((g) => g.by === null)).toHaveLength(5);

    // Deleting an account removes the child from the club and hands the club on.
    await new GdprService(prisma as unknown as PrismaService).deleteAccount(ids.kid0);
    expect(await prisma.pluginClubMember.count({ where: { userId: ids.kid0 } })).toBe(0);
    const handed = (await http().get(`${pathA}/${team.id}`).set('Authorization', as('kid1')).expect(200)).body as View;
    expect(handed.members[0]).toMatchObject({ nickname: 'star-birch', creator: true });
    expect(handed.code).not.toBeNull();
  });

  it('orders joins against a new code, and records against removal and account deletion', async () => {
    const team = await club('kid1', ['kid2', 'kid3', 'kid4', 'kid5'], 'ordering');
    const memberOf = (kid: string) => team.members.find((m) => m.nickname === choice('Star ' + kid))!.id;
    const lockAndRemove = (kid: string) => async (db: Prisma.TransactionClient) => {
      // What remove() does: club lock, then the member goes.
      await db.$queryRaw`SELECT "id" FROM "PluginClub" WHERE "id" = ${team.id} FOR UPDATE`;
      await db.pluginClubMember.delete({ where: { id: memberOf(kid) } });
    };

    // A join with the old code that races a new code is refused once the new code is in.
    const joined = await whileHolding(async (db) => {
      await db.$queryRaw`SELECT "id" FROM "PluginClub" WHERE "id" = ${team.id} FOR UPDATE`;
      await db.pluginClub.update({ where: { id: team.id }, data: { code: 'ZZZZ2222' } });
    }, () => http().post(pathA + '/join').set('Authorization', as('kid6')).send({ code: team.code, ...fox('Late') }).then((r) => r));
    expect(joined.status).toBe(404);
    expect(await prisma.pluginClubRequest.count({ where: { clubId: team.id } })).toBe(0);
    await http().post(pathA + '/join').set('Authorization', as('kid6')).send({ code: 'zzzz-2222', ...fox('Late') }).expect(201);

    // A write by a child being removed: the removal comes first, so the write is 404, not a server error.
    const written = await whileHolding(lockAndRemove('kid2'), () => http().post(`${pathA}/${team.id}/records`)
      .set('Authorization', as('kid2')).send({ kind: 'gift', key: 'late-gift-1', data: { stones: 1 } }).then((r) => r));
    expect(written.status).toBe(404);
    expect(await prisma.pluginClubRecord.count({ where: { clubId: team.id, key: 'late-gift-1' } })).toBe(0);

    // A read by a child being removed sees the removal: no stale records.
    const read = await whileHolding(lockAndRemove('kid3'), () => http().get(`${pathA}/${team.id}/records`)
      .set('Authorization', as('kid3')).then((r) => r));
    expect(read.status).toBe(404);

    // Account deletion removes the membership row directly; a racing write waits and is refused.
    const deleted = await whileHolding(
      (db) => db.pluginClubMember.deleteMany({ where: { userId: ids.kid4 } }),
      () => http().post(`${pathA}/${team.id}/records`).set('Authorization', as('kid4'))
        .send({ kind: 'gift', key: 'late-gift-2', data: { stones: 1 } }).then((r) => r));
    expect(deleted.status).toBe(404);
    expect(await prisma.pluginClubRecord.count({ where: { clubId: team.id, key: 'late-gift-2' } })).toBe(0);

    // The other way round: a record operation that holds its locks first finishes, and the removal waits for it.
    const removal = await whileHolding(async (db) => {
      await db.$queryRaw`SELECT "id" FROM "PluginClub" WHERE "id" = ${team.id} FOR KEY SHARE`;
      await db.$queryRaw`SELECT "id" FROM "PluginClubMember" WHERE "id" = ${memberOf('kid5')} FOR SHARE`;
      await db.pluginClubRecord.create({ data: { clubId: team.id, authorId: memberOf('kid5'), kind: 'gift', key: 'early-gift', data: { stones: 2 } } });
    }, () => http().delete(`${pathA}/${team.id}/members/${memberOf('kid5')}`).set('Authorization', as('kid1')).then((r) => r));
    expect(removal.status).toBe(200);
    const early = await prisma.pluginClubRecord.findUnique({ where: { clubId_key: { clubId: team.id, key: 'early-gift' } } });
    expect(early).toMatchObject({ authorId: null, data: { stones: 2 } });
    const left = (await http().get(`${pathA}/${team.id}`).set('Authorization', as('kid1')).expect(200)).body as View;
    expect(left.members.map((m) => m.nickname)).toEqual([choice('Captain kid1')]);
    expect(left.requests).toHaveLength(1);
    await http().post(`${pathA}/${team.id}/leave`).set('Authorization', as('kid1')).expect(201);
  });

  it('deletes the last member’s account without deadlocking a record that member is writing', async () => {
    const solo = (await http().post(pathA).set('Authorization', as('kid8')).send({ name: 'solo-club', ...fox('Solo') }).expect(201)).body as View;
    let continueRecord!: () => void;
    const gate = new Promise<void>((resolve) => { continueRecord = resolve; });
    let clubShared!: () => void;
    const shared = new Promise<void>((resolve) => { clubShared = resolve; });
    // The record path, paused between its two locks: club (key share), then the membership (share).
    const recording = prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT "id" FROM "PluginClub" WHERE "id" = ${solo.id} FOR KEY SHARE`;
      clubShared();
      await gate;
      return db.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "PluginClubMember" WHERE "id" = ${solo.me} FOR SHARE`;
    }, { timeout: 30_000 });
    await shared;
    const deletion = new GdprService(prisma as unknown as PrismaService).deleteAccount(ids.kid8);
    // Deletion must wait for the club before it touches the membership; then the record goes on.
    try { await untilBlocked(); } finally { continueRecord(); }
    await expect(recording).resolves.toHaveLength(1);
    await expect(deletion).resolves.toEqual({ message: 'Account deleted successfully' });
    expect(await prisma.pluginClub.count({ where: { id: solo.id } })).toBe(0);
  });

  it('deletes two children’s accounts at once when each has asked to join the other’s club', async () => {
    const gdpr = new GdprService(prisma as unknown as PrismaService);
    // Several rounds: without a common lock order, the two deletions meet in opposite order.
    for (let round = 0; round < 8; round++) {
      const pair: string[] = [];
      for (const n of ['one', 'two']) {
        const user = await prisma.user.create({ data: { name: 'Pair ' + n, email: randomUUID() + '@example.test', isActive: true } });
        ids['pair-' + round + '-' + n] = user.id;
        pair.push('pair-' + round + '-' + n);
      }
      const [a, b] = await Promise.all(pair.map(async (kid) =>
        (await http().post(pathA).set('Authorization', as(kid)).send({ name: 'pair-club', ...fox('Pair') }).expect(201)).body as View));
      await http().post(pathA + '/join').set('Authorization', as(pair[0])).send({ code: b.code, ...fox('Pair') }).expect(201);
      await http().post(pathA + '/join').set('Authorization', as(pair[1])).send({ code: a.code, ...fox('Pair') }).expect(201);
      const results = await Promise.allSettled(pair.map((kid) => gdpr.deleteAccount(ids[kid])));
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
      expect(await prisma.pluginClub.count({ where: { id: { in: [a.id, b.id] } } })).toBe(0);
    }
  });

  it('is off with the clubs capability', async () => {
    capabilities.delete('clubs');
    try {
      await http().get(pathA).set('Authorization', as('kid1')).expect(404);
      await http().post(pathA).set('Authorization', as('kid1')).send({ name: 'off', ...fox('Off') }).expect(404);
    } finally {
      capabilities.add('clubs');
    }
  });
});
