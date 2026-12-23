'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { Sidebar } from '@/components/layout/sidebar';
import { Topbar } from '@/components/layout/topbar';
import { CommandPalette } from '@/components/command-palette/command-palette';
import { OnboardingWizard, onboardingAllowedOn } from '@/components/onboarding/onboarding-wizard';
import { useProfileSync } from '@/hooks/use-profile-sync';
import { MediaDock } from '@/components/media/media-dock';
import { useRememberPage } from '@/hooks/use-remember-page';
import { ChildShell } from '@/components/family/child-shell';
import { MemberGate } from '@/components/layout/member-gate';
import { useAuthStore } from '@/store/auth.store';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <MemberGate>
      <DashboardFrame>{children}</DashboardFrame>
    </MemberGate>
  );
}

function DashboardFrame({ children }: { children: React.ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const pathname = usePathname();
  useProfileSync();
  useRememberPage(pathname);
  // #113: a managed child profile gets its own small frame.
  const managed = useAuthStore((s) => s.user?.profile?.managed === true);
  if (managed) return <ChildShell>{children}</ChildShell>;

  return (
    <div className="min-h-screen" style={{ background: 'var(--theme-background)' }}>
      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-[25] bg-black/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <div className="lg:ml-[280px]">
        <Topbar onMenuClick={() => setSidebarOpen(true)} />
        <main className="pt-16 min-h-screen">
          <div className="p-4 lg:p-6">
            {children}
          </div>
          <MediaDock />
        </main>
      </div>
      <CommandPalette />
      {onboardingAllowedOn(pathname) && <OnboardingWizard />}
    </div>
  );
}
