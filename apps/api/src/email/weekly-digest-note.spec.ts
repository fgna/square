import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DigestService } from './digest.service';
import { renderDigest } from './digest-render';

const NOTE = 'Diese Woche: Danke für die vielen Beiträge zur Werkstatt.\n\nAm Dienstag geht es weiter.';

describe('text for the next weekly digest', () => {
  let prisma: any;
  let email: any;
  let service: DigestService;
  const now = new Date('2026-12-18T14:05:00Z');

  beforeEach(() => {
    prisma = {
      user: { findMany: vi.fn().mockResolvedValue([{ id: 'u1', email: 'a@example.test', name: 'Alex', lastDigestAt: null }]), updateMany: vi.fn(), findUnique: vi.fn() },
      post: { count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]) },
      event: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
      course: { findMany: vi.fn().mockResolvedValue([]) },
      notification: { count: vi.fn().mockResolvedValue(0) },
      platformSettings: {
        findFirst: vi.fn().mockResolvedValue({ platformName: 'Community', weeklyDigestNote: NOTE }),
        findUnique: vi.fn().mockResolvedValue({ weeklyDigestNote: NOTE }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        upsert: vi.fn(),
      },
      digestTemplate: {
        findFirst: vi.fn().mockResolvedValue({ subject: 'Unsere Woche', headerHtml: 'Fester Gruß', footerHtml: '', sections: [], accentColor: '#112233', logoUrl: null }),
        findUnique: vi.fn(),
      },
    };
    email = { send: vi.fn().mockResolvedValue(true), isConfigured: true };
    service = new DigestService(prisma, email);
  });

  it('goes into the weekly digest, right under the greeting and before the template text', async () => {
    await service.sendDigests('WEEKLY', now);
    const { html } = email.send.mock.calls[0][0];
    expect(html).toContain('Diese Woche: Danke für die vielen Beiträge zur Werkstatt.');
    expect(html).toContain('Am Dienstag geht es weiter.');
    expect(html.indexOf('Diese Woche')).toBeGreaterThan(html.indexOf('Hallo Alex'));
    expect(html.indexOf('Diese Woche')).toBeLessThan(html.indexOf('Fester Gruß'));
  });

  it('is cleared once the weekly digest went out, unless it was changed meanwhile', async () => {
    await service.sendDigests('WEEKLY', now);
    expect(prisma.platformSettings.updateMany).toHaveBeenCalledWith({ where: { id: 'default', weeklyDigestNote: NOTE }, data: { weeklyDigestNote: '' } });
  });

  it('is cleared right after the first mail went out, once, and every member of the run still gets it', async () => {
    prisma.user.findMany.mockResolvedValue([
      { id: 'u1', email: 'a@example.test', name: 'Alex', lastDigestAt: null },
      { id: 'u2', email: 'b@example.test', name: 'Bea', lastDigestAt: null },
      { id: 'u3', email: 'c@example.test', name: 'Cem', lastDigestAt: null },
    ]);
    // The first mail fails; the second is the first to reach a member.
    const order: string[] = [];
    email.send.mockImplementation(async ({ to }: { to: string }) => { order.push('send ' + to); return to !== 'a@example.test'; });
    prisma.platformSettings.updateMany.mockImplementation(async () => { order.push('clear'); return { count: 1 }; });
    await expect(service.sendDigests('WEEKLY', now)).resolves.toBe(2);
    expect(order).toEqual(['send a@example.test', 'send b@example.test', 'clear', 'send c@example.test']);
    for (const call of email.send.mock.calls) expect(call[0].html).toContain('Diese Woche');
  });

  it('compares with the text as stored, so surrounding blanks do not keep it forever', async () => {
    prisma.platformSettings.findUnique.mockResolvedValue({ weeklyDigestNote: '  ' + NOTE + '\n' });
    await service.sendDigests('WEEKLY', now);
    expect(email.send.mock.calls[0][0].html).toContain('Diese Woche');
    expect(prisma.platformSettings.updateMany).toHaveBeenCalledWith({ where: { id: 'default', weeklyDigestNote: '  ' + NOTE + '\n' }, data: { weeklyDigestNote: '' } });
  });

  it('keeps sending when clearing fails', async () => {
    prisma.user.findMany.mockResolvedValue([
      { id: 'u1', email: 'a@example.test', name: 'Alex', lastDigestAt: null },
      { id: 'u2', email: 'b@example.test', name: 'Bea', lastDigestAt: null },
    ]);
    prisma.platformSettings.updateMany.mockRejectedValue(new Error('db down'));
    await expect(service.sendDigests('WEEKLY', now)).resolves.toBe(2);
    expect(prisma.user.updateMany).toHaveBeenCalled();
  });

  it('stays when there is nobody to send to', async () => {
    prisma.user.findMany.mockResolvedValue([]);
    await service.sendDigests('WEEKLY', now);
    expect(prisma.platformSettings.updateMany).not.toHaveBeenCalled();
  });

  it('a whitespace-only note shows nothing and clears nothing', async () => {
    prisma.platformSettings.findUnique.mockResolvedValue({ weeklyDigestNote: '' });
    await service.sendDigests('WEEKLY', now);
    prisma.platformSettings.findUnique.mockResolvedValue({ weeklyDigestNote: ' \n ' });
    await service.sendDigests('WEEKLY', now);
    expect(email.send.mock.calls[1][0].html).toBe(email.send.mock.calls[0][0].html);
    expect(prisma.platformSettings.updateMany).not.toHaveBeenCalled();
  });

  it('stays when no mail could be sent, so it is not lost', async () => {
    email.send.mockResolvedValue(false);
    await service.sendDigests('WEEKLY', now);
    expect(prisma.platformSettings.updateMany).not.toHaveBeenCalled();
  });

  it('stays when SMTP is not configured, because the dry run reached nobody', async () => {
    email.isConfigured = false;
    await service.sendDigests('WEEKLY', now);
    expect(email.send).toHaveBeenCalled();
    expect(prisma.platformSettings.updateMany).not.toHaveBeenCalled();
  });

  it('never appears in the daily digest and is not cleared by it', async () => {
    await service.sendDigests('DAILY', now);
    const { html } = email.send.mock.calls[0][0];
    expect(html).not.toContain('Diese Woche');
    expect(html).toContain('Fester Gruß');
    expect(prisma.platformSettings.updateMany).not.toHaveBeenCalled();
  });

  it('shows in the test send without being cleared', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'admin@example.test', name: 'Admin', lastDigestAt: null });
    await service.sendTest('u1');
    expect(email.send.mock.calls[0][0].html).toContain('Diese Woche');
    expect(prisma.platformSettings.updateMany).not.toHaveBeenCalled();
  });

  it('is saved trimmed; empty removes it', async () => {
    await expect(service.setWeeklyNote('  Hallo  ')).resolves.toEqual({ note: 'Hallo' });
    expect(prisma.platformSettings.upsert).toHaveBeenCalledWith({ where: { id: 'default' }, update: { weeklyDigestNote: 'Hallo' }, create: { id: 'default', weeklyDigestNote: 'Hallo' } });
    await expect(service.setWeeklyNote('')).resolves.toEqual({ note: '' });
    await expect(service.setWeeklyNote('   \n ')).resolves.toEqual({ note: '' });
  });

  it('stores Windows line breaks as \\n, so paragraphs still split', async () => {
    await expect(service.setWeeklyNote('Eins\r\n\r\nZwei\rDrei')).resolves.toEqual({ note: 'Eins\n\nZwei\nDrei' });
  });

  it('is plain text: markup is escaped', () => {
    const { html } = renderDigest(null, {
      userName: 'Alex', platformName: 'C', frequency: 'WEEKLY', appUrl: 'https://x', newPosts: 0, topPosts: [],
      upcomingEvents: [], upcomingEventCount: 0, newCourses: [], unreadNotifications: 0, weeklyNote: '<script>x</script>',
    });
    expect(html).not.toContain('<script>x');
    expect(html).toContain('&lt;script&gt;x');
  });
});
