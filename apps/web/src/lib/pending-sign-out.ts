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
let signingIn: Promise<void> | null = null;

/** The server's last refusal: every request would otherwise ask again and use up its limit. */
let refusal: { error: unknown; until: number } | null = null;
const PAUSE_MS = 120_000;

const refused = (error: unknown) => (error as { response?: unknown })?.response !== undefined;

/**
 * Ends the session a member left without a connection. Every API request waits
 * for this, sign-in included, so the old cookie can neither come back to life
 * nor take a newer session down with it. Rejects while the server is out of reach.
 */
export function finishPendingSignOut(): Promise<void> {
  if (typeof window === 'undefined' || !pending()) return Promise.resolve();
  // A sign-in under way replaces the old session; ending it now would hit the new one.
  if (signingIn) return signingIn.then(finishPendingSignOut);
  if (running) return running;
  if (refusal && Date.now() < refusal.until) return Promise.reject(refusal.error);
  const attempt = async () => {
    if (navigator.locks) await navigator.locks.request('square-sign-out', endSession);
    else await endSession();
  };
  running = attempt()
    .then(
      () => {
        refusal = null;
      },
      (error) => {
        if (refused(error)) refusal = { error, until: Date.now() + PAUSE_MS };
        throw error;
      },
    )
    .finally(() => {
      running = null;
    });
  return running;
}

/**
 * Prepares a sign-in. It waits for a pending sign-out, but a server that
 * answers and refuses it must not lock the member out: the sign-in then goes
 * ahead, and its cookie replaces the old one. Call the returned function with
 * the outcome of the sign-in.
 */
export async function beginSignIn(): Promise<(signedIn: boolean) => void> {
  try {
    await finishPendingSignOut();
  } catch (error) {
    if (!refused(error)) throw error;
  }
  if (typeof window === 'undefined' || !pending()) return () => {};
  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  signingIn = hold;
  return (signedIn) => {
    if (signedIn) {
      window.localStorage.removeItem(SIGN_OUT_PENDING);
      refusal = null;
    }
    if (signingIn === hold) signingIn = null;
    release();
  };
}
