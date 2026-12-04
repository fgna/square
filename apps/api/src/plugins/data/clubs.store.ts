import { randomInt } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PluginClubIdentity, PluginClubRecordView, PluginClubView } from '@community/plugin-sdk/api';
import { PrismaService } from '../../prisma/prisma.service';

export const MAX_CLUB_MEMBERS = 8;
export const MAX_CLUBS_PER_MEMBER = 3;
export const MAX_OPEN_REQUESTS = 3;
const MAX_RECORD_BYTES = 2048;
/** No 0/O, 1/I/L: codes are read aloud and typed by children. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

/**
 * No free text: club names, nicknames and animals are ids of the plugin's own fixed
 * choices (lower-case words joined by hyphens, no digits), which the plugin shows in
 * the child's language. They cannot hold a sentence, an e-mail address or a number.
 */
const CHOICE = /^[a-z]+(?:-[a-z]+){0,2}$/;
const CHOICE_MAX = 32;
/** Record data is numbers, booleans and choice-like ids: enough for gifts and votes, not for messages. */
const RECORD_KEY = /^[a-z][a-zA-Z]{0,23}$/;
const RECORD_NUMBER_MAX = 1_000_000;
const RECORD_DEPTH = 3;
const RECORD_ITEMS = 32;
const KIND = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const KEY = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;

type Tx = Prisma.TransactionClient;
type Member = { id: string; userId: string; nickname: string; animal: string; joinedAt: Date };

function choice(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.length > CHOICE_MAX || !CHOICE.test(value)) throw new BadRequestException(`Invalid ${what}`);
  return value;
}

function cleanIdentity(identity: PluginClubIdentity | undefined): PluginClubIdentity {
  return { nickname: choice(identity?.nickname, 'nickname'), animal: choice(identity?.animal, 'animal') };
}

/** True for record data made only of small numbers, booleans and choice ids, in small objects and lists. */
function plainRecordData(value: unknown, depth = 0): boolean {
  if (typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value) && Math.abs(value) <= RECORD_NUMBER_MAX;
  if (typeof value === 'string') return value.length <= CHOICE_MAX && CHOICE.test(value);
  if (depth >= RECORD_DEPTH || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.length <= RECORD_ITEMS && value.every((item) => plainRecordData(item, depth + 1));
  const entries = Object.entries(value);
  return entries.length <= RECORD_ITEMS
    && entries.every(([key, item]) => RECORD_KEY.test(key) && plainRecordData(item, depth + 1));
}

function newCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

/** Codes may be typed with spaces, hyphens or in lower case. */
function normalizeCode(value: unknown): string {
  return typeof value === 'string' ? value.toUpperCase().replace(/[\s-]/g, '') : '';
}

const isUniqueViolation = (error: unknown) =>
  !!error && typeof error === 'object' && 'code' in error && (error as { code: unknown }).code === 'P2002';

/** The creator is the longest-standing member, so a club never keeps a stale creator. */
const byJoining = [{ joinedAt: 'asc' as const }, { id: 'asc' as const }];

function sameJson(a: unknown, b: unknown): boolean {
  const canonical = (value: unknown): unknown => Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical((value as Record<string, unknown>)[k])]))
      : value;
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

/**
 * Child-safe clubs of one plugin (the caller binds `pluginId`). Every method takes
 * the signed-in member and checks membership itself; a club of another plugin, or
 * one the member does not belong to, is reported as not found.
 */
@Injectable()
export class ClubStore {
  constructor(private readonly prisma: PrismaService) {}

  async mine(pluginId: string, userId: string) {
    this.check(pluginId, userId);
    const [memberships, requests] = await Promise.all([
      this.prisma.pluginClubMember.findMany({
        where: { userId, club: { pluginId } }, orderBy: byJoining, select: { clubId: true },
      }),
      this.prisma.pluginClubRequest.findMany({
        where: { userId, club: { pluginId } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, nickname: true, animal: true, club: { select: { name: true } } },
      }),
    ]);
    const clubs = await Promise.all(memberships.map((m) => this.view(this.prisma, m.clubId, userId)));
    return {
      clubs,
      pending: requests.map((r) => ({ id: r.id, nickname: r.nickname, animal: r.animal, clubName: r.club.name })),
    };
  }

  async get(pluginId: string, userId: string, clubId: string): Promise<PluginClubView> {
    this.check(pluginId, userId);
    await this.membership(this.prisma, pluginId, clubId, userId);
    return this.view(this.prisma, clubId, userId);
  }

  async create(pluginId: string, userId: string, details: { name: string } & PluginClubIdentity): Promise<PluginClubView> {
    this.check(pluginId, userId);
    const name = choice(details?.name, 'club name');
    const identity = cleanIdentity(details);
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          await this.lockMember(tx, userId);
          await this.belowClubLimit(tx, pluginId, userId);
          const club = await tx.pluginClub.create({ data: { pluginId, name, code: newCode() } });
          await tx.pluginClubMember.create({ data: { clubId: club.id, userId, ...identity } });
          return this.view(tx, club.id, userId);
        });
      } catch (error) {
        // A code collision is retried with a fresh code.
        if (!isUniqueViolation(error) || attempt >= 4) throw error;
      }
    }
  }

  async requestJoin(pluginId: string, userId: string, code: string, identity: PluginClubIdentity) {
    this.check(pluginId, userId);
    const clean = cleanIdentity(identity);
    const normalized = normalizeCode(code);
    if (normalized.length !== CODE_LENGTH) throw new NotFoundException('Club not found');
    const found = await this.prisma.pluginClub.findFirst({ where: { code: normalized, pluginId }, select: { id: true } });
    if (!found) throw new NotFoundException('Club not found');
    return this.prisma.$transaction(async (tx) => {
      // Lock order: club, then member (as in approve). The code is checked again under the
      // club lock, so a join racing a new code either lands before it or is refused.
      const [club] = await tx.$queryRaw<Array<{ id: string; name: string }>>`
        SELECT "id", "name" FROM "PluginClub" WHERE "id" = ${found.id} AND "pluginId" = ${pluginId} AND "code" = ${normalized} FOR UPDATE`;
      if (!club) throw new NotFoundException('Club not found');
      await this.lockMember(tx, userId);
      const already = await tx.pluginClubMember.findUnique({ where: { clubId_userId: { clubId: club.id, userId } } });
      if (already) throw new ConflictException('Already a member');
      const existing = await tx.pluginClubRequest.findUnique({ where: { clubId_userId: { clubId: club.id, userId } } });
      if (existing) return { id: existing.id, clubName: club.name };
      const open = await tx.pluginClubRequest.count({ where: { userId, club: { pluginId } } });
      if (open >= MAX_OPEN_REQUESTS) throw new ConflictException('Too many open requests');
      await this.belowClubLimit(tx, pluginId, userId);
      const request = await tx.pluginClubRequest.create({ data: { clubId: club.id, userId, ...clean } });
      return { id: request.id, clubName: club.name };
    });
  }

  async withdraw(pluginId: string, userId: string, requestId: string): Promise<void> {
    this.check(pluginId, userId);
    const { count } = await this.prisma.pluginClubRequest.deleteMany({
      where: { id: String(requestId), userId, club: { pluginId } },
    });
    if (!count) throw new NotFoundException('Request not found');
  }

  async approve(pluginId: string, userId: string, clubId: string, requestId: string): Promise<PluginClubView> {
    this.check(pluginId, userId);
    return this.prisma.$transaction(async (tx) => {
      await this.lockClub(tx, pluginId, clubId);
      await this.asCreator(tx, pluginId, clubId, userId);
      const request = await tx.pluginClubRequest.findFirst({ where: { id: String(requestId), clubId } });
      if (!request) throw new NotFoundException('Request not found');
      if (await tx.pluginClubMember.count({ where: { clubId } }) >= MAX_CLUB_MEMBERS) {
        throw new ConflictException('Club is full');
      }
      // Members are told apart only by nickname and animal: no two in a club may look the same. Checked under the
      // club lock, so simultaneous approvals of two identical requests let at most one in (a unique index backs it).
      if (await tx.pluginClubMember.count({ where: { clubId, nickname: request.nickname, animal: request.animal } })) {
        throw new ConflictException('Club name taken');
      }
      await this.lockMember(tx, request.userId);
      await this.belowClubLimit(tx, pluginId, request.userId);
      await tx.pluginClubRequest.delete({ where: { id: request.id } });
      await tx.pluginClubMember.create({
        data: { clubId, userId: request.userId, nickname: request.nickname, animal: request.animal },
      });
      return this.view(tx, clubId, userId);
    });
  }

  async decline(pluginId: string, userId: string, clubId: string, requestId: string): Promise<PluginClubView> {
    this.check(pluginId, userId);
    return this.prisma.$transaction(async (tx) => {
      await this.lockClub(tx, pluginId, clubId);
      await this.asCreator(tx, pluginId, clubId, userId);
      const { count } = await tx.pluginClubRequest.deleteMany({ where: { id: String(requestId), clubId } });
      if (!count) throw new NotFoundException('Request not found');
      return this.view(tx, clubId, userId);
    });
  }

  async remove(pluginId: string, userId: string, clubId: string, memberId: string): Promise<PluginClubView> {
    this.check(pluginId, userId);
    return this.prisma.$transaction(async (tx) => {
      await this.lockClub(tx, pluginId, clubId);
      const me = await this.asCreator(tx, pluginId, clubId, userId);
      if (memberId === me.id) throw new ConflictException('The creator leaves instead');
      const { count } = await tx.pluginClubMember.deleteMany({ where: { id: String(memberId), clubId } });
      if (!count) throw new NotFoundException('Member not found');
      return this.view(tx, clubId, userId);
    });
  }

  async leave(pluginId: string, userId: string, clubId: string): Promise<void> {
    this.check(pluginId, userId);
    await this.prisma.$transaction(async (tx) => {
      await this.lockClub(tx, pluginId, clubId);
      const me = await this.membership(tx, pluginId, clubId, userId);
      await tx.pluginClubMember.delete({ where: { id: me.id } });
      // The last member closes the club; its shared records go with it.
      if (await tx.pluginClubMember.count({ where: { clubId } }) === 0) {
        await tx.pluginClub.delete({ where: { id: clubId } });
      }
    });
  }

  async renewCode(pluginId: string, userId: string, clubId: string): Promise<PluginClubView> {
    this.check(pluginId, userId);
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          await this.lockClub(tx, pluginId, clubId);
          await this.asCreator(tx, pluginId, clubId, userId);
          await tx.pluginClub.update({ where: { id: clubId }, data: { code: newCode() } });
          return this.view(tx, clubId, userId);
        });
      } catch (error) {
        if (!isUniqueViolation(error) || attempt >= 4) throw error;
      }
    }
  }

  /**
   * Records are read and written under a share lock on the club and the author's membership.
   * Membership changes (remove, leave: club lock; account deletion: member row) wait for
   * running record operations, and operations after a change see it: a removed child gets 404.
   */
  async record(pluginId: string, userId: string, clubId: string, input: { kind: string; key: string; data: unknown }) {
    this.check(pluginId, userId);
    if (!input || typeof input.kind !== 'string' || !KIND.test(input.kind)
      || typeof input.key !== 'string' || !KEY.test(input.key)) {
      throw new BadRequestException('Invalid club record');
    }
    if (!plainRecordData(input.data) || Buffer.byteLength(JSON.stringify(input.data)) > MAX_RECORD_BYTES) {
      throw new BadRequestException('Invalid club record data');
    }
    const data = input.data as Prisma.InputJsonValue;
    return this.prisma.$transaction(async (tx) => {
      const me = await this.sharedMembership(tx, pluginId, clubId, userId);
      // ON CONFLICT DO NOTHING: the first record with a key wins without aborting the transaction.
      const { count } = await tx.pluginClubRecord.createMany({
        data: [{ clubId, authorId: me.id, kind: input.kind, key: input.key, data }], skipDuplicates: true,
      });
      const row = await tx.pluginClubRecord.findUnique({ where: { clubId_key: { clubId, key: input.key } } });
      if (!row) throw new ConflictException('Club record changed concurrently');
      if (!count && row.authorId === me.id && (row.kind !== input.kind || !sameJson(row.data, data))) {
        throw new ConflictException('Key already used for a different record');
      }
      return { record: this.recordView(row), created: count === 1 };
    });
  }

  async records(pluginId: string, userId: string, clubId: string, query: { kind?: string; limit?: number } = {}): Promise<PluginClubRecordView[]> {
    this.check(pluginId, userId);
    const { kind, limit = 500 } = query ?? {};
    if ((kind !== undefined && (typeof kind !== 'string' || !KIND.test(kind)))
      || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      throw new BadRequestException('Invalid club record query');
    }
    return this.prisma.$transaction(async (tx) => {
      await this.sharedMembership(tx, pluginId, clubId, userId);
      const rows = await tx.pluginClubRecord.findMany({
        where: { clubId, ...(kind ? { kind } : {}) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit,
      });
      return rows.map((row) => this.recordView(row));
    });
  }

  /** The member's row, share-locked after a key-share lock on the club (same order as membership changes). */
  private async sharedMembership(tx: Tx, pluginId: string, clubId: string, userId: string): Promise<{ id: string }> {
    if (typeof clubId !== 'string') throw new NotFoundException('Club not found');
    const club = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "PluginClub" WHERE "id" = ${clubId} AND "pluginId" = ${pluginId} FOR KEY SHARE`;
    if (!club.length) throw new NotFoundException('Club not found');
    const [member] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "PluginClubMember" WHERE "clubId" = ${clubId} AND "userId" = ${userId} FOR SHARE`;
    if (!member) throw new NotFoundException('Club not found');
    return member;
  }

  private check(pluginId: string, userId: string) {
    if (!pluginId || !userId) throw new BadRequestException('Invalid member');
  }

  private recordView(row: { id: string; kind: string; key: string; data: unknown; authorId: string | null; createdAt: Date }): PluginClubRecordView {
    return { id: row.id, kind: row.kind, key: row.key, data: row.data, by: row.authorId, createdAt: row.createdAt };
  }

  /** The member's own row in a club of this plugin, or 404 as if the club did not exist. */
  private async membership(db: Tx | PrismaService, pluginId: string, clubId: string, userId: string): Promise<Member> {
    const member = typeof clubId === 'string'
      ? await db.pluginClubMember.findFirst({ where: { clubId, userId, club: { pluginId } } })
      : null;
    if (!member) throw new NotFoundException('Club not found');
    return member;
  }

  private async asCreator(tx: Tx, pluginId: string, clubId: string, userId: string): Promise<Member> {
    const me = await this.membership(tx, pluginId, clubId, userId);
    const first = await tx.pluginClubMember.findFirst({ where: { clubId }, orderBy: byJoining, select: { id: true } });
    if (first?.id !== me.id) throw new ForbiddenException('Only the club creator may do this');
    return me;
  }

  /** Serialises membership changes of one club (limit of 8, creator hand-over). */
  private async lockClub(tx: Tx, pluginId: string, clubId: string) {
    const rows = typeof clubId === 'string'
      ? await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "PluginClub" WHERE "id" = ${clubId} AND "pluginId" = ${pluginId} FOR UPDATE`
      : [];
    if (!rows.length) throw new NotFoundException('Club not found');
  }

  /** Serialises one member's joins across clubs (limit of 3). */
  private async lockMember(tx: Tx, userId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'plugin-club-member:' + userId}))`;
  }

  private async belowClubLimit(tx: Tx, pluginId: string, userId: string) {
    if (await tx.pluginClubMember.count({ where: { userId, club: { pluginId } } }) >= MAX_CLUBS_PER_MEMBER) {
      throw new ConflictException('Too many clubs');
    }
  }

  private async view(db: Tx | PrismaService, clubId: string, userId: string): Promise<PluginClubView> {
    const club = await db.pluginClub.findUnique({
      where: { id: clubId },
      include: {
        members: { orderBy: byJoining },
        requests: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
    const me = club?.members.find((m) => m.userId === userId);
    if (!club || !me) throw new NotFoundException('Club not found');
    const creator = club.members[0]?.id === me.id;
    return {
      id: club.id,
      name: club.name,
      code: creator ? club.code : null,
      me: me.id,
      members: club.members.map((m, i) => ({ id: m.id, nickname: m.nickname, animal: m.animal, creator: i === 0 })),
      requests: creator ? club.requests.map((r) => ({ id: r.id, nickname: r.nickname, animal: r.animal })) : [],
    };
  }
}
