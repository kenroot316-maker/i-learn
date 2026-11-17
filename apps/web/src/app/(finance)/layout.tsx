'use client';

import type { ReactNode } from 'react';
import { AppShell } from '@/components/portal/shell';
import { SessionProvider, useRequireRole } from '@/lib/session';

/** FINANCE OFFICE portal chrome. Session bootstrap + role gate live here. */
function FinanceGate({ children }: { children: ReactNode }) {
  const { ready } = useRequireRole(['ACCOUNTING', 'SUPER_ADMIN']);
  return <AppShell portal="finance">{ready ? children : null}</AppShell>;
}

export default function FinanceLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <FinanceGate>{children}</FinanceGate>
    </SessionProvider>
  );
}
