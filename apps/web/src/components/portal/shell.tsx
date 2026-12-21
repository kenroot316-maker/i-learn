'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from '@/components/icons';
import { Avatar, cn, IconButton, Spinner } from '@/components/ui';
import { NotificationsBell } from '@/components/notifications/bell';
import { signOut, useSession } from '@/lib/session';
import { usePoll } from '@/components/vote/use-poll';
import { PORTAL_NAME, PORTAL_NAV, roleLabel, type PortalKey } from '@/lib/portals';

/**
 * Portal chrome — top navbar + left sidebar + content area.
 * Every portal layout wraps its pages in <AppShell portal="...">.
 * Contract: docs/agents/DESIGN-SYSTEM.md.
 */

export function AppShell({ portal, children }: { portal: PortalKey; children: ReactNode }) {
  const { user, campuses, activeCampus, setActiveCampus, faithEnabled, hasFeature, loading } =
    useSession();
  const [drawerOpen, setDrawerOpen] = useState(false);

  // While the mobile drawer is open: freeze the page behind it (iOS Safari
  // otherwise lets touch scrolls chain straight through to the body — measured
  // 2026-12-14 on the registrar dashboard: the page scrolled 300px under an open
  // drawer) and let Escape close it. Cleanup restores the previous value.
  useEffect(() => {
    if (!drawerOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [drawerOpen]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-ink-3">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  const sections = PORTAL_NAV[portal]
    .map((section) => ({
      ...section,
      items: section.items.filter(
        (item) =>
          (!item.faithOnly || faithEnabled) &&
          (!item.feature || hasFeature(item.feature)) &&
          // NavItem.roles is a courtesy filter (the API enforces for real), but a
          // link the API 403s must never be shown — it reads as a broken product.
          (!item.roles || (user?.role != null && item.roles.includes(user.role))),
      ),
    }))
    .filter((section) => section.items.length > 0);

  return (
    // `min-h-dvh`, not `min-h-screen`: 100vh overshoots the visible viewport on
    // mobile Safari once the URL bar is in play; dvh tracks it.
    <div className="flex min-h-dvh bg-[#f6f7fb] text-ink">
      {/* Sidebar (desktop) */}
      {/* `h-dvh`, not `h-screen` — same iOS/iPadOS 100vh reasoning as the root. */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-hairline bg-white md:flex">
        <SidebarContent portal={portal} sections={sections} />
      </aside>

      {/* Sidebar (mobile drawer) */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="absolute inset-0 animate-fade-in bg-black/40"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          {/* `flex flex-col` is load-bearing: without it the nav's `flex-1` and
              `overflow-y-auto` are inert, so on Safari-height phones (≈550px of
              visible viewport) the last nav items and the footer fall past the
              bottom edge with NO way to scroll to them — measured 2026-12-14 at
              375×553: "Elections" bottom at 583px, footer at 637px, nav could
              not scroll. `pb-[env(safe-area-inset-bottom)]` keeps the footer
              clear of the home indicator on notched iPhones. */}
          <aside className="absolute inset-y-0 left-0 flex w-[280px] flex-col animate-fade-rise border-r border-hairline bg-white pb-[env(safe-area-inset-bottom)] shadow-apple-lg">
            <SidebarContent
              portal={portal}
              sections={sections}
              onNavigate={() => setDrawerOpen(false)}
              onClose={() => setDrawerOpen(false)}
            />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top navbar */}
        {/* Solid white header — no translucency/blur: crisp paint on low-end
            Android, per the de-blur mandate and DESIGN-SYSTEM §1. */}
        <header className="sticky top-0 z-40 border-b border-hairline bg-white">
          <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
            <button
              aria-label="Open menu"
              className="-ml-1.5 inline-flex h-9 w-9 items-center justify-center rounded-apple text-ink-2 hover:bg-surface md:hidden"
              onClick={() => setDrawerOpen(true)}
            >
              <Icon name="list" className="h-5 w-5" />
            </button>

            <Link href="/" className="flex items-baseline gap-2">
              <span className="text-[15px] font-semibold tracking-tight">I-LEARN</span>
              <span className="hidden text-[12px] text-ink-3 sm:inline">
                {PORTAL_NAME[portal]}
              </span>
            </Link>

            <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
              <CampusChip
                campuses={campuses.map((c) => ({ id: c.id, name: c.name }))}
                activeId={activeCampus?.id ?? null}
                switchable={user?.role === 'SUPER_ADMIN' || user?.role === 'HR_OFFICER'}
                onSelect={setActiveCampus}
              />
              <NotificationsBell portal={portal} />
              <UserMenu />
            </div>
          </div>
        </header>

        {/* Class-suspension (typhoon) notice — full-width amber bar under the
            header, above every portal page. Pushes content down naturally. */}
        <SuspensionBanner />

        {/* Content */}
        <main className="flex-1">
          <div className="mx-auto max-w-[1440px] px-4 py-7 sm:px-8 sm:py-9">{children}</div>
        </main>
      </div>
    </div>
  );
}

function SidebarContent({
  portal,
  sections,
  onNavigate,
  onClose,
}: {
  portal: PortalKey;
  sections: { heading?: string; items: { label: string; href: string; icon: Parameters<typeof Icon>[0]['name'] }[] }[];
  onNavigate?: () => void;
  onClose?: () => void;
}) {
  return (
    <>
      <div className="flex h-14 shrink-0 items-center px-5">
        <span className="text-[15px] font-semibold tracking-tight">I-LEARN</span>
        <span className="ml-2 truncate text-[11px] text-ink-3">{PORTAL_NAME[portal]}</span>
        {/* Close affordance for the mobile drawer — backdrop-tap alone is
            undiscoverable on a phone; the desktop sidebar renders without it. */}
        {onClose && (
          <IconButton
            icon="x"
            label="Close menu"
            className="-mr-1.5 ml-auto"
            onClick={onClose}
          />
        )}
      </div>
      {/* `overscroll-contain`: a fling at the end of the list must not scroll
          the page underneath the drawer (iOS scroll chaining). */}
      <nav className="flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 pt-3 pb-6">
        {sections.map((section, si) => (
          <div key={si}>
            {section.heading && (
              <p className="mb-2 px-3 text-[11px] font-semibold tracking-[0.1em] text-ink-3 uppercase">
                {section.heading}
              </p>
            )}
            <ul className="space-y-0.5">
              {section.items.map((item) => (
                <li key={item.href}>
                  <SidebarLink {...item} onNavigate={onNavigate} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-hairline px-5 py-3">
        <p className="text-[11px] text-ink-3">
          I-LEARN · School operations
        </p>
      </div>
    </>
  );
}

function SidebarLink({
  label,
  href,
  icon,
  onNavigate,
}: {
  label: string;
  href: string;
  icon: Parameters<typeof Icon>[0]['name'];
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(href + '/');
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-10 items-center gap-3 rounded-[10px] px-3 text-sm',
        'transition-colors duration-apple ease-apple',
        active ? 'bg-surface font-semibold text-ink' : 'text-ink-2 hover:bg-surface hover:text-ink',
      )}
    >
      <Icon name={icon} className="h-[18px] w-[18px] shrink-0" />
      <span className="truncate">{label}</span>
    </Link>
  );
}

function CampusChip({
  campuses,
  activeId,
  switchable,
  onSelect,
}: {
  campuses: { id: string; name: string }[];
  activeId: string | null;
  switchable: boolean;
  onSelect: (id: string) => void;
}) {
  const active = campuses.find((c) => c.id === activeId);
  if (!switchable || !active) {
    return (
      <span className="hidden items-center gap-1.5 rounded-full bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-2 sm:inline-flex">
        <Icon name="mapPin" className="h-3.5 w-3.5" />
        <span className="max-w-[180px] truncate">{active?.name ?? 'No campus'}</span>
      </span>
    );
  }
  return (
    <details className="group relative">
      <summary
        className={cn(
          'inline-flex cursor-pointer list-none items-center gap-1.5 rounded-full bg-surface px-3 py-1.5',
          'text-[12px] font-medium text-ink-2 transition-colors hover:text-ink',
        )}
      >
        <Icon name="mapPin" className="h-3.5 w-3.5" />
        <span className="max-w-[180px] truncate">{active.name}</span>
        <Icon name="chevronDown" className="h-3 w-3" />
      </summary>
      <div className="absolute right-0 z-50 mt-1.5 min-w-[240px] animate-fade-rise rounded-xl border border-hairline bg-white p-1.5 shadow-apple-lg">
        {campuses.map((c) => (
          <button
            key={c.id}
            onClick={() => {
              onSelect(c.id);
              (document.activeElement as HTMLElement)?.closest('details')?.removeAttribute('open');
            }}
            className={cn(
              'flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-surface',
              c.id === activeId ? 'font-medium text-ink' : 'text-ink-2',
            )}
          >
            <span className="truncate">{c.name}</span>
            {c.id === activeId && <Icon name="check" className="h-4 w-4 text-accent" />}
          </button>
        ))}
      </div>
    </details>
  );
}

function UserMenu() {
  const { user, activeCampus } = useSession();
  const router = useRouter();
  if (!user) return null;
  return (
    <details className="group relative">
      <summary className="inline-flex cursor-pointer list-none items-center rounded-full transition-opacity hover:opacity-80">
        <Avatar name={user.name ?? user.email} size="sm" />
      </summary>
      <div className="absolute right-0 z-50 mt-1.5 w-64 animate-fade-rise overflow-hidden rounded-xl border border-hairline bg-white shadow-apple-lg">
        <div className="border-b border-hairline px-4 py-3">
          <p className="truncate text-sm font-medium">{user.name ?? user.email}</p>
          <p className="mt-0.5 truncate text-[12px] text-ink-2">{roleLabel(user.role)}</p>
          <p className="mt-0.5 truncate text-[11px] text-ink-3">
            {activeCampus?.name ?? 'All campuses'}
          </p>
        </div>
        <div className="p-1.5">
          <Link
            href="/settings"
            onClick={() =>
              (document.activeElement as HTMLElement)?.closest('details')?.removeAttribute('open')
            }
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-surface"
          >
            <Icon name="gear" className="h-4 w-4" />
            Settings
          </Link>
          <Link
            href="/account"
            onClick={() =>
              (document.activeElement as HTMLElement)?.closest('details')?.removeAttribute('open')
            }
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-surface"
          >
            <Icon name="user" className="h-4 w-4" />
            Profile
          </Link>
          <button
            onClick={() => {
              (document.activeElement as HTMLElement)?.closest('details')?.removeAttribute('open');
              signOut(router);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-surface"
          >
            <Icon name="logout" className="h-4 w-4" />
            Sign out
          </button>
        </div>
      </div>
    </details>
  );
}

/* ---------------------------- Suspension banner ---------------------------- */

/** Shape of GET /announcements/suspension/active — see the API controller. */
interface SuspensionNotice {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  publishedAt: string;
  authorName: string;
  scope: 'network' | 'campus';
  suspensionDate: string | null;
}

/** Dismissals persist per notice id; a NEW notice id auto-clears the old one. */
const SUSPENSION_DISMISS_KEY = 'aass.suspension.dismissed';

/** '2026-10-16' → 'Oct 16, 2026' on the Manila clock (date-only value). */
function formatManilaDay(dateISO: string): string {
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'Asia/Manila',
  }).format(new Date(`${dateISO}T00:00:00+08:00`));
}

/**
 * Campus-wide class-suspension (typhoon) notice bar.
 *
 * Polls GET /announcements/suspension/active every 60 s (an emergency notice is
 * worth a slow cheap check, not a live feed; usePoll already pauses while the
 * tab is hidden). When a notice is in force it renders a full-width amber bar —
 * the design system's warning tokens (warning text + 10%/5% tints + hairline),
 * never arbitrary colors — directly under the header of EVERY portal, pushing
 * content down naturally. Dismissal (×) persists the notice id in localStorage;
 * when a new notice id appears the stale dismissal is dropped so the bar
 * returns. Honest by contract: it says notices appear "in all school portals" —
 * I-LEARN has no SMS/email channel, and this copy never claims one.
 */
function SuspensionBanner() {
  const { data } = usePoll<SuspensionNotice | null>(
    '/announcements/suspension/active',
    60_000,
  );
  const notice = data ?? null;
  // localStorage is not reactive: this counter bumps whenever a dismissal is
  // (re)written so the render-time read below re-evaluates.
  const [, bumpDismissal] = useState(0);

  // Auto-clear a persisted dismissal that belongs to an OLDER notice id — a new
  // suspension must always be announced, dismissed-or-not. (Ignoring a stale id
  // would also hide nothing, but clearing keeps the key honest.)
  useEffect(() => {
    if (typeof window === 'undefined' || !notice) return;
    const stored = window.localStorage.getItem(SUSPENSION_DISMISS_KEY);
    if (stored && stored !== notice.id) {
      window.localStorage.removeItem(SUSPENSION_DISMISS_KEY);
    }
  }, [notice]);

  if (!notice) return null;
  // Render-time read is safe: the banner renders only client-side, after the
  // poll resolves — it never takes part in SSR hydration.
  if (
    typeof window !== 'undefined' &&
    window.localStorage.getItem(SUSPENSION_DISMISS_KEY) === notice.id
  ) {
    return null;
  }

  const dismiss = () => {
    try {
      window.localStorage.setItem(SUSPENSION_DISMISS_KEY, notice.id);
    } catch {
      // Private mode / storage disabled — dismissal lasts this session only.
    }
    bumpDismissal((t) => t + 1);
  };

  const day = notice.suspensionDate ? formatManilaDay(notice.suspensionDate) : null;
  // Body = reason (+ optional levels line) + standardized closing line; the
  // first paragraph is the human message, the closing line stays on record.
  const reason = notice.body.split('\n\n')[0]?.trim();

  return (
    <div role="status" className="border-b border-warning/25 bg-warning/5">
      <div className="mx-auto flex max-w-[1200px] items-start gap-3 px-4 py-3 sm:px-8">
        <Icon name="hourglass" className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold tracking-tight text-ink">
            Classes suspended{day ? ` — ${day}` : ''}
          </p>
          {reason && <p className="mt-0.5 break-words text-[13px] text-ink-2">{reason}</p>}
          <p className="mt-0.5 text-[12px] text-ink-3">
            This notice appears in all school portals.
          </p>
        </div>
        <IconButton
          icon="x"
          label="Dismiss suspension notice"
          className="-ml-1 -mr-1 shrink-0"
          onClick={dismiss}
        />
      </div>
    </div>
  );
}

/* ------------------------------- PageHeader -------------------------------- */

export function PageHeader({
  title,
  sub,
  actions,
}: {
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[28px] font-semibold tracking-tight text-ink">{title}</h1>
        {sub && <p className="mt-1 text-[15px] text-ink-2">{sub}</p>}
      </div>
      {/* `min-w-0 flex-wrap`, not `shrink-0`: this row already wraps, but the action
          group itself did not, so a header with five buttons (measured 493px on
          /faculty/tasks/[id] at a 400px viewport, 2026-10-14) pushed the whole page
          sideways instead of breaking onto a second line. */}
      {actions && <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
