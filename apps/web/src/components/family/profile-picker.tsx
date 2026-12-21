'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { childStartPath, familyDevice, forgetSession, type PickerState } from '@/lib/family';
import { isChildSession } from '@/lib/api-client';

type Load = { kind: 'loading' } | { kind: 'ready'; state: PickerState } | { kind: 'no-device' } | { kind: 'error' };

const statusOf = (e: unknown) => (e as { response?: { status?: number } })?.response?.status;

/**
 * "Who is learning?" on a family device (#113). Shows names and avatars of
 * the family's active profiles; a parent leaves family mode with the account
 * password.
 */
export function ProfilePicker() {
  const t = useTranslations('family');
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [busy, setBusy] = useState<string | null>(null);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);

  useEffect(() => {
    // Coming back here ends whatever profile was active in this tab.
    if (isChildSession()) forgetSession();
    familyDevice
      .state()
      .then((state) => setLoad({ kind: 'ready', state }))
      .catch((e) => setLoad(statusOf(e) === 401 || statusOf(e) === 404 ? { kind: 'no-device' } : { kind: 'error' }));
  }, []);

  async function pick(id: string) {
    setBusy(id);
    try {
      await familyDevice.select(id);
      // A full load starts the profile with an empty cache.
      window.location.href = childStartPath();
    } catch (e) {
      setBusy(null);
      setLoad(statusOf(e) === 401 ? { kind: 'no-device' } : { kind: 'error' });
    }
  }

  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    setUnlockError(null);
    setBusy('unlock');
    try {
      await familyDevice.unlock(password);
      window.location.href = '/family';
    } catch (err) {
      setBusy(null);
      const status = statusOf(err);
      setUnlockError(status === 429 ? t('unlockLocked') : status === 403 ? t('unlockWrong') : t('unlockFailed'));
    }
  }

  return (
    <main className="min-h-screen flex flex-col items-center justify-center p-6" style={{ background: 'var(--theme-background)', color: 'var(--theme-text)' }}>
      <div className="w-full max-w-2xl space-y-8">
        <h1 className="text-3xl font-bold text-center">{t('pickerTitle')}</h1>

        {load.kind === 'loading' && <p className="text-center" style={{ color: 'var(--theme-text-muted)' }}>{t('loading')}</p>}

        {load.kind === 'no-device' && (
          <div className="text-center space-y-3" role="alert">
            <p>{t('noDevice')}</p>
            <Link href="/login" className="underline">{t('toLogin')}</Link>
          </div>
        )}

        {load.kind === 'error' && <p className="text-center" role="alert">{t('pickerError')}</p>}

        {load.kind === 'ready' && (
          <>
            {load.state.profiles.length === 0 ? (
              <p className="text-center" style={{ color: 'var(--theme-text-muted)' }}>{t('noProfiles')}</p>
            ) : (
              <ul className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                {load.state.profiles.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => pick(p.id)}
                      disabled={busy !== null}
                      className="w-full flex flex-col items-center gap-3 p-5 rounded-2xl transition-transform hover:scale-[1.03] disabled:opacity-60"
                      style={{ background: 'var(--theme-surface)', border: '1px solid var(--theme-border)' }}
                    >
                      {p.avatarUrl && <img src={p.avatarUrl} alt="" className="w-20 h-20" />}
                      <span className="text-lg font-semibold">{p.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex justify-center">
              {!unlockOpen ? (
                <Button id="family-parent" variant="ghost" onClick={() => setUnlockOpen(true)}>
                  <Lock size={16} className="mr-2" /> {t('parentButton')}
                </Button>
              ) : (
                <form onSubmit={unlock} className="w-full max-w-sm space-y-3">
                  <Label htmlFor="family-unlock-password">{t('unlockLabel')}</Label>
                  <Input
                    id="family-unlock-password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  {unlockError && <p role="alert" className="text-sm" style={{ color: 'var(--theme-error, #f87171)' }}>{unlockError}</p>}
                  <div className="flex gap-2">
                    <Button type="submit" disabled={busy !== null || !password}>{t('unlockSubmit')}</Button>
                    <Button type="button" variant="ghost" onClick={() => { setUnlockOpen(false); setPassword(''); setUnlockError(null); }}>{t('cancel')}</Button>
                  </div>
                </form>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
