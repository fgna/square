'use client';

import { useEffect } from 'react';
import { finishPendingSignOut } from '@/lib/pending-sign-out';

// Development servers skip the worker unless an isolated test instance asks for it.
const enabled = process.env.NODE_ENV === 'production' || process.env.NEXT_PUBLIC_OFFLINE_WORKER === '1';

/** Asks the worker to keep a plugin's offline page, or to update the kept one. */
export function useOfflinePage(id: string, offered: boolean) {
  useEffect(() => {
    if (!enabled || !offered || !('serviceWorker' in navigator) || !window.isSecureContext) return;
    void navigator.serviceWorker.ready.then((registration) =>
      registration.active?.postMessage({ type: 'store-offline-page', plugin: id }));
  }, [id, offered]);
}

/** Registers only a navigation fallback; it cannot cache private responses. */
export function OfflineWorker() {
  // A sign-out made without a connection reaches the server as soon as possible.
  useEffect(() => {
    const finish = () => void finishPendingSignOut().catch(() => {
      // Still out of reach; the next request or "online" event tries again.
    });
    finish();
    window.addEventListener('online', finish);
    return () => window.removeEventListener('online', finish);
  }, []);

  useEffect(() => {
    if (!enabled || !('serviceWorker' in navigator)) return;
    if (!window.isSecureContext) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Browsers without service workers continue using ordinary network navigation.
    });
  }, []);

  return null;
}
