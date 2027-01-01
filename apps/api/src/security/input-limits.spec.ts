import { describe, expect, it, vi } from 'vitest';
import { ReportsService } from '../admin/reports.service';
import { BillingService } from '../billing/billing.service';
import { MessagesService } from '../messages/messages.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PostsService } from '../posts/posts.service';
import { SearchService } from '../search/search.service';

const table = () => ({ findMany: vi.fn(async (_args?: any): Promise<any[]> => []), count: vi.fn(async () => 0) });

describe('CSV exports', () => {
  it('turn text that a spreadsheet would run into plain text', async () => {
    const user = (name: string) => ({ id: 'u', name, email: 'a@example.test', role: 'MEMBER', membershipTier: 'FREE', isActive: true, createdAt: new Date(0), _count: { posts: 0, comments: 0, courseProgress: 0 } });
    const names = ['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', ' =1', '=HYPERLINK("x","y")', 'Ada - Lovelace'];
    const prisma: any = { user: { findMany: async () => names.map(user) } };
    const csv = await new ReportsService(prisma).exportMembersCsv();
    expect(csv.split('\n').slice(1).map((row) => row.slice(2, row.indexOf(',a@example.test')))).toEqual([
      "'=1+1", "'+1", "'-1", "'@SUM(A1)", "'\t=1", "' =1", `"'=HYPERLINK(""x"",""y"")"`, 'Ada - Lovelace',
    ]);
  });
});

describe('page sizes have an upper limit', () => {
  it('for messages, notifications and search', async () => {
    const message = table();
    await new MessagesService({ message, conversationParticipant: { findUnique: async () => ({}), updateMany: async () => ({}) }, notification: { updateMany: async () => ({}) } } as any, {} as any)
      .getMessages('c', 'u', 0, 1e9);
    expect(message.findMany.mock.calls[0][0]).toMatchObject({ take: 100, skip: 0 });
    const notification = table();
    await new NotificationsService({ notification, event: table() } as any).findAll('u', 1, 1e9);
    expect(notification.findMany.mock.calls.at(-1)![0]).toMatchObject({ take: 100 });
    const found = { post: table(), user: table(), course: table(), event: table(), recording: table() };
    await new SearchService(found as any).search('ada', 1e9);
    expect(found.user.findMany.mock.calls[0][0]).toMatchObject({ take: 50 });
  });
});

describe('polls', () => {
  it('take no votes while their post is hidden or scheduled', async () => {
    for (const post of [{ isHidden: true, publishAt: null }, { isHidden: false, publishAt: new Date() }]) {
      const pollVote = { upsert: vi.fn() };
      const prisma: any = { poll: { findUnique: async () => ({ id: 'p', endsAt: null, options: [{ id: 'o' }], post }) }, pollVote };
      await expect(new PostsService(prisma, {} as any).votePoll('post', 'o', 'u')).rejects.toThrow('Poll not found');
      expect(pollVote.upsert).not.toHaveBeenCalled();
    }
  });
});

describe('payment return addresses', () => {
  it('have to belong to the instance', async () => {
    const service = new BillingService({ user: { findUniqueOrThrow: async () => ({ stripeCustomerId: null }) } } as any);
    (service as any).stripe = {};
    await expect(service.createPortalSession('u', 'https://elsewhere.example/x')).rejects.toThrow('does not belong');
    await expect(service.createCheckoutSession('u', 'http://localhost:3000/ok', 'https://elsewhere.example/x')).rejects.toThrow('does not belong');
    await expect(service.createPortalSession('u', 'http://localhost:3000/settings')).rejects.toThrow('No billing account');
  });
});
