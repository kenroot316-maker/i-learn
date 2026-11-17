'use client';

import type { ReactNode } from 'react';
import { AppShell } from '@/components/portal/shell';
import { Spinner } from '@/components/ui';
import { SessionProvider, useRequireRole } from '@/lib/session';
import { ADMIN_ROLES } from '@/components/admin/shared';

/**
 * /admin portal layout — session resolution + role gate + portal chrome.
 * Roles: SUPER_ADMIN, CAMPUS_ADMIN, HR_OFFICER (see ADMIN_ROLES).
 */

function AdminGate({ children }: { children: ReactNode }) {
  const { ready } = useRequireRole(ADMIN_ROLES);
  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center text-ink-3">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  return <AppShell portal="admin">{children}</AppShell>;
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <AdminGate>{children}</AdminGate>
    </SessionProvider>
  );
}
