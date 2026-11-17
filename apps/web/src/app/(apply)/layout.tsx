import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { PublicShell } from './_components/shell';

/**
 * The applicant route group.
 *
 * Deliberately **no `SessionProvider`**. The web app has no `middleware.ts` —
 * public/portal separation is client-side, and every portal layout mounts the
 * session provider, which sends an unauthenticated visitor to `/sign-in`. An
 * applicant has no account, so this group renders the school's public chrome and
 * nothing else. The API enforces the real boundary: the campus is resolved
 * server-side from the campus code, and every applicant read is scoped to one
 * application by that applicant's own tracking code.
 */
export const metadata: Metadata = {
  title: 'Apply to I-LEARN',
  description: 'Start or check an online admission application.',
};

export default function ApplyLayout({ children }: { children: ReactNode }) {
  return <PublicShell>{children}</PublicShell>;
}
