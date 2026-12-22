'use client';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import apiClient, { isChildSession } from '@/lib/api-client';
import { PRIVACY_URL } from '@/lib/legal';
import { useAuthStore } from '@/store/auth.store';

const SEEN_KEY = 'privacy-notice-seen';
/** Which member's confirmation of which version already reached the server from this browser. */
const RECORDED_KEY = 'privacy-notice-recorded';

/**
 * A notice, not a consent dialog. The platform stores only what it needs to
 * work (sign-in, language, display), which needs no consent (§ 25 Abs. 2
 * TDDDG). It used to ask for "analytics" and "marketing" consent although no
 * such tools exist — that promised something the platform does not do.
 */
export function CookieBanner() {
  const t = useTranslations('privacyNotice');
  const [show, setShow] = useState(false);
  const [version, setVersion] = useState<string | null>(null);
  const [seen, setSeen] = useState(false);
  const userId = useAuthStore((state) => (state.isAuthenticated ? state.user?.id : undefined));

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Per-instance setting is public and defaults to off when unavailable.
    fetch('/api/platform/branding', { credentials: 'same-origin' })
      .then(response => {
        if (!response.ok) throw new Error('Branding unavailable');
        return response.json();
      })
      .then(settings => {
        if (!active || settings.privacyNoticeEnabled !== true) return;
        const current: string | null = settings.privacyNoticeVersion || null;
        setVersion(current);
        // Without a version any earlier confirmation counts, as before.
        const known = () => {
          const value = localStorage.getItem(SEEN_KEY);
          return current ? value === current : value !== null;
        };
        try {
          if (known()) return setSeen(true);
        } catch { return; }
        timer = setTimeout(() => {
          // Recheck at display time: a different route/tab may have already
          // acknowledged the banner while this timer was pending.
          try {
            if (known()) return setSeen(true);
          } catch { return; }
          if (active) setShow(true);
        }, 800);
      })
      .catch(() => { /* Fail closed: do not display optional notice on API errors. */ });
    const onStorage = (event: StorageEvent) => {
      if (event.key === SEEN_KEY && event.newValue !== null) setShow(false);
    };
    globalThis.addEventListener('storage', onStorage);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      globalThis.removeEventListener('storage', onStorage);
    };
  }, []);

  // The server record (#153): once per member and version, as soon as the member is
  // signed in. The notice may have been closed on the sign-in page. A child has no
  // say in this; the parent confirms with the adult account.
  useEffect(() => {
    if (!seen || !version || !userId || isChildSession()) return;
    const mark = `${userId}:${version}`;
    try {
      if (localStorage.getItem(RECORDED_KEY) === mark) return;
    } catch { /* storage blocked: the server keeps the first record anyway */ }
    apiClient.post('/gdpr/privacy-notice', { version })
      .then(() => localStorage.setItem(RECORDED_KEY, mark))
      .catch(() => { /* tried again on the next page load */ });
  }, [seen, version, userId]);

  const close = () => {
    try {
      localStorage.setItem(SEEN_KEY, version ?? '1');
    } catch {
      // Storage blocked: the notice simply shows again next time.
    }
    setSeen(true);
    setShow(false);
  };

  if (!show) return null;

  return (
    <div
      role="dialog"
      aria-label={t('title')}
      className="fixed bottom-4 left-4 right-4 md:left-auto md:right-4 md:max-w-sm z-[60] pointer-events-auto rounded-xl p-4 shadow-2xl animate-fade-in"
      style={{
        background: 'var(--theme-surface)',
        backdropFilter: 'blur(16px)',
        border: '1px solid var(--theme-border)',
      }}
    >
      <div className="flex items-start justify-between gap-3 mb-2">
        <p className="text-sm font-semibold" style={{ color: 'var(--theme-text)' }}>
          {t('title')}
        </p>
        <button onClick={close} className="flex-shrink-0" aria-label={t('close')}>
          <X size={16} style={{ color: 'var(--theme-text-muted)' }} />
        </button>
      </div>
      <p className="text-xs mb-3" style={{ color: 'var(--theme-text-muted)' }}>
        {t('text')}{' '}
        {PRIVACY_URL && (
          <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" className="underline" style={{ color: 'var(--theme-primary)' }}>
            {t('link')}
          </a>
        )}
      </p>
      <Button size="sm" className="w-full text-xs" onClick={close}>
        {t('ok')}
      </Button>
    </div>
  );
}
