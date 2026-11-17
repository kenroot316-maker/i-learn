import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * The applicant half's chrome.
 *
 * The header and the footer are the school's existing front door, copied from
 * `app/page.tsx` verbatim — this is not a new product surface with its own
 * identity, it is the same site a family lands on when they search for the
 * school. Only the body changes.
 *
 * Deliberately **not** an `AppShell`: that one assumes a signed-in session with
 * a role and a nav tree. An applicant has no account at all, so mounting
 * `SessionProvider` here would be a promise the page cannot keep.
 */
export function PublicShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <header className="sticky top-0 z-40 border-b border-hairline bg-white">
        <nav className="mx-auto flex h-11 max-w-[1024px] items-center justify-between px-6">
          <Link href="/" className="text-[15px] font-semibold tracking-tight">
            I-LEARN
          </Link>
          <Link
            href="/sign-in"
            className="rounded-full bg-ink px-4 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-black"
          >
            Sign in
          </Link>
        </nav>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-hairline px-6 py-8">
        <div className="mx-auto flex max-w-[1024px] flex-wrap items-center justify-between gap-3 text-[12px] text-ink-3">
          <span>I-LEARN v0.2.0 · Planning package v1.0 (docs/) · Build phases per docs/06</span>
          <Link href="/sign-in" className="font-medium text-accent hover:opacity-75">
            Sign in →
          </Link>
        </div>
      </footer>
    </div>
  );
}

/**
 * The page column.
 *
 * 16px gutters on a phone and nothing wider than the viewport at any width —
 * `w-full max-w-*` and no fixed pixel widths anywhere on this half, so a public
 * form cannot acquire a horizontal scrollbar on the device most families use.
 */
export function ApplyContainer({
  children,
  className,
  width = 'max-w-[720px]',
}: {
  children: ReactNode;
  className?: string;
  width?: string;
}) {
  return (
    <div className={`mx-auto w-full ${width} px-4 py-8 sm:px-6 sm:py-12 ${className ?? ''}`}>
      {children}
    </div>
  );
}

export function ApplyHead({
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
      {eyebrow && (
        <p className="text-[12px] font-semibold tracking-[0.10em] text-accent uppercase">
          {eyebrow}
        </p>
      )}
      <h1 className="mt-1.5 text-[28px] leading-tight font-semibold tracking-tight text-ink text-balance">
        {title}
      </h1>
      {sub && <div className="mt-2 text-[15px] leading-relaxed text-ink-2">{sub}</div>}
      {actions && <div className="mt-5 flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
