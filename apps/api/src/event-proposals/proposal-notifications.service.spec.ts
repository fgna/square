import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import { ProposalNotificationsService, NOTIFY_AFTER_MS, NOTIFY_WITHIN_MS } from './proposal-notifications.service';
import { mailProposedDate, renderProposal } from '../email/proposal-render';

const now = new Date('2026-12-22T12:00:00Z');
const PROPOSAL = {
  id: 'p1', title: 'Live-Session Januar', description: 'Thema <b>offen</b>', createdById: 'admin1', createdBy: { name: 'Peter' },
  proposedDates: ['2027-01-05T18:00/2027-01-05T19:30', '2027-01-06T18:00'], votingEndsAt: new Date('2026-12-27T22:59:59.999Z'),
};

function setup() {
  const prisma = {
    eventProposal: {
      findMany: vi.fn().mockResolvedValue([{ id: 'p1' }]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUnique: vi.fn().mockResolvedValue(PROPOSAL),
    },
    user: { findMany: vi.fn().mockResolvedValue([
      { id: 'u1', email: 'u1@example.test', name: 'Anna Beispiel', announcementEmails: true },
      { id: 'u2', email: 'u2@example.test', name: 'Ben Muster', announcementEmails: false },
      { id: 'u3', email: 'u3@example.test', name: 'Cem Muster', announcementEmails: true },
    ]) },
    notification: { createMany: vi.fn() },
    platformSettings: { findFirst: vi.fn().mockResolvedValue({ platformName: 'GrowthLeaders' }) },
  };
  const email = { send: vi.fn().mockResolvedValue(true) };
  return { prisma, email, service: new ProposalNotificationsService(prisma as never, email as never) };
}

describe('ProposalNotificationsService', () => {
  it('looks only at open, unannounced proposals after the grace time', async () => {
    const { service, prisma } = setup();
    await service.notifyDue(now);
    expect(prisma.eventProposal.findMany.mock.calls[0][0].where).toEqual({
      status: 'OPEN', announcedAt: null, OR: [{ votingEndsAt: null }, { votingEndsAt: { gt: now } }],
      createdAt: { lte: new Date(now.getTime() - NOTIFY_AFTER_MS), gte: new Date(now.getTime() - NOTIFY_WITHIN_MS) },
    });
  });

  it('notifies everyone but the author, mails those who want announcements', async () => {
    const { service, prisma, email } = setup();
    expect(await service.notifyDue(now)).toBe(1);
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({ isActive: true, accountType: 'MEMBER', id: { not: 'admin1' } });
    expect(prisma.notification.createMany.mock.calls[0][0].data).toHaveLength(3);
    expect(prisma.notification.createMany.mock.calls[0][0].data[0]).toEqual({ userId: 'u1', actorId: 'admin1', type: 'EVENT_PROPOSAL', entityId: 'p1', entityType: 'proposal' });
    expect(email.send.mock.calls.map(([m]: any) => m.to)).toEqual(['u1@example.test', 'u3@example.test']);
  });

  it('sends nothing when another run claimed the proposal', async () => {
    const { service, prisma, email } = setup();
    prisma.eventProposal.updateMany.mockResolvedValue({ count: 0 });
    expect(await service.notifyDue(now)).toBe(0);
    expect(prisma.notification.createMany).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
  });

  it('goes on after one failed e-mail', async () => {
    const { service, email } = setup();
    email.send.mockRejectedValueOnce(new Error('smtp'));
    expect(await service.notifyDue(now)).toBe(1);
    expect(email.send).toHaveBeenCalledTimes(2);
  });
});

describe('proposal e-mail', () => {
  const mail = { platformName: 'GrowthLeaders', appUrl: 'https://app.test', userName: 'Anna Beispiel', authorName: 'Peter', ...PROPOSAL };

  it('shows the times as typed, the deadline and the link, and escapes HTML', () => {
    const { subject, html } = renderProposal(mail);
    expect(subject).toBe('GrowthLeaders: Neuer Terminvorschlag – Live-Session Januar');
    expect(html).toContain('18:00–19:30 Uhr');
    expect(html).toContain('Bitte stimme bis Sonntag, 27. Dezember 2026 ab.');
    expect(html).toContain('https://app.test/events#proposals');
    expect(html).toContain('Thema &lt;b&gt;offen&lt;/b&gt;');
  });

  it('leaves the deadline out when there is none', () => {
    expect(renderProposal({ ...mail, votingEndsAt: null }).html).not.toContain('Bitte stimme bis');
  });

  it('formats a day without a time', () => {
    expect(mailProposedDate('2027-01-05')).toMatch(/5\. Januar$/);
  });
});
