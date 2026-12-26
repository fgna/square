import { escapeHtml } from './escape-html';
import { firstName, mailDate } from './mail-format';

const ACCENT = '#c5a880';

export interface ProposalMail {
  platformName: string;
  appUrl: string;
  userName: string;
  authorName: string;
  title: string;
  description: string | null;
  /** As stored: "start" or "start/end". */
  proposedDates: string[];
  votingEndsAt: Date | null;
}

/**
 * "Do., 5. November, 18:00–19:30 Uhr". Proposed dates are wall-clock times
 * without a zone, so they are shown exactly as the admin typed them.
 */
export function mailProposedDate(value: string): string {
  const [start, end] = value.split('/');
  const day = new Date(`${start.slice(0, 10)}T12:00:00Z`).toLocaleDateString('de-DE', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
  const from = start.slice(11, 16);
  const to = end?.slice(11, 16);
  if (!from) return day;
  return `${day}, ${from}${to ? `–${to}` : ''} Uhr`;
}

/** The e-mail members get when an admin proposes dates to vote on. */
export function renderProposal(m: ProposalMail): { subject: string; html: string } {
  const deadline = m.votingEndsAt ? `Bitte stimme bis ${mailDate(m.votingEndsAt)} ab.` : null;
  const dates = m.proposedDates
    .map((d) => `<li style="margin-bottom: 6px;">${escapeHtml(mailProposedDate(d))}</li>`)
    .join('');
  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin: 0; padding: 0; background: #090d16; font-family: -apple-system, BlinkMacSystemFont, 'Inter', sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background: #090d16; padding: 24px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="max-width: 600px; width: 100%;">
        <tr><td style="padding: 24px 32px; background: rgba(17,24,39,0.9); border-radius: 12px 12px 0 0; border-bottom: 1px solid rgba(255,255,255,0.08);">
          <div style="font-size: 20px; font-weight: 600; color: ${ACCENT};">${escapeHtml(m.platformName)}</div>
          <div style="font-size: 13px; color: #9ca3af; margin-top: 4px;">Neuer Terminvorschlag von ${escapeHtml(m.authorName)}</div>
        </td></tr>

        <tr><td style="padding: 32px; background: rgba(17,24,39,0.7);">
          <div style="font-size: 16px; color: #f3f4f6; margin-bottom: 16px;">Hallo ${escapeHtml(firstName(m.userName))},</div>
          <table width="100%" cellpadding="0" cellspacing="0" style="background: rgba(255,255,255,0.03); border-radius: 8px; border: 1px solid rgba(255,255,255,0.08);">
            <tr><td style="padding: 20px;">
              <div style="font-size: 18px; font-weight: 600; color: #f3f4f6; margin-bottom: 8px;">${escapeHtml(m.title)}</div>
              ${m.description ? `<div style="font-size: 14px; line-height: 1.6; color: #d1d5db; white-space: pre-line;">${escapeHtml(m.description)}</div>` : ''}
              <ul style="font-size: 14px; color: #f3f4f6; margin: 16px 0 0; padding-left: 20px;">${dates}</ul>
              ${deadline ? `<div style="font-size: 14px; font-weight: 600; color: ${ACCENT}; margin-top: 16px;">${deadline}</div>` : ''}
            </td></tr>
          </table>
        </td></tr>

        <tr><td style="padding: 0 32px 32px; background: rgba(17,24,39,0.7); border-radius: 0 0 12px 12px;">
          <a href="${escapeHtml(m.appUrl)}/events#proposals" style="display: inline-block; padding: 12px 24px; background: ${ACCENT}; color: #090d16; font-weight: 600; font-size: 14px; border-radius: 8px; text-decoration: none;">Jetzt abstimmen</a>
        </td></tr>

        <tr><td style="padding: 24px 32px; text-align: center;">
          <div style="font-size: 12px; color: #6b7280;">
            Du bekommst diese E-Mail, weil Ankündigungen per E-Mail in deinen Einstellungen eingeschaltet sind.
            <a href="${escapeHtml(m.appUrl)}/settings" style="color: ${ACCENT}; text-decoration: underline;">Einstellungen ändern</a>
          </div>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  return { subject: `${m.platformName}: Neuer Terminvorschlag – ${m.title.replace(/\s+/g, ' ')}`, html };
}
