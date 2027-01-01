import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { SearchService } from '../search/search.service';
import { AdminService } from '../admin/admin.service';
import { ReportsService } from '../admin/reports.service';
import { MessagesService } from '../messages/messages.service';
import { JournalReminderService } from '../journal-reminder/journal-reminder.service';
import { DigestService } from '../email/digest.service';
import { GdprService } from '../gdpr/gdpr.service';

/**
 * #113 "not discoverable": the audit list of queries that list, search or
 * address members. Each must leave managed child profiles out. The Postgres
 * spec checks the same against real rows.
 */
const profile = { id: 'c1', accountType: 'MANAGED_PROFILE', email: null, role: 'MEMBER', isActive: true, guardianId: 'g1' };
const memberWhere = (mock: any) => mock.mock.calls[0][0].where;

describe('managed child profiles are never listed or found (#113)', () => {
  it('member directory', async () => {
    const prisma: any = { user: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0) } };
    await new UsersService(prisma).findAll();
    expect(memberWhere(prisma.user.findMany)).toMatchObject({ accountType: 'MEMBER' });
    expect(memberWhere(prisma.user.count)).toMatchObject({ accountType: 'MEMBER' });
  });

  it('search', async () => {
    const prisma: any = { post: { findMany: vi.fn(async () => []) }, user: { findMany: vi.fn(async () => []) }, course: { findMany: vi.fn(async () => []) }, event: { findMany: vi.fn(async () => []) }, recording: { findMany: vi.fn(async () => []) } };
    await new SearchService(prisma).search('ada');
    expect(memberWhere(prisma.user.findMany)).toMatchObject({ accountType: 'MEMBER' });
  });

  it('admin member list and member CSV export', async () => {
    const prisma: any = { user: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0) } };
    await new AdminService(prisma, {} as any).getAllUsers();
    expect(memberWhere(prisma.user.findMany)).toMatchObject({ accountType: 'MEMBER' });
    expect(memberWhere(prisma.user.count)).toMatchObject({ accountType: 'MEMBER' });
    const reports: any = { user: { findMany: vi.fn(async () => []) } };
    await new ReportsService(reports).exportMembersCsv();
    expect(memberWhere(reports.user.findMany)).toMatchObject({ accountType: 'MEMBER' });
  });

  it('admins cannot promote, deactivate or delete a profile', async () => {
    const prisma: any = { user: { findUnique: vi.fn(async () => profile), update: vi.fn(), count: vi.fn(async () => 2) }, auditLog: { create: vi.fn() } };
    const gdpr: any = { deleteAccount: vi.fn() };
    const admin = new AdminService(prisma, gdpr);
    await expect(admin.updateUserRole('c1', 'ADMIN', 'a1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(admin.toggleUserActive('c1', 'a1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(admin.deleteUser('c1', '', 'a1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(gdpr.deleteAccount).not.toHaveBeenCalled();
  });

  it('profile pages, follows, conversations', async () => {
    const prisma: any = {
      $transaction: async (work: any) => work(prisma),
      directMessageContact: { findUnique: vi.fn(async () => null) },
      user: { findFirst: vi.fn(async () => null), findUnique: vi.fn(async () => profile) },
      follow: { upsert: vi.fn(), findUnique: vi.fn() },
      conversation: { findFirst: vi.fn(async () => null), create: vi.fn() },
    };
    const users = new UsersService(prisma);
    await expect(users.findOneWithFollow('c1', 'm1')).rejects.toBeInstanceOf(NotFoundException);
    expect(memberWhere(prisma.user.findFirst)).toEqual({ id: 'c1', accountType: 'MEMBER' });
    await expect(users.follow('m1', 'c1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.follow.upsert).not.toHaveBeenCalled();
    await expect(new MessagesService(prisma, {} as any).getOrCreateConversation('m1', 'c1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.conversation.create).not.toHaveBeenCalled();
  });

  it('reminder and digest mail', async () => {
    const reminderDb: any = {
      platformSettings: { findUnique: vi.fn(async () => ({ journalReminders: true, journalReminderTime: '00:00' })) },
      user: { findMany: vi.fn(async () => []) },
    };
    await new JournalReminderService(reminderDb, {} as any).sendDue(new Date());
    expect(memberWhere(reminderDb.user.findMany)).toMatchObject({ accountType: 'MEMBER' });
    const digestDb: any = { user: { findMany: vi.fn(async () => []) } };
    await new DigestService(digestDb, {} as any).sendDigests('DAILY');
    expect(memberWhere(digestDb.user.findMany)).toMatchObject({ accountType: 'MEMBER' });
  });
});

describe('export and deletion include the guardian\'s profiles (#113)', () => {
  it('the guardian export carries one section per profile, built by the same export', async () => {
    const rows: Record<string, any> = {
      g1: { id: 'g1', name: 'Parent', passwordHash: 'secret' },
      c1: { id: 'c1', name: 'Ada', passwordHash: null },
    };
    const prisma: any = {
      user: {
        findUnique: vi.fn(async ({ where }: any) => rows[where.id]),
        findMany: vi.fn(async ({ where }: any) => (where.guardianId === 'g1' ? [{ id: 'c1' }] : [])),
      },
    };
    const result: any = await new GdprService(prisma).exportUserData('g1');
    expect(result.user).not.toHaveProperty('passwordHash');
    expect(result.profiles).toEqual([{ id: 'c1', name: 'Ada' }]);
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({ guardianId: 'g1', accountType: 'MANAGED_PROFILE' });
    // The child's journal is part of its section (it is most of what a child writes).
    const include = prisma.user.findUnique.mock.calls.find((c: any) => c[0].where.id === 'c1')[0].include;
    expect(include.journalEntries).toMatchObject({ select: { date: true, content: true, moods: true } });
  });
});
