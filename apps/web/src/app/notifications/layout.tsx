'use client';

import type { ReactNode } from 'react';
import { AppShell } from '@/components/portal/shell';
import { Spinner } from '@/components/ui';
import { SessionProvider, useSession } from '@/lib/session';
import { portalForRole } from '@/lib/portals';
import { NotificationsPageView } from '@/components/notifications/NotificationsPageView';

/**
 * /notifications is reachable from every portal by every role (the header bell
 * links here), so — like /account — it cannot live in any one portal's route
 * group. It wears whichever shell the signed-in user's role belongs to, and
 * unauthenticated visitors are bounced to /sign-in by the session bootstrap.
 */
function NotificationsGate({ children }: { children: ReactNode }) {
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

export default function NotificationsLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <NotificationsGate>{children}</NotificationsGate>
    </SessionProvider>
  );
}
