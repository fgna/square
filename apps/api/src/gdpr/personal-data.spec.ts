import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { GdprService } from './gdpr.service';

// #153: a new table about members must be a decision for the export and the deletion.
/** Not in the export, with the reason. */
const NOT_EXPORTED: Record<string, string> = {
  refreshTokens: 'credential', allCalendarSubscription: 'credential',
  auditLogs: 'record of admin actions', notifications: 'derived from other entries', triggeredNotifications: 'belongs to others',
  followers: 'belongs to others', conversationParticipants: 'covered by the own messages', sentInvites: 'addresses of others',
  sentLearningGroupInvites: 'about others', learningGroupInvites: 'open question from others', pluginClubRequests: 'open request without content',
  eventProposals: 'instance planning by admins', learningGroups: 'shared group, own part is in the messages',
  gameRewardEvents: 'covered by the transactions', gamePurchases: 'covered by the transactions', gameSpendEvents: 'covered by the transactions',
  guardian: 'exported with the parent', profiles: 'own section for each child',
};
/** Kept after deletion, without the member's name. */
const KEPT: Record<string, string> = {
  Post: 'shared', Comment: 'shared', Message: 'shared', LearningGroupMessage: 'shared', LearningGroup: 'shared', ConversationParticipant: 'shared',
  Testimonial: 'shared', TestimonialComment: 'shared', EventProposal: 'shared', PostReport: 'moderation record', Upload: 'files in shared posts',
  AuditLog: 'record of admin actions',
};
const user = Prisma.dmmf.datamodel.models.find((m) => m.name === 'User')!;
const relations = user.fields.filter((f) => f.kind === 'object');

describe('every kind of personal data is covered (#153)', () => {
  it('is exported or left out for a stated reason', async () => {
    const findUnique = vi.fn().mockResolvedValue({ id: 'u1', passwordHash: 'hash', calendarToken: 'token' });
    const result = await new GdprService({ user: { findUnique, findMany: vi.fn().mockResolvedValue([]) } } as any).exportUserData('u1');
    const exported = Object.keys(findUnique.mock.calls[0][0].include);
    expect(relations.map((f) => f.name).filter((name) => !exported.includes(name)).sort()).toEqual(Object.keys(NOT_EXPORTED).sort());
    // Credentials never leave with the file.
    expect(result.user).toEqual({ id: 'u1' });
  });

  it('is deleted or kept for a stated reason', async () => {
    const deleted = new Set<string>();
    const table = (name: string) => ({ deleteMany: () => deleted.add(name), updateMany: () => 0, update: () => 0, findUnique: async () => ({ id: 'u1', email: 'a@example.test', avatarUrl: null }) });
    const prisma = new Proxy({ $transaction: async () => [], $queryRaw: () => 0 } as Record<string, unknown>, {
      get: (own, name: string) => own[name] ?? table(name[0].toUpperCase() + name.slice(1)),
    });
    await new GdprService(prisma as any).deleteAccount('u1');
    const tables = [...new Set(relations.map((f) => f.type))].filter((name) => name !== 'User');
    expect(tables.filter((name) => !deleted.has(name)).sort()).toEqual(Object.keys(KEPT).sort());
  });
});
