'use client';

import { useState, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Copy, Check, RefreshCw, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import apiClient from '@/lib/api-client';

export function CalendarFeedCard() {
  const t = useTranslations('settings');
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [showFallback, setShowFallback] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['calendar', 'subscription'],
    queryFn: () =>
      apiClient.get('/calendar/subscription').then((r) => r.data as { url: string; webcalUrl: string }),
  });

  // Google fetches the feed server-side, so a host only resolvable on this
  // machine can never work there. Say so rather than let it fail silently.
  let host = '';
  try { if (data?.url) host = new URL(data.url).hostname; } catch { /* Invalid response. */ }
  const hasFeed = Boolean(host && data?.webcalUrl?.startsWith('webcal://'));
  const isLocalOnly = /^(localhost|127\.0\.0\.1|\[?::1\]?|.*\.local)$/i.test(host);

  const regenerate = useMutation({
    mutationFn: () => apiClient.post('/calendar/subscription/regenerate'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['calendar', 'subscription'] }),
  });

  const copy = async () => {
    if (!data?.url) return;
    try {
      await navigator.clipboard.writeText(data.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setShowFallback(true);
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  };

  // "Set up calendar subscription" on an event links to #calendar-feed. The
  // card renders after navigation, so the browser's own jump misses it.
  useEffect(() => {
    if (window.location.hash === '#calendar-feed') {
      document.getElementById('calendar-feed')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  return (
    <Card id="calendar-feed" className="scroll-mt-24">
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <CalendarPlus size={16} /> {t('calendarFeed.title')}
        </CardTitle>
        <CardDescription>
          {t('calendarFeed.subtitle')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading ? (
          <Loader2 size={16} className="animate-spin" />
        ) : isError || !hasFeed ? (
          <div role="alert" className="space-y-2">
            <p className="text-sm">{t('calendarFeed.loadError')}</p>
            <Button size="sm" variant="outline" onClick={() => refetch()}>{t('calendarFeed.retry')}</Button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm">
                <a href={data?.webcalUrl} onClick={() => setShowFallback(true)}>
                  <CalendarPlus size={14} className="mr-1.5" />
                  {t('calendarFeed.add')}
                </a>
              </Button>
              <Button size="sm" variant="outline" onClick={copy}>
                {copied ? <Check size={14} className="mr-1.5" /> : <Copy size={14} className="mr-1.5" />}
                {copied ? t('calendarFeed.copied') : t('calendarFeed.copy')}
              </Button>
            </div>

            {showFallback && <p role="status" className="text-sm">{t('calendarFeed.openFallback')}</p>}
            <Input ref={inputRef} readOnly value={data?.url ?? ''} onFocus={(e) => e.currentTarget.select()} />

            {isLocalOnly && (
              <div
                role="alert"
                className="rounded-lg px-3 py-2 text-xs"
                style={{
                  background: 'rgba(234,179,8,0.1)',
                  border: '1px solid rgba(234,179,8,0.3)',
                  color: '#eab308',
                }}
              >
                {t('calendarFeed.localOnly', { host })}
              </div>
            )}

            <div className="space-y-1.5 text-xs" style={{ color: 'var(--theme-text-muted)' }}>
              <p><strong>{t('calendarFeed.appleLabel')}</strong> {t('calendarFeed.appleText')}</p>
              <p>
                <strong>{t('calendarFeed.googleLabel')}</strong> {t('calendarFeed.googleBefore')}{' '}
                <a
                  href="https://calendar.google.com/calendar/u/0/r/settings/addbyurl"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  {t('calendarFeed.googleLink')}
                </a>{' '}
                {t('calendarFeed.googleAfter')}
              </p>
              <p>
                {t('calendarFeed.refresh')}
              </p>
            </div>

            <Separator />

            <div className="flex items-center justify-between gap-4">
              <p className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>
                {t('calendarFeed.secret')}
              </p>
              <Button
                size="sm"
                variant="ghost"
                disabled={regenerate.isPending}
                onClick={() => {
                  if (window.confirm(t('calendarFeed.confirmReplace'))) {
                    regenerate.mutate();
                  }
                }}
              >
                <RefreshCw size={14} className="mr-1.5" />
                {t('calendarFeed.newLink')}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
