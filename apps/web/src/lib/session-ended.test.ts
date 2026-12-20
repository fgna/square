import { describe, it, expect, vi, beforeEach } from 'vitest';
import { markSessionEnded, takeSessionEnded } from './session-ended';

describe('session-ended notice', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('returns the recorded reason once', () => {
    markSessionEnded('refresh-rejected', 401);
    expect(takeSessionEnded()).toMatchObject({ reason: 'refresh-rejected', status: 401 });
    expect(takeSessionEnded()).toBeNull();
  });

  it('logs why the session ended', () => {
    markSessionEnded('refresh-rejected', 403);
    expect(console.warn).toHaveBeenCalledWith('[auth] session ended: refresh-rejected (403)');
  });

  it('ignores an unreadable entry', () => {
    window.sessionStorage.setItem('square-session-ended', '{broken');
    expect(takeSessionEnded()).toBeNull();
  });
});
