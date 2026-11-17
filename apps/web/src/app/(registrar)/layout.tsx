'use client';

import type { ReactNode } from 'react';
import { AppShell } from '@/components/portal/shell';
import { Spinner } from '@/components/ui';
import { SessionProvider, useRequireRole } from '@/lib/session';
import { REGISTRAR_ROLES } from '@/components/registrar/types';

/**
 * /registrar portal layout — session resolution + role gate + portal chrome.
 * Roles: REGISTRAR, PRINCIPAL, DEAN (see REGISTRAR_ROLES).
 */

function RegistrarGate({ children }: { children: ReactNode }) {
  const { ready } = useRequireRole(REGISTRAR_ROLES);
  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center text-ink-3">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  return <AppShell portal="registrar">{children}</AppShell>;
}

export default function RegistrarLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <RegistrarGate>{children}</RegistrarGate>
    </SessionProvider>
  );
}
