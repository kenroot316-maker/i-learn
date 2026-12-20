import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { EnrollShell } from './_components/shell';

/**
 * The public enrollment route group.
 *
 * Deliberately **no `SessionProvider`** — the same rule the `(apply)` group
 * runs on: the web app has no `middleware.ts`, so public/portal separation is
 * client-side and every portal layout mounts the session provider, which would
 * bounce an unauthenticated visitor to `/sign-in`. A family choosing a campus
 * has no account; this group renders the school's public chrome and nothing
 * else. Everything the pages show comes from the two no-auth
 * `/v1/enrollment/public/*` endpoints.
 */
export const metadata: Metadata = {
  title: 'Enroll — I-LEARN',
  description:
    'Enrollment made effortless — DepEd-aligned. Pick a campus, see what is open, and start an application.',
};

export default function EnrollLayout({ children }: { children: ReactNode }) {
  return <EnrollShell>{children}</EnrollShell>;
}
