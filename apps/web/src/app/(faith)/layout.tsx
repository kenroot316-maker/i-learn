'use client';

import type { ReactNode } from 'react';
import { AppShell } from '@/components/portal/shell';
import { SessionProvider, useRequireRole } from '@/lib/session';

/** FAITH FORMATION portal chrome. Session bootstrap + role gate live here. */
function FaithGate({ children }: { children: ReactNode }) {
  const { ready } = useRequireRole(['FFC', 'SUPER_ADMIN', 'CAMPUS_ADMIN']);
  return <AppShell portal="faith">{ready ? children : null}</AppShell>;
}

export default function FaithLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <FaithGate>{children}</FaithGate>
    </SessionProvider>
  );
}
