'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConnectedAppsCard } from '@/components/settings/connected-apps-card';
import apiClient from '@/lib/api-client';
import { PROFILE_AVATARS, avatarUrlFor, startFamilyMode, type ProfileAvatar } from '@/lib/family';

interface Profile { id: string; name: string; avatarUrl: string | null; isActive: boolean }
interface Device { id: string; createdAt: string; lastSeenAt: string }

const MAX_PROFILES = 6;
const statusOf = (e: unknown) => (e as { response?: { status?: number } })?.response?.status;

/**
 * Family (#113): an adult creates managed profiles for their children and
 * hands this browser to them. Every change asks for the account password
 * again, so a child on an unlocked device cannot change the setup.
 */
export function FamilyPage() {
  const t = useTranslations('family');
  const queryClient = useQueryClient();
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState<ProfileAvatar>('fox');
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const profiles = useQuery({ queryKey: ['family', 'profiles'], queryFn: () => apiClient.get<Profile[]>('/family/profiles').then((r) => r.data) });
  const devices = useQuery({ queryKey: ['family', 'devices'], queryFn: () => apiClient.get<Device[]>('/family/devices').then((r) => r.data) });

  const fail = (e: unknown) => {
    const status = statusOf(e);
    setMessage({ tone: 'error', text: status === 403 ? t('wrongPassword') : status === 409 ? t('limitReached', { max: MAX_PROFILES }) : status === 400 ? t('invalidInput') : t('genericError') });
  };
  const done = (text: string) => {
    setMessage({ tone: 'ok', text });
    queryClient.invalidateQueries({ queryKey: ['family'] });
  };

  const create = useMutation({
    mutationFn: () => apiClient.post('/family/profiles', { name: name.trim(), avatar, password }),
    onSuccess: () => { setName(''); done(t('created')); },
    onError: fail,
  });
  const toggle = useMutation({
    mutationFn: (p: Profile) => apiClient.patch(`/family/profiles/${p.id}`, { isActive: !p.isActive, password }),
    onSuccess: () => done(t('saved')),
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (p: Profile) => apiClient.delete(`/family/profiles/${p.id}`, { data: { password } }),
    onSuccess: () => done(t('deleted')),
    onError: fail,
  });
  const revoke = useMutation({
    mutationFn: (d: Device) => apiClient.delete(`/family/devices/${d.id}`),
    onSuccess: () => done(t('deviceRemoved')),
    onError: fail,
  });
  const start = useMutation({ mutationFn: () => startFamilyMode(password), onError: fail });

  const list = profiles.data ?? [];
  const busy = create.isPending || toggle.isPending || remove.isPending || start.isPending;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold" style={{ color: 'var(--theme-text)' }}>{t('title')}</h1>
        <p className="text-sm mt-1" style={{ color: 'var(--theme-text-muted)' }}>{t('intro')}</p>
      </div>

      <Card>
        <CardContent className="pt-6 space-y-2">
          <Label htmlFor="family-password">{t('passwordLabel')}</Label>
          <Input id="family-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <p className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>{t('passwordHint')}</p>
        </CardContent>
      </Card>

      {message && (
        <p role={message.tone === 'error' ? 'alert' : 'status'} className="text-sm" style={{ color: message.tone === 'error' ? 'var(--theme-error, #f87171)' : 'var(--theme-success, #34d399)' }}>
          {message.text}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('profilesTitle')}</CardTitle>
          <CardDescription>{t('profilesSubtitle', { max: MAX_PROFILES })}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {list.length === 0 && !profiles.isLoading && <p className="text-sm" style={{ color: 'var(--theme-text-muted)' }}>{t('noProfilesYet')}</p>}
          <ul className="space-y-2">
            {list.map((p) => (
              <li key={p.id} className="flex items-center gap-3">
                {p.avatarUrl && <img src={p.avatarUrl} alt="" className="w-10 h-10" />}
                <span className="flex-1" style={{ color: 'var(--theme-text)' }}>
                  {p.name} {!p.isActive && <span className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>({t('paused')})</span>}
                </span>
                <Button size="sm" variant="ghost" disabled={busy || !password} onClick={() => toggle.mutate(p)}>
                  {p.isActive ? t('pause') : t('resume')}
                </Button>
                <Button size="sm" variant="ghost" disabled={busy || !password} onClick={() => { if (window.confirm(t('deleteConfirm', { name: p.name }))) remove.mutate(p); }}>
                  {t('delete')}
                </Button>
              </li>
            ))}
          </ul>

          {list.length < MAX_PROFILES && (
            <form className="space-y-3 pt-2" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
              <div className="space-y-1">
                <Label htmlFor="family-profile-name">{t('nameLabel')}</Label>
                <Input id="family-profile-name" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
                <p className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>{t('nameHint')}</p>
              </div>
              <fieldset>
                <legend className="text-sm mb-2" style={{ color: 'var(--theme-text)' }}>{t('avatarLabel')}</legend>
                <div className="flex flex-wrap gap-2">
                  {PROFILE_AVATARS.map((key) => (
                    <label key={key} className="cursor-pointer rounded-xl p-1" style={{ outline: avatar === key ? '2px solid var(--theme-primary)' : 'none' }}>
                      <input type="radio" name="avatar" value={key} checked={avatar === key} onChange={() => setAvatar(key)} className="sr-only" aria-label={t(`avatars.${key}`)} />
                      <img src={avatarUrlFor(key)} alt="" className="w-12 h-12" />
                    </label>
                  ))}
                </div>
              </fieldset>
              <Button type="submit" disabled={busy || !password || !name.trim()}>{t('create')}</Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('deviceTitle')}</CardTitle>
          <CardDescription>{t('deviceSubtitle')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Button id="family-start" disabled={busy || !password || !list.some((p) => p.isActive)} onClick={() => start.mutate()}>{t('startFamilyMode')}</Button>
          {(devices.data ?? []).length > 0 && (
            <ul className="space-y-2">
              {(devices.data ?? []).map((d) => (
                <li key={d.id} className="flex items-center gap-3 text-sm" style={{ color: 'var(--theme-text)' }}>
                  <span className="flex-1">{t('deviceSince', { date: new Date(d.createdAt).toLocaleDateString() })}</span>
                  <Button size="sm" variant="ghost" disabled={revoke.isPending} onClick={() => revoke.mutate(d)}>{t('removeDevice')}</Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <ConnectedAppsCard />
    </div>
  );
}
