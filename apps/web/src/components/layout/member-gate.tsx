'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { useAuthStore } from '@/store/auth.store';

const never = () => () => {};

/** After signing out another page is already loading; this is only the way out if it never comes. */
const LEAVING_MS = 8000;

/**
 * The frame of the app is for someone who is signed in. Who that is lives in
 * this browser's storage, which the server cannot read. Until the browser has
 * looked, both show the same short notice; so the first render always matches,
 * and nobody sees an empty frame without a member.
 *
 * The middleware lets a page pass on the "auth-session" cookie alone. If the
 * cookie is still there but the member is not, the cookie would also keep
 * sending the sign-in page back here: remove it and ask for the sign-in.
 */
export function MemberGate({ children }: { children: React.ReactNode }) {
  const t = useTranslations('common');
  const looked = useSyncExternalStore(never, () => true, () => false);
  const present = useAuthStore((s) => s.user !== null);
  const clearAuth = useAuthStore((s) => s.clearAuth);
  const wasPresent = useRef(false);

  useEffect(() => {
    if (present) {
      wasPresent.current = true;
      return;
    }
    if (!looked) return;
    const leave = () => {
      clearAuth();
      const { pathname, search } = window.location;
      window.location.replace(wasPresent.current ? '/login' : `/login?from=${encodeURIComponent(pathname + search)}`);
    };
    // Signing out, a rejected session and switching profiles choose their own next page.
    if (!wasPresent.current) {
      leave();
      return;
    }
    const timer = setTimeout(leave, LEAVING_MS);
    return () => clearTimeout(timer);
  }, [looked, present, clearAuth]);

  if (looked && present) return <>{children}</>;
  return (
    <div className="min-h-screen flex items-center justify-center" style={{ background: 'var(--theme-background)' }}>
      <p role="status" className="text-sm" style={{ color: 'var(--theme-text-muted)' }}>{t('loading')}</p>
    </div>
  );
}
