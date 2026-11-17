'use client';

import type { ReactNode } from 'react';
import { AppShell } from '@/components/portal/shell';
import { SessionProvider, useSession } from '@/lib/session';

/**
 * The election portal's chrome.
 *
 * Deliberately **not** role-gated, unlike every other portal's layout. Who may
 * vote is a property of the election (the sealed roll), not of the role: a
 * faculty election is voted on by FACULTY, a council election by STUDENT, and
 * the same person can be on both. The API decides eligibility per election and
 * answers 404 to anyone else — a role gate here would be a second, weaker guess
 * at the same question, and a wrong one would lock out a legitimate voter.
 *
 * Signed-in is the only requirement, which `SessionProvider` already enforces.
 */
function VoteGate({ children }: { children: ReactNode }) {
  const { user, loading } = useSession();
  return <AppShell portal="vote">{loading ? null : user ? children : null}</AppShell>;
}

export default function VoteLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <VoteGate>{children}</VoteGate>
    </SessionProvider>
  );
}
