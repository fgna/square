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
        updateMany: vi.fn(),
        upsert: vi.fn(),
      },
      digestTemplate: {
        findFirst: vi.fn().mockResolvedValue({ subject: 'Unsere Woche', headerHtml: 'Fester Gruß', footerHtml: '', sections: [], accentColor: '#112233', logoUrl: null }),
        findUnique: vi.fn(),
      },
    };
    email = { send: vi.fn().mockResolvedValue(true) };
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
    expect(prisma.platformSettings.updateMany).toHaveBeenCalledWith({ where: { weeklyDigestNote: NOTE.trim() }, data: { weeklyDigestNote: '' } });
  });

  it('stays when no mail could be sent, so it is not lost', async () => {
    email.send.mockResolvedValue(false);
    await service.sendDigests('WEEKLY', now);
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
