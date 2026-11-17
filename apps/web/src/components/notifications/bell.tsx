'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { cn } from '@/components/ui';
import { useNotificationPoll } from '@/hooks/use-notifications';
import { api } from '@/lib/api';
import { PORTAL_NAV, type PortalKey } from '@/lib/portals';
import { notificationIcon, timeAgo, type NotificationListPayload, type NotificationView } from './shared';

/**
 * The header notifications bell (task 1-d) — the real inbox, replacing the
 * old "you're all caught up" placeholder.
 *
 * One poll every 30 s of GET /notifications?limit=8 supplies BOTH the unread
 * badge and the dropdown's newest rows; useNotificationPoll (apps/web/src/hooks,
 * a sibling of the vote boards' usePoll) already drops overlapping ticks, pauses
 * while the tab is hidden and keeps the last good payload on a transient
 * error — exactly the behaviour an ambient bell wants, so there is no bespoke
 * setInterval here.
 *
 * Row click = mark read, then navigate to the row's in-app deep link (or the
 * full inbox page when there is none). A failed mark never blocks navigation:
 * reading the destination IS reading the notice.
 */

const POLL_MS = 30_000;
const DROPDOWN_ROWS = 8;

export function NotificationsBell({ portal }: { portal: PortalKey }) {
  const [open, setOpen] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();

  const { data, error, refresh } = useNotificationPoll<NotificationListPayload>(
    '/notifications?limit=8',
    POLL_MS,
  );
  const items = data?.items ?? [];
  const unreadCount = data?.unreadCount ?? 0;

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // The portal's own announcements page, when it has one (faith has none) —
  // kept as a secondary shortcut under the inbox link.
  const announcementsHref =
    PORTAL_NAV[portal].flatMap((s) => s.items).find((i) => i.href.endsWith('/announcements'))
      ?.href ?? null;

  async function openNotification(n: NotificationView) {
    setOpen(false);
    if (!n.readAt) {
      // Fire-and-forget: navigation must not wait on (or be blocked by) the write.
      void api(`/notifications/${n.id}/read`, { method: 'POST' })
        .then(() => refresh())
        .catch(() => undefined);
    }
    router.push(n.link ?? '/notifications');
  }

  async function markAllRead() {
    setMarkingAll(true);
    try {
      await api('/notifications/read-all', { method: 'POST' });
      refresh();
    } catch {
      // Stale badge beats a broken dropdown; the next poll self-corrects.
    } finally {
      setMarkingAll(false);
    }
  }

  return (
    <div ref={ref} className="relative">
      <button
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'relative inline-flex h-9 w-9 items-center justify-center rounded-apple text-ink-2 transition-colors',
          'hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1',
        )}
      >
        <Icon name="bell" className="h-[18px] w-[18px]" />
        {unreadCount > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-none text-white"
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-1.5 w-80 max-w-[calc(100vw-2rem)] animate-fade-rise overflow-hidden rounded-xl border border-hairline bg-white shadow-apple-lg">
          <div className="flex items-center justify-between border-b border-hairline py-2 pr-1.5 pl-4">
            <p className="text-sm font-semibold text-ink">
              Notifications
              {unreadCount > 0 && (
                <span className="ml-2 text-[12px] font-normal text-ink-3">
                  {unreadCount} unread
                </span>
              )}
            </p>
            {unreadCount > 0 && (
              <button
                onClick={() => void markAllRead()}
                disabled={markingAll}
                className="inline-flex h-9 items-center rounded-lg px-2.5 text-[12px] font-medium text-accent transition-colors hover:bg-surface disabled:opacity-40"
              >
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-[380px] overflow-y-auto p-1.5">
            {items.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <Icon name="inbox" className="mx-auto h-5 w-5 text-ink-3" />
                <p className="mt-2 text-[13px] font-medium text-ink">
                  {error && !data ? 'Notifications are unavailable right now' : 'You’re all caught up'}
                </p>
                <p className="mt-0.5 text-[12px] text-ink-3">
                  No unread notices. Campus announcements live on their own page.
                </p>
                {announcementsHref && (
                  <Link
                    href={announcementsHref}
                    onClick={() => setOpen(false)}
                    className="mt-2 inline-flex min-h-[36px] items-center text-[13px] font-medium text-accent transition-opacity hover:opacity-75"
                  >
                    View announcements
                  </Link>
                )}
              </div>
            ) : (
              items.map((n) => (
                <button
                  key={n.id}
                  onClick={() => void openNotification(n)}
                  className={cn(
                    'flex min-h-[52px] w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-surface',
                    !n.readAt && 'bg-accent/5 hover:bg-accent/10',
                  )}
                >
                  <Icon
                    name={notificationIcon(n.type)}
                    className={cn('mt-0.5 h-4 w-4 shrink-0', n.readAt ? 'text-ink-3' : 'text-accent')}
                  />
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        'block truncate text-[13px]',
                        n.readAt ? 'text-ink-2' : 'font-medium text-ink',
                      )}
                    >
                      {n.title}
                    </span>
                    {n.body && (
                      <span className="mt-0.5 line-clamp-2 block text-[12px] leading-snug text-ink-3">
                        {n.body}
                      </span>
                    )}
                    <span className="mt-0.5 block text-[11px] text-ink-3">{timeAgo(n.createdAt)}</span>
                  </span>
                  {!n.readAt && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent" />}
                </button>
              ))
            )}
          </div>

          <div className="border-t border-hairline p-1.5">
            <Link
              href="/notifications"
              onClick={() => setOpen(false)}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg text-[13px] font-medium text-accent transition-colors hover:bg-surface"
            >
              View all notifications
              <Icon name="arrowRight" className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
