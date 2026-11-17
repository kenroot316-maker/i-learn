'use client';

import type { ReactNode } from 'react';
import { AppShell } from '@/components/portal/shell';
import { SessionProvider, useRequireRole } from '@/lib/session';

/** STUDENT portal chrome. Session bootstrap + role gate live here. */
function StudentGate({ children }: { children: ReactNode }) {
  const { ready } = useRequireRole(['STUDENT']);
  return <AppShell portal="student">{ready ? children : null}</AppShell>;
}

export default function StudentLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <StudentGate>{children}</StudentGate>
    </SessionProvider>
  );
}
