'use client';

import type { ReactNode } from 'react';
import { AppShell } from '@/components/portal/shell';
import { SessionProvider, useRequireRole } from '@/lib/session';

/** PARENT portal chrome. Session bootstrap + role gate live here. */
function ParentGate({ children }: { children: ReactNode }) {
  const { ready } = useRequireRole(['PARENT']);
  return <AppShell portal="parent">{ready ? children : null}</AppShell>;
}

export default function ParentLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <ParentGate>{children}</ParentGate>
    </SessionProvider>
  );
}
