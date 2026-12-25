'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Play } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { ClickToLoadVideo } from './click-to-load-video';

type Trailer = { videoEmbedUrl: string | null; videoFileUrl: string | null };

/**
 * The trailer for visitors, on the landing page and as a small button (`compact`)
 * on the sign-in page. Nothing is loaded before the visitor taps
 * it: the page stays fast, and the signed link of an uploaded video is asked
 * for at that moment, so it cannot be out of date. An external link still shows
 * the privacy notice before it connects to the provider.
 */
export function TrailerVideo({ compact = false }: { compact?: boolean }) {
  const t = useTranslations('landingUI');
  const title = t('trailer');
  const [trailer, setTrailer] = useState<Trailer | null>(null);
  const [state, setState] = useState<'ready' | 'loading' | 'failed'>('ready');

  async function load() {
    setState('loading');
    try {
      const { data } = await apiClient.get<Trailer>('/platform/trailer');
      if (!data.videoFileUrl && !data.videoEmbedUrl) throw new Error('No trailer');
      setTrailer(data);
      setState('ready');
    } catch {
      setState('failed');
    }
  }

  if (trailer?.videoFileUrl) {
    return (
      <video
        src={trailer.videoFileUrl}
        title={title}
        controls
        autoPlay
        playsInline
        // The player is taller than the button it replaces.
        onLoadedMetadata={(e) => e.currentTarget.scrollIntoView?.({ block: 'center' })}
        onError={() => { setTrailer(null); setState('failed'); }}
        className="block w-full rounded-xl"
        style={{ aspectRatio: '16 / 9', background: '#000' }}
      />
    );
  }
  if (trailer?.videoEmbedUrl) return <ClickToLoadVideo embedUrl={trailer.videoEmbedUrl} title={title} />;
  const label = state === 'failed' ? t('trailerFailed') : state === 'loading' ? t('trailerLoading') : title;
  if (compact) {
    return (
      <button
        type="button"
        onClick={load}
        disabled={state === 'loading'}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-opacity hover:opacity-80"
        style={{ border: '1px solid var(--theme-border)', color: 'var(--theme-text)' }}
      >
        <Play size={16} aria-hidden="true" style={{ color: 'var(--theme-primary)' }} />
        <span aria-live="polite">{label}</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={load}
      disabled={state === 'loading'}
      className="flex w-full flex-col items-center justify-center gap-4 rounded-xl p-4 text-center transition-opacity hover:opacity-90"
      style={{ aspectRatio: '16 / 9', background: 'var(--theme-card)', border: '1px solid var(--theme-border)', color: 'var(--theme-text)' }}
    >
      <span
        className="flex h-16 w-16 items-center justify-center rounded-full"
        style={{ background: 'var(--theme-primary)', color: 'var(--theme-on-primary, var(--theme-background))' }}
      >
        <Play size={28} aria-hidden="true" />
      </span>
      <span className="text-base font-semibold" aria-live="polite">
        {label}
      </span>
    </button>
  );
}
