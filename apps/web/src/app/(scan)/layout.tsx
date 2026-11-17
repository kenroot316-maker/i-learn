'use client';

import type { ReactNode } from 'react';
import { AppShell } from '@/components/portal/shell';
import { Spinner } from '@/components/ui';
import { SessionProvider, useRequireRole, useSession } from '@/lib/session';
import { portalForRole } from '@/lib/portals';

/**
 * The scan station's chrome.
 *
 * Unlike `/vote`, this one **is** role-gated — and deliberately so. A station
 * writes attendance records, and the API admits only staff roles to the scan
 * routes (`ATTENDANCE_SCAN` = admin, registrar, principal, dean, faculty). A
 * learner or parent who reached this page would see a box that answers 403 to
 * every read, which is a worse experience than being told plainly it is not
 * theirs.
 *
 * The gate here mirrors the API's role list rather than replacing it: the same
 * request is refused at the endpoint, and this only decides whether to render a
 * page that cannot work.
 *
 * The shell is the caller's *own* portal (`portalForRole`), not a station-
 * specific one. A registrar who opens a station at the gate should still be able
 * to get back to the registrar's own nav without signing out.
 */

/**
 * Exactly the API's `ATTENDANCE_SCAN` list — same six roles, same order, and
 * deliberately **without** `HR_OFFICER`. Adding a role here that the controller
 * does not admit would render a page whose every read answers 403, which is the
 * mismatch this constant exists to prevent.
 */
const STATION_ROLES = [
  'SUPER_ADMIN',
  'CAMPUS_ADMIN',
  'REGISTRAR',
  'PRINCIPAL',
  'DEAN',
  'FACULTY',
] as const;

function StationGate({ children }: { children: ReactNode }) {
  const { ready } = useRequireRole(STATION_ROLES);
  const { user } = useSession();

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center text-ink-3">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return <AppShell portal={portalForRole(user?.role)}>{children}</AppShell>;
}

export default function ScanLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <StationGate>{children}</StationGate>
    </SessionProvider>
  );
}
