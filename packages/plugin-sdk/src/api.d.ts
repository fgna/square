/**
 * API side of a plugin: api/index.ts default-exports an ApiPlugin.
 *
 * Its controllers are mounted under /api/p/<plugin id>. Every route requires a
 * signed-in member, like all Core routes; add `Roles('ADMIN')` for admin-only
 * routes. Plugins import NestJS decorators (@Controller, @Get …) from
 * @nestjs/common themselves.
 */

type AnyClass = new (...args: any[]) => any;

/** What CurrentUser() returns. */
export interface PluginMember {
  /**
   * The effective identity: in child context the child profile's own id. Store
   * everything under this id; browser storage too, so siblings never share it.
   */
  id: string;
  name: string;
  /** null for managed child profiles (#113), which have no email address. */
  email: string | null;
  role: string;
  avatarUrl: string | null;
  /** managed: true when a child profile is active (#113). The guardian is never exposed. */
  profile: { managed: boolean };
}

/** One journal entry: one per member and day. */
export interface JournalEntryRecord {
  id: string;
  userId: string;
  /** The day, at 00:00 UTC. */
  date: Date;
  /** Whatever the journal plugin stores; plain JSON. */
  content: unknown;
  moods: string[];
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Members' journal entries, kept in the Core's tables so that account deletion
 * and data export cover them. Days are "YYYY-MM-DD"; an invalid day is
 * rejected with 400. Only the active journal plugin should write here.
 */
export interface PluginJournalEntries {
  /** Newest first; `to` is exclusive. */
  list(userId: string, range?: { from: string; to: string }): Promise<JournalEntryRecord[]>;
  get(userId: string, date: string): Promise<JournalEntryRecord | null>;
  /** Creates or replaces the member's entry for that day. */
  save(userId: string, date: string, entry: { content: unknown; moods?: string[] }): Promise<JournalEntryRecord>;
  /** False when there was no entry. */
  remove(userId: string, date: string): Promise<boolean>;
  /** The days with an entry, newest first. */
  dates(userId: string): Promise<Date[]>;
}

/** The journal method of the content pack (journal/definition.json). */
export interface JournalMethod {
  version: string;
  categories: Array<{ id: string; label: string; color: string }>;
  prompts: Array<{ id: string; categoryId: string; text: string; sortOrder: number }>;
  rotation: { promptsPerDay: number; cycle: 'day-of-year' };
  fields: Array<{ key: string; label: string; kind: 'text' | 'text-list' | 'task-list' }>;
}

/** Translated texts of the journal method, by field key, category id and prompt id. */
export interface JournalMethodTexts {
  fields: Record<string, string>;
  categories: Record<string, string>;
  prompts: Record<string, string>;
}

/**
 * The instance's content pack. Its files are checked once and then pinned for
 * the lifetime of the process, so edits on disk need a restart.
 */
export interface PluginContentPack {
  /** "pack" when the instance runs with a content pack, otherwise "legacy". */
  source(): 'legacy' | 'pack';
  /** The pack's journal method, or null without a pack. */
  journalMethod(): Promise<JournalMethod | null>;
  /** The method's texts in one language, or null without a pack. */
  journalTexts(locale: 'de' | 'en'): Promise<JournalMethodTexts | null>;
}

export interface PluginTaskAttemptCreate {
  taskId: string;
  taskVersion: number;
  idempotencyKey: string;
  response: number | string[];
  correct: boolean;
  /** Must be derived from trusted server-side hint state. */
  hintsUsed: number;
}
export interface PluginTaskAttemptRecord extends PluginTaskAttemptCreate {
  id: string;
  userId: string;
  createdAt: Date;
}
/** Generic durable storage. Never accept memberId from HTTP request bodies. */
export interface PluginTaskAttempts {
  record(userId: string, input: PluginTaskAttemptCreate): Promise<PluginTaskAttemptRecord>;
  list(userId: string, taskId?: string): Promise<PluginTaskAttemptRecord[]>;
  /**
   * A whole task family (ids starting with `taskIdPrefix`, e.g. "quiz."), newest
   * first; `limit` 1–1000, default 500. For replaying adaptive progress that
   * must not be cut off by attempts in other families.
   */
  listByPrefix(userId: string, taskIdPrefix: string, limit?: number): Promise<PluginTaskAttemptRecord[]>;
  /**
   * Delete a member's superseded records, e.g. old versions of a saved game. Only
   * rows that match both the task family (`taskIdPrefix`, ending in ".") and one of
   * the 1–1000 idempotency keys go, all at once. Returns how many. Never use it for
   * answers: those are the member's learning record.
   */
  remove(userId: string, taskIdPrefix: string, idempotencyKeys: string[]): Promise<number>;
  /** Increment server-owned hint usage for an authenticated member and pending attempt. */
  revealHint(userId: string, taskId: string, taskVersion: number, idempotencyKey: string, hintCount: number): Promise<number>;
  /** Read server-owned hint usage; clients must never supply this as an answer field. */
  hintUsage(userId: string, taskId: string, taskVersion: number, idempotencyKey: string): Promise<number>;
}

/** Authenticated Core group operations. Acting identity always comes from CurrentUser, never request bodies. */
export interface PluginLearningGroups {
  list(userId: string): Promise<unknown>;
  pendingInvites(userId: string): Promise<unknown>;
  create(userId: string, details: { name: string; description?: string }): Promise<unknown>;
  invite(groupId: string, invitedUserId: string, actorId: string): Promise<unknown>;
  accept(inviteId: string, actorId: string): Promise<unknown>;
  decline(inviteId: string, actorId: string): Promise<unknown>;
}
/**
 * How members appear to each other in a club. There is no free text: both are ids of
 * the plugin's own fixed choices (lower-case words joined by up to two hyphens, no
 * digits, at most 32 characters, e.g. "brave-comet" and "fox"), which the plugin shows
 * in the child's language. The plugin must only offer and accept its own choices.
 */
export interface PluginClubIdentity {
  nickname: string;
  animal: string;
}
export interface PluginClubMemberView extends PluginClubIdentity {
  /** Club-scoped id; never the account id. */
  id: string;
  /** The longest-standing member decides who joins and may remove members. */
  creator: boolean;
}
export interface PluginClubView {
  id: string;
  name: string;
  /** The joining code, shown to the creator only (null for other members). */
  code: string | null;
  /** The caller's own member id in this club. */
  me: string;
  members: PluginClubMemberView[];
  /** Open join requests, shown to the creator only (empty for other members). */
  requests: Array<PluginClubIdentity & { id: string }>;
}
export interface PluginClubRecordView {
  id: string;
  kind: string;
  key: string;
  data: unknown;
  /** Member id of the author, or null once the author has left. */
  by: string | null;
  createdAt: Date;
}
/**
 * Child-safe clubs for this plugin. There is no search, no messages, no ranking
 * and no account data: a club is joined with its code, and its creator approves
 * every request. At most 8 members per club and 3 clubs plus 3 open requests
 * per member and plugin. Clubs of other plugins are invisible. A non-member gets
 * 404 for a club, as if it did not exist. Pass the signed-in member as `userId`;
 * never accept member or account ids from request bodies.
 */
export interface PluginClubs {
  /** The member's clubs and their own open requests. */
  mine(userId: string): Promise<{ clubs: PluginClubView[]; pending: Array<PluginClubIdentity & { id: string; clubName: string }> }>;
  get(userId: string, clubId: string): Promise<PluginClubView>;
  /** `name`: a choice id like the nickname. The creator is the first member. */
  create(userId: string, details: { name: string } & PluginClubIdentity): Promise<PluginClubView>;
  /** Asks to join; the creator decides. An unknown code is 404. */
  requestJoin(userId: string, code: string, identity: PluginClubIdentity): Promise<{ id: string; clubName: string }>;
  /** Takes back an own open request. */
  withdraw(userId: string, requestId: string): Promise<void>;
  /** Creator only. 409 once the club is full. */
  approve(userId: string, clubId: string, requestId: string): Promise<PluginClubView>;
  /** Creator only. */
  decline(userId: string, clubId: string, requestId: string): Promise<PluginClubView>;
  /** Creator only; the creator cannot remove themselves (use leave). */
  remove(userId: string, clubId: string, memberId: string): Promise<PluginClubView>;
  /** Anyone may leave. The next longest-standing member becomes creator; the last one closes the club. */
  leave(userId: string, clubId: string): Promise<void>;
  /** Creator only: a new code, the old one stops working. */
  renewCode(userId: string, clubId: string): Promise<PluginClubView>;
  /**
   * Members only: an immutable shared record (a contribution, a vote, a decision).
   * `kind` and `key` like task ids; `data` up to 2 KB of numbers (at most 1,000,000
   * in size), booleans and choice ids, in objects and lists of at most 32 entries and
   * 3 levels (object keys: a lower-case letter, then letters). The first record
   * with a key wins: a repeat or a concurrent second writer gets the existing
   * record and `created: false`. The same author reusing a key for other content is 409.
   */
  record(userId: string, clubId: string, input: { kind: string; key: string; data: unknown }): Promise<{ record: PluginClubRecordView; created: boolean }>;
  /** Members only: newest first; `limit` 1–1000, default 500. */
  records(userId: string, clubId: string, query?: { kind?: string; limit?: number }): Promise<PluginClubRecordView[]>;
}
export interface PluginApiContext {
  /** The plugin's id, e.g. for log messages. */
  pluginId: string;
  /** Restricts a route or controller to the given roles, e.g. Roles('ADMIN'). */
  Roles: (...roles: string[]) => ClassDecorator & MethodDecorator;
  /** Parameter decorator for the signed-in member (PluginMember), or one field: CurrentUser('id'). */
  CurrentUser: (field?: keyof PluginMember) => ParameterDecorator;
  /** Data the Core keeps for plugins. Usable in request handlers, not during register(). */
  data: { journal: PluginJournalEntries; tasks: PluginTaskAttempts; groups: PluginLearningGroups;
    /** Child-safe clubs, scoped to this plugin; behind the `clubs` capability (404 when off). */
    clubs: PluginClubs };
  contentPack: PluginContentPack;
}

export interface PluginApiModule {
  controllers?: AnyClass[];
  providers?: AnyClass[];
}

export interface ApiPlugin {
  /** Called once at start-up; returns what the Core registers for this plugin. */
  register(ctx: PluginApiContext): PluginApiModule;
}
