import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/**
 * Per-campus enroll pages share the group chrome; the metadata is set on the
 * page itself once the campus is known (client-side), so this layout only
 * carries the group-level description.
 */
export const metadata: Metadata = {
  title: 'Enroll at a campus — I-LEARN',
};

export default function CampusEnrollLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
