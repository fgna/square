'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import apiClient from '@/lib/api-client';
import { pluginNavItems } from '@/plugins';

interface ConnectedApp { id: string; pluginId: string; childName: string | null; createdAt: string; lastSeenAt: string }

/** Native apps connected to the own account and to the child profiles; hidden without any. */
export function ConnectedAppsCard() {
  const t = useTranslations('connectedApps');
  const names = useTranslations();
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ['connected-apps'], queryFn: () => apiClient.get<ConnectedApp[]>('/app-connections').then((r) => r.data) });
  const remove = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/app-connections/${id}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['connected-apps'] }),
  });
  const apps = Array.isArray(data) ? data : [];
  if (!apps.length) return null;
  const nameOf = (id: string) => {
    const entry = pluginNavItems().find((item) => item.href.split('/')[2] === id);
    return entry ? names(entry.messageKey) : id;
  };
  const day = (iso: string) => new Date(iso).toLocaleDateString();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('title')}</CardTitle>
        <CardDescription>{t('subtitle')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="space-y-2">
          {apps.map((app) => (
            <li key={app.id} className="flex items-center gap-3 text-sm" style={{ color: 'var(--theme-text)' }}>
              <span className="flex-1">
                {nameOf(app.pluginId)} {app.childName && t('forChild', { name: app.childName })}
                <span className="block text-xs" style={{ color: 'var(--theme-text-muted)' }}>{t('since', { date: day(app.createdAt), used: day(app.lastSeenAt) })}</span>
              </span>
              <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => { if (window.confirm(t('removeConfirm'))) remove.mutate(app.id); }}>
                {t('remove')}
              </Button>
            </li>
          ))}
        </ul>
        {remove.isError && <p role="alert" className="text-xs" style={{ color: 'var(--theme-danger)' }}>{t('failed')}</p>}
      </CardContent>
    </Card>
  );
}
