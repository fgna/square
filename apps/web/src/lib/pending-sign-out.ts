import axios from 'axios';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

/** Set by public/offline-session.js when a member signs out without a connection. */
export const SIGN_OUT_PENDING = 'square-sign-out-pending';

function pending(): boolean {
  try {
    return window.localStorage.getItem(SIGN_OUT_PENDING) === '1';
  } catch {
    return false;
  }
}

async function endSession(): Promise<void> {
  // Another tab may have finished while this one waited for the lock.
  if (!pending()) return;
  await axios.post(`${API_URL}/api/auth/logout`, {}, { withCredentials: true, timeout: 30000 });
  window.localStorage.removeItem(SIGN_OUT_PENDING);
}

let running: Promise<void> | null = null;

/**
 * Ends the session a member left without a connection. Every API request waits
 * for this, sign-in included, so the old cookie can neither come back to life
 * nor take a newer session down with it. Rejects while the server is out of reach.
 */
export function finishPendingSignOut(): Promise<void> {
  if (typeof window === 'undefined' || !pending()) return Promise.resolve();
  if (running) return running;
  const attempt = async () => {
    if (navigator.locks) await navigator.locks.request('square-sign-out', endSession);
    else await endSession();
  };
  running = attempt().finally(() => {
    running = null;
  });
  return running;
}
