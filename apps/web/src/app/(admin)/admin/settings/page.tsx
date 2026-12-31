'use client';

import { enabledCapabilities } from '@/lib/capabilities';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { toast } from '@/store/toast.store';
import { editableSettings, type PlatformSettings } from '@/lib/platform-settings';
import { ImageUploadField } from '@/components/common/image-upload-field';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { Loader2, Save } from 'lucide-react';
import { VideoUploadButton } from '@/components/common/video-upload-button';
import { WelcomeVideoPreview } from '@/components/onboarding/welcome-video';
import { isAndroidAppDownloadUrl } from '@community/shared';

function ColorSwatch({ color }: { color: string }) {
  const isValid = /^#[0-9a-fA-F]{6}$/.test(color);
  return (
    <div
      className="w-8 h-8 rounded-lg border flex-shrink-0"
      style={{
        background: isValid ? color : 'var(--theme-border)',
        borderColor: 'var(--theme-border)',
      }}
    />
  );
}

export default function PlatformSettingsPage() {
  const t = useTranslations('adminSettingsUI');
  const ta = useTranslations('androidAppAdminUI');
  const qc = useQueryClient();
  const { data, isLoading } = useQuery<PlatformSettings>({
    queryKey: ['admin', 'platform-settings'],
    queryFn: () => apiClient.get('/admin/settings').then(r => r.data),
  });

  const [form, setForm] = useState<Partial<PlatformSettings>>({});

  useEffect(() => {
    if (data) setForm(data);
  }, [data]);

  const save = useMutation({
    mutationFn: () => apiClient.put('/admin/settings', editableSettings(form)).then(r => r.data),
    onSuccess: () => {
      toast.success(t('saved'));
      qc.invalidateQueries({ queryKey: ['admin', 'platform-settings'] });
      qc.invalidateQueries({ queryKey: ['branding'] });
      qc.invalidateQueries({ queryKey: ['onboarding-mode'] });
    },
    onError: () => toast.error(ta('saveError')),
  });

  const set = (key: keyof PlatformSettings, value: string | boolean) =>
    setForm(f => ({ ...f, [key]: value }));

  const apkUrl = form.androidAppDownloadUrl?.trim() || '';
  const invalidApkUrl = !!apkUrl && !isAndroidAppDownloadUrl(apkUrl);
  const invalidAppDownload = invalidApkUrl || (!!form.androidAppDownloadEnabled && !apkUrl);

  if (isLoading) {
    return (
      <div className="space-y-4 max-w-xl">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-48 rounded-xl" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-xl animate-fade-in">
      <div>
        <h2 className="text-xl font-bold" style={{ color: 'var(--theme-text)' }}>{t('title')}</h2>
        <p className="text-sm mt-1" style={{ color: 'var(--theme-text-muted)' }}>
          {t('description')}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('branding')}</CardTitle>
          <CardDescription>{t('brandingDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div>
            <Label htmlFor="platformName">{t('platformName')}</Label>
            <Input
              id="platformName"
              value={form.platformName ?? ''}
              onChange={e => set('platformName', e.target.value)}
              className="mt-1"
              maxLength={60}
            />
          </div>

          <div className="space-y-1.5">
            <Label>{t('logo')}</Label>
            <ImageUploadField
              label={t('logo')}
              value={form.logoUrl}
              onChange={url => setForm(f => ({ ...f, logoUrl: url }))}
              previewClassName="h-16 w-48"
            />
            <p className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>
              {t('logoHint')}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label>{t('appIcon')}</Label>
            <ImageUploadField
              label={t('appIcon')}
              value={form.appIconUrl ?? null}
              onChange={url => setForm(f => ({ ...f, appIconUrl: url }))}
              previewClassName="h-16 w-16"
            />
            <p className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>
              {t('appIconHint')}
            </p>
          </div>

          <div>
            <Label htmlFor="primaryColor">{t('primaryColor')}</Label>
            <div className="flex items-center gap-3 mt-1">
              <ColorSwatch color={form.primaryColor ?? ''} />
              <Input
                id="primaryColor"
                value={form.primaryColor ?? ''}
                onChange={e => set('primaryColor', e.target.value)}
                placeholder="#c5a880"
                className="font-mono"
              />
            </div>
          </div>

          <div>
            <Label htmlFor="accentColor">{t('accentColor')}</Label>
            <div className="flex items-center gap-3 mt-1">
              <ColorSwatch color={form.accentColor ?? ''} />
              <Input
                id="accentColor"
                value={form.accentColor ?? ''}
                onChange={e => set('accentColor', e.target.value)}
                placeholder="#6366f1"
                className="font-mono"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('access')}</CardTitle>
          <CardDescription>{t('accessDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium" style={{ color: 'var(--theme-text)' }}>{t('publicSignup')}</p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--theme-text-muted)' }}>
                {t('publicSignupDescription')}
              </p>
            </div>
            <Switch
              checked={form.allowSignups ?? true}
              onCheckedChange={v => set('allowSignups', v)}
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium" style={{ color: 'var(--theme-text)' }}>{t('requireEmailVerification')}</p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--theme-text-muted)' }}>
                {t('requireEmailVerificationDescription')}
              </p>
            </div>
            <Switch
              checked={form.requireEmailVerification ?? false}
              onCheckedChange={v => set('requireEmailVerification', v)}
              disabled={form.allowSignups === false}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="joinUrl">{t('joinUrl')}</Label>
            <Input
              id="joinUrl"
              type="url"
              placeholder="https://"
              value={form.joinUrl ?? ''}
              onChange={e => set('joinUrl', e.target.value)}
              maxLength={2048}
            />
            <p className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>{t('joinUrlHint')}</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('onboarding')}</CardTitle>
          <CardDescription>{t('onboardingDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <Label htmlFor="onboardingMode">{t('onboardingMode')}</Label>
          <select
            id="onboardingMode"
            aria-label={t('onboardingMode')}
            className="mt-1 w-full rounded-md border p-2"
            style={{ background: 'var(--theme-card)', borderColor: 'var(--theme-border)', color: 'var(--theme-text)' }}
            value={form.onboardingMode ?? 'REQUIRED'}
            onChange={e => set('onboardingMode', e.target.value)}
          >
            <option value="REQUIRED">{t('onboardingRequired')}</option>
            <option value="OPTIONAL">{t('onboardingOptional')}</option>
            <option value="DISABLED">{t('onboardingDisabled')}</option>
          </select>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('privacyNotice')}</CardTitle>
          <CardDescription>{t('privacyNoticeDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="privacy-notice-toggle">{t('privacyNoticeToggle')}</Label>
            <Switch id="privacy-notice-toggle" checked={form.privacyNoticeEnabled ?? false} onCheckedChange={v => set('privacyNoticeEnabled', v)} />
          </div>
          {form.privacyNoticeEnabled && (
            <div className="space-y-1.5 mt-4">
              <Label htmlFor="privacy-notice-version">{t('privacyNoticeVersion')}</Label>
              <Input id="privacy-notice-version" maxLength={64} value={form.privacyNoticeVersion ?? ''} onChange={e => set('privacyNoticeVersion', e.target.value)} />
              <p className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>{t('privacyNoticeVersionHint')}</p>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('welcomeVideo')}</CardTitle>
          <CardDescription>{t('welcomeVideoDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <Input
            aria-label={t('welcomeVideoLink')}
            placeholder="https://www.loom.com/share/… · https://vimeo.com/… · https://youtu.be/…"
            value={form.welcomeVideoUrl ?? ''}
            onChange={e => set('welcomeVideoUrl', e.target.value)}
          />
          <p className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>{t('welcomeVideoHint')}</p>
          <VideoUploadButton onUploaded={(url) => set('welcomeVideoUrl', url)} />
          <WelcomeVideoPreview />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('trailer')}</CardTitle>
          <CardDescription>{t('trailerDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <Input
            aria-label={t('trailerLink')}
            placeholder="https://www.loom.com/share/… · https://vimeo.com/… · https://youtu.be/…"
            value={form.trailerVideoUrl ?? ''}
            onChange={e => set('trailerVideoUrl', e.target.value)}
          />
          <p className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>{t('trailerHint')}</p>
          <VideoUploadButton onUploaded={(url) => set('trailerVideoUrl', url)} />
        </CardContent>
      </Card>

      {enabledCapabilities.has('journal') && (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('journalReminderTitle')}</CardTitle>
          <CardDescription>{t('journalReminderDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium" style={{ color: 'var(--theme-text)' }}>{t('journalReminderToggle')}</p>
            <Switch checked={form.journalReminders ?? false} onCheckedChange={v => set('journalReminders', v)} />
          </div>
          {form.journalReminders && (
            <div className="flex items-center gap-3">
              <label htmlFor="journal-reminder-time" className="text-sm" style={{ color: 'var(--theme-text-muted)' }}>{t('journalReminderTime')}</label>
              <Input id="journal-reminder-time" type="time" className="w-32" value={form.journalReminderTime ?? '16:30'} onChange={e => set('journalReminderTime', e.target.value)} />
            </div>
          )}
        </CardContent>
      </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{ta('title')}</CardTitle>
          <CardDescription>{ta('description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="android-app-enabled">{ta('enable')}</Label>
            <Switch id="android-app-enabled" checked={form.androidAppDownloadEnabled ?? false}
              onCheckedChange={value => set('androidAppDownloadEnabled', value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="android-app-url">{ta('url')}</Label>
            <Input id="android-app-url" type="url" maxLength={2048}
              placeholder="https://downloads.example.com/community.apk"
              value={form.androidAppDownloadUrl ?? ''}
              onChange={event => set('androidAppDownloadUrl', event.target.value)}
              aria-invalid={invalidAppDownload} aria-describedby="android-app-url-help" />
            <p id="android-app-url-help" className="text-xs" style={{ color: 'var(--theme-text-muted)' }}>
              {invalidAppDownload ? ta('invalidUrl') : ta('hint')}
            </p>
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button onClick={() => save.mutate()} disabled={save.isPending || invalidAppDownload} className="flex items-center gap-2">
          {save.isPending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          {t('save')}
        </Button>
      </div>
    </div>
  );
}
