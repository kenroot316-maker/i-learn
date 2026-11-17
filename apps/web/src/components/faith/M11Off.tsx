'use client';

import { Card, EmptyState } from '@/components/ui';

/**
 * Shown on every Faith Formation screen when the active campus has M11 off.
 * The nav item is hidden automatically (faithOnly) and the API 403s — this is
 * the honest state for a direct navigation or a campus switch, never a papered-
 * over error.
 */
export function M11Off({ campusName }: { campusName?: string | null }) {
  return (
    <Card>
      <EmptyState
        icon="sparkle"
        title="Faith Formation is not enabled for this campus"
        body={`${
          campusName ? `${campusName} does` : 'This campus does'
        } not run Faith Formation. Sacramental records, retreats and service hours are unavailable while it is turned off.`}
        action={
          <p className="text-[13px] text-ink-3">
            A network or campus administrator can turn it on.
          </p>
        }
      />
    </Card>
  );
}
