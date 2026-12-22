import { afterEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { logPath } from '../calendar/calendar-log-path';
import { EmailService } from '../email/email.service';

const mail = { to: 'parent@example.test', subject: 'Private subject', html: '<a href="https://square.test/reset-password?token=secret">x</a>' };

describe('log lines carry no personal data or credentials (#154)', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it('drops the query and calendar tokens from request paths', () => {
    expect(logPath('/uploads/a.pdf?exp=1&sig=secret')).toBe('/uploads/a.pdf');
    expect(logPath('/api/search?q=Private')).toBe('/api/search');
    expect(logPath('/api/calendar/secret/feed.ics?x=1')).not.toContain('secret');
  });

  it.each([
    ['sent', async () => ({})],
    ['refused', async () => { throw Object.assign(new Error('550 <parent@example.test> unknown: Private subject'), { code: 'EENVELOPE', responseCode: 550 }); }],
    ['without SMTP', null],
  ])('e-mail %s', async (_name, sendMail) => {
    vi.stubEnv('SMTP_HOST', '');
    const lines: unknown[] = [];
    for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => { lines.push(...args); });
    const service = new EmailService();
    if (sendMail) Object.assign(service, { transporter: { sendMail } });
    await service.send(mail);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.map((l) => (l instanceof Error ? l.message + l.stack : String(l))).join('\n')).not.toMatch(/parent@|Private|secret/);
  });
});
