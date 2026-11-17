import type { Metadata } from 'next';
import Link from 'next/link';
import { Card } from '@/components/ui';

/**
 * 404 — quiet and helpful, same standalone-card composition as /sign-in.
 * Links home + sign-in; no alarm styling, no decoration (§9.8).
 */
export const metadata: Metadata = {
  title: 'Page not found — I-LEARN',
};

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-surface px-6 py-12">
      <Card className="w-full max-w-md p-6 shadow-apple">
        <p className="text-[12px] font-medium tracking-[0.08em] text-ink-3 uppercase">
          Error 404
        </p>
        <h1 className="mt-1.5 text-[28px] font-semibold tracking-tight text-ink">Page not found</h1>
        <p className="mt-2 text-[15px] text-ink-2">
          The page you&rsquo;re looking for doesn&rsquo;t exist or may have been moved.
        </p>
        <div className="mt-6 flex items-center gap-4">
          <Link
            href="/"
            className="inline-flex h-10 select-none items-center justify-center whitespace-nowrap rounded-apple bg-ink px-4 text-sm font-medium text-white transition-colors duration-apple ease-apple hover:bg-black active:bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
          >
            Go home
          </Link>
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
