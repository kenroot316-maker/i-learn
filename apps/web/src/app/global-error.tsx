'use client';

import { useEffect } from 'react';
import './globals.css';

/**
 * Root-level error boundary. Fires when the root layout itself fails, so it
 * must render its own <html> and <body> — there is no shell above it.
 * Deliberately minimal: quiet heading, safe message, one recovery action.
 */
export default function GlobalError({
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

  return (
    <html lang="en">
      <body className="min-h-screen bg-white font-sans text-ink antialiased">
        <div className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
          <p className="text-[12px] font-medium tracking-[0.08em] text-ink-3 uppercase">Error</p>
          <h1 className="mt-1.5 text-[28px] font-semibold tracking-tight">Something went wrong</h1>
          <p className="mt-2 max-w-md text-[15px] text-ink-2">
            A critical error occurred. Retrying usually resolves it.
          </p>
          {error?.message ? (
            <p className="mt-4 max-w-md text-[13px] text-ink-3">{error.message}</p>
          ) : null}
          <button
            type="button"
            onClick={() => reset()}
            className="mt-8 inline-flex h-10 select-none items-center justify-center rounded-apple bg-ink px-4 text-sm font-medium text-white transition-colors duration-apple ease-apple hover:bg-black active:bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
