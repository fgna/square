// Why the last session ended without the member signing out. The login page
// reads it once, so an unexpected redirect explains itself instead of looking
// like a bug, and the reason is logged for diagnosis.
const KEY = 'square-session-ended';

export type SessionEndReason = 'refresh-rejected';

export function markSessionEnded(reason: SessionEndReason, status?: number): void {
  try {
    console.warn(`[auth] session ended: ${reason}${status ? ` (${status})` : ''}`);
    window.sessionStorage.setItem(KEY, JSON.stringify({ reason, status, at: Date.now() }));
  } catch {
    // Storage can be blocked; the redirect still happens.
  }
}

/** Returns the stored reason once and forgets it. */
export function takeSessionEnded(): { reason: SessionEndReason; status?: number; at: number } | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(KEY);
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.reason === 'string' ? parsed : null;
  } catch {
    return null;
  }
}
