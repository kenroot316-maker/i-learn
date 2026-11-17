'use client';

import type { ReactNode } from 'react';
import { AppShell } from '@/components/portal/shell';
import { Spinner } from '@/components/ui';
import { SessionProvider, useRequireRole } from '@/lib/session';
import { FACULTY_ROLES } from '@/components/faculty/types';

/**
 * /faculty portal layout — session resolution + role gate + portal chrome.
 */

function FacultyGate({ children }: { children: ReactNode }) {
  const { ready } = useRequireRole(FACULTY_ROLES);
  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center text-ink-3">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  return <AppShell portal="faculty">{children}</AppShell>;
}

export default function FacultyLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <FacultyGate>{children}</FacultyGate>
    </SessionProvider>
  );
}
