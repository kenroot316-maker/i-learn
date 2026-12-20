import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon } from '@/components/icons';

/**
 * The enrollment half's chrome — the sibling of `(apply)/_components/shell.tsx`.
 *
 * Same rules, same reasons: the header and footer are the school's front door
 * (copied in shape from the apply half's PublicShell), and this is deliberately
 * **not** an `AppShell` — that one assumes a signed-in session with a role and a
 * nav tree, and a family shopping for a campus has no account at all. The
 * group's layout therefore mounts no `SessionProvider` either.
 *
 * The footer is `mt-auto` inside a `min-h-screen flex flex-col` root, so it
 * sticks to the bottom of short screens (the enrollment landing on a phone is
 * exactly that) and is pushed down naturally when the content is taller.
 */
export function EnrollShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <header className="sticky top-0 z-40 border-b border-hairline bg-white">
        <nav className="mx-auto flex h-11 max-w-[1024px] items-center justify-between px-4 sm:px-6">
          <Link href="/enroll" className="text-[15px] font-semibold tracking-tight">
            I-LEARN
            <span className="ml-2 hidden text-[12px] font-normal text-ink-3 sm:inline">
              Enrollment
            </span>
          </Link>
          <div className="flex items-center gap-2">
            <Link
              href="/apply"
              className="hidden text-[12px] font-medium text-accent transition-opacity hover:opacity-75 sm:inline"
            >
              Apply with a code
            </Link>
            {/* The applicant's task is checking an application — the primary pill.
                `Sign in` is staff-only and stays small and secondary, so the
                public half does not read as a login portal. */}
            <Link
              href="/apply/status"
              className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-[12px] font-medium whitespace-nowrap text-white transition-colors hover:bg-black"
            >
              <Icon name="search" className="h-3.5 w-3.5" />
              Check an application
            </Link>
            <Link
              href="/sign-in"
              className="rounded-full border border-hairline bg-white px-3 py-1.5 text-[12px] font-medium text-ink-2 transition-colors hover:border-ink/25 hover:text-ink"
            >
              Sign in
            </Link>
          </div>
        </nav>
      </header>

      <main className="flex-1">{children}</main>

      {/* `pb-28 sm:pb-8` clears the campus page's fixed mobile CTA bar (~73px)
          so the footer's links are never covered on a phone. */}
      <footer className="mt-auto border-t border-hairline bg-white px-4 pt-8 pb-28 sm:px-6 sm:pb-8">
        <div className="mx-auto flex max-w-[1024px] flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <span className="text-[12px] text-ink-3">
            I-LEARN · Enrollment made effortless — DepEd-aligned
          </span>
          <div className="flex flex-wrap items-center gap-4 text-[12px] font-medium text-accent">
            <Link href="/enroll" className="hover:opacity-75">
              Campuses
            </Link>
            <Link href="/apply" className="hover:opacity-75">
              Apply with a code
            </Link>
            <Link href="/apply/status" className="hover:opacity-75">
              Check my application
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

/**
 * The page column — same contract as `ApplyContainer`: 16px gutters on a phone,
 * nothing wider than the viewport, no fixed pixel widths anywhere.
 */
export function EnrollContainer({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`mx-auto w-full max-w-[1024px] px-4 py-8 sm:px-6 sm:py-12 ${className ?? ''}`}>
      {children}
    </div>
  );
}

export function EnrollHead({
  eyebrow,
  title,
  sub,
  actions,
}: {
  eyebrow?: string;
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6">
      {/* Canonical eyebrow — one dialect app-wide. */}
      {eyebrow && (
        <p className="text-[12px] font-semibold uppercase tracking-[0.10em] text-accent">
          {eyebrow}
        </p>
      )}
      <h1 className="mt-1.5 text-[28px] leading-tight font-semibold tracking-tight text-ink text-balance">
        {title}
      </h1>
      {sub && <div className="mt-2 max-w-[65ch] text-[15px] leading-relaxed text-ink-2">{sub}</div>}
      {actions && <div className="mt-5 flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
