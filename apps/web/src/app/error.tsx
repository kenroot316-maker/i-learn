'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { Button, Card, ErrorNote } from '@/components/ui';

/**
 * Route-segment error boundary. Sits at the root segment, so it catches any
 * page below it and renders inside the root layout (portal chrome unmounts —
 * hence the standalone full-screen composition, same pattern as /sign-in).
 *
 * Tone per DESIGN-SYSTEM.md §9.8: quiet, ink on white, red reserved for the
 * message text (ErrorNote). No alarm styling.
 */
export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // The boundary owns reporting its error; this is intentional, not a stray log.
    console.error(error);
  }, [error]);

  const message = error?.message;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-surface px-6 py-12">
      <Card className="w-full max-w-md p-6 shadow-apple">
        <p className="text-[12px] font-medium tracking-[0.08em] text-ink-3 uppercase">Error</p>
        <h1 className="mt-1.5 text-[28px] font-semibold tracking-tight text-ink">
          Something went wrong
        </h1>
        <p className="mt-2 text-[15px] text-ink-2">
          An unexpected error prevented this page from rendering. Retrying usually resolves it.
        </p>
        {message ? (
          <div className="mt-4">
            <ErrorNote>{message}</ErrorNote>
          </div>
        ) : null}
        <div className="mt-6 flex items-center gap-4">
          <Button onClick={() => reset()}>Try again</Button>
          <Link
            href="/sign-in"
            className="text-[13px] font-medium text-accent transition-opacity hover:opacity-75"
          >
            Go to sign-in
          </Link>
        </div>
      </Card>
    </div>
  );
}
