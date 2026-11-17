'use client';

import type { ReactNode } from 'react';
import { AppShell } from '@/components/portal/shell';
import { Spinner } from '@/components/ui';
import { SessionProvider, useSession } from '@/lib/session';
import { portalForRole } from '@/lib/portals';

/**
 * /account is reachable from every portal by every role, so it cannot live in
 * any one portal's route group. It wears whichever shell the signed-in user's
 * role belongs to, so the navigation and the campus chip stay where the user
 * expects them.
 */
function AccountGate({ children }: { children: ReactNode }) {
  const { user, loading } = useSession();

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center text-ink-3">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return <AppShell portal={portalForRole(user.role)}>{children}</AppShell>;
}

export default function AccountLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <AccountGate>{children}</AccountGate>
    </SessionProvider>
  );
}
