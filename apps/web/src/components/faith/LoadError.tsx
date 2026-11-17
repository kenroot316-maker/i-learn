'use client';

import { Button, ErrorNote } from '@/components/ui';

/**
 * A load failure with its way out.
 *
 * Every M11 page reads its whole body from one GET, so when that GET fails the
 * page has nothing else to say — the least a dead screen can offer is the retry
 * it was loaded with. Rendered in place of (not under) the skeleton, and never
 * for a mutation error, which stays inline near its own control.
 */
export function LoadError({
  message,
  onRetry,
}: {
  message: string | null;
  onRetry: () => void;
}) {
  if (!message) return null;
  return (
    <div className="mb-6 space-y-3">
      <ErrorNote>{message}</ErrorNote>
      <div>
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </div>
  );
}
