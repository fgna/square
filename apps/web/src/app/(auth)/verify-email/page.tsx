'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';

// The account is created on an explicit click, not on page load, so mail
// scanners that prefetch links cannot use up the single-use token.
function VerifyForm() {
  const t = useTranslations('auth');
  const token = useSearchParams().get('token');
  const { verifyRegistration, verifyRegistrationLoading, verifyRegistrationError } = useAuth();
  const [started, setStarted] = useState(false);
  const status = (verifyRegistrationError as { response?: { status?: number } } | null)?.response?.status;
  const submit = async () => {
    if (!token) return;
    setStarted(true);
    try {
      await verifyRegistration(token);
    } catch {
      // shown from the mutation error
    }
  };
  return (
    <div className="glass rounded-2xl p-8" style={{ border: '1px solid var(--theme-border)' }}>
      <h2 className="text-xl font-semibold mb-6">{t('verifyEmailTitle')}</h2>
      {!token ? <p role="alert">{t('verifyEmailInvalid')}</p> : (
        <div className="space-y-4">
          {started && verifyRegistrationError && (
            <p role="alert">{status === 400 || status === 403 ? t('verifyEmailInvalid') : t('verifyEmailError')}</p>
          )}
          <Button type="button" onClick={submit} disabled={verifyRegistrationLoading} className="w-full">{t('verifyEmailButton')}</Button>
        </div>
      )}
      <p className="mt-4 text-center text-sm"><Link href="/login" className="hover:underline">{t('backToLogin')}</Link></p>
    </div>
  );
}

export default function VerifyEmailPage() {
  return <Suspense><VerifyForm /></Suspense>;
}
