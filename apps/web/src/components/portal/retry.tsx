'use client';

import { Icon } from '@/components/icons';
import { Button } from '@/components/ui';

/**
 * The standard retry affordance for a failed fetch (DESIGN-SYSTEM §7: errors
 * surface inline, near the content that failed). Composed from primitives so
 * every portal offers the same quiet recovery action.
 */
export function RetryButton({ onClick, loading }: { onClick: () => void; loading?: boolean }) {
  return (
    <Button variant="secondary" size="sm" loading={loading} onClick={onClick}>
      <Icon name="refresh" className="h-3.5 w-3.5" />
      Try again
    </Button>
  );
}
