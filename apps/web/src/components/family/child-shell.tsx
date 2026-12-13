'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuthStore } from '@/store/auth.store';
import { backToPicker, childNavItems, childStartPath, isChildPath } from '@/lib/family';

/**
 * The frame for a managed child profile (#113): who is active, the plugins
 * that opted in for children, and "switch profile". No member directory,
 * messages, search, notifications or settings: the API refuses them anyway.
 */
export function ChildShell({ children }: { children: React.ReactNode }) {
  const t = useTranslations('family');
  const tAll = useTranslations();
  const pathname = usePathname();
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const allowed = isChildPath(pathname);

  useEffect(() => {
    if (!allowed) router.replace(childStartPath());
  }, [allowed, router]);

  return (
    <div className="min-h-screen" style={{ background: 'var(--theme-background)' }}>
      <header
        className="fixed top-0 inset-x-0 z-30 h-16 flex items-center gap-4 px-4"
        style={{ background: 'var(--theme-surface)', borderBottom: '1px solid var(--theme-border)' }}
      >
        <div className="flex items-center gap-2" data-testid="active-profile">
          {user?.avatarUrl && <img src={user.avatarUrl} alt="" className="w-9 h-9" />}
          <span className="font-semibold" style={{ color: 'var(--theme-text)' }}>{user?.name}</span>
        </div>
        <nav className="flex-1 flex gap-3" aria-label={t('childNav')}>
          {childNavItems().map((item) => (
            <Link key={item.href} href={item.href} className="text-sm px-2 py-1 rounded-md" style={{ color: 'var(--theme-text)' }}>
              {tAll(item.messageKey)}
            </Link>
          ))}
        </nav>
        <Button variant="ghost" onClick={() => backToPicker()}>
          <Users size={16} className="mr-2" /> {t('switchProfile')}
        </Button>
      </header>
      <main className="pt-16 min-h-screen">
        <div className="p-4 lg:p-6">{allowed ? children : null}</div>
      </main>
    </div>
  );
}
