'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import apiClient from '@/lib/api-client';
import { useAuthStore } from '@/store/auth.store';

type Links = { url: string | null; webcalUrl: string | null };
const endpoint = '/calendar/all/subscription';

export function AllCalendarFeedCard() {
  const t = useTranslations('settings.calendarFeed');
  const client = useQueryClient();
  const userId = useAuthStore(state => state.user?.id);
  const key = ['calendar', 'all-subscription', userId];
  const [copied, setCopied] = useState(false);
  const query = useQuery({
    queryKey: key,
    queryFn: () => apiClient.get(endpoint).then(r => r.data as Links),
    enabled: Boolean(userId),
    staleTime: 0,
    gcTime: 0,
  });
  const enable = useMutation({
    onMutate: () => client.cancelQueries({ queryKey: key }),
    mutationFn: () => apiClient.post(endpoint).then(r => r.data as Links),
    onSuccess: data => { client.setQueryData(key, data); setCopied(false); },
  });
  const revoke = useMutation({
    onMutate: () => client.cancelQueries({ queryKey: key }),
    mutationFn: () => apiClient.delete(endpoint),
    onSuccess: () => { client.setQueryData(key, { url: null, webcalUrl: null }); setCopied(false); },
  });
  const busy = enable.isPending || revoke.isPending;
  const url = userId ? query.data?.url : null;
  if (!userId) return null;
  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch { setCopied(false); }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2"><CalendarPlus size={16} /> {t('allTitle')}</CardTitle>
        <CardDescription>{t('allSubtitle')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {query.isLoading && <p className="text-sm">{t('allLoading')}</p>}
        {(query.isError || enable.isError || revoke.isError) && <p role="alert" className="text-sm">{t('allError')}</p>}
        {!query.isLoading && !query.isError && !url && (
          <Button size="sm" disabled={busy} onClick={() => enable.mutate()}>{t('allEnable')}</Button>
        )}
        {url && <>
          <Input aria-label={t('allTitle')} readOnly value={url} onFocus={e => e.currentTarget.select()} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={copy} disabled={busy}>{t(copied ? 'copied' : 'copy')}</Button>
            {query.data?.webcalUrl && <Button asChild size="sm"><a href={query.data.webcalUrl}>{t('add')}</a></Button>}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => revoke.mutate()}>{t('allDisable')}</Button>
          </div>
          <div className="text-xs space-y-2" style={{ color: 'var(--theme-text-muted)' }}>
            <p>{t('allSecret')}</p>
            <p>{t('googleLabel')} <a className="underline" href="https://calendar.google.com/calendar/u/0/r/settings/addbyurl" target="_blank" rel="noopener noreferrer">{t('googleLink')}</a> {t('googleAfter')}</p>
            <p>{t('allPublicHttps')}</p>
            <p>{t('refresh')}</p>
          </div>
        </>}
      </CardContent>
    </Card>
  );
}
