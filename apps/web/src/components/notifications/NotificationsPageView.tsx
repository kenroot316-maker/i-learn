'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { Badge, Button, Card, EmptyState, ErrorNote, Spinner, Tabs } from '@/components/ui';
import { api } from '@/lib/api';
import { cn } from '@/components/ui';
import { PushNotificationsCard } from './PushNotificationsCard';
import {
  notificationIcon,
  timeAgo,
  type NotificationListPayload,
  type NotificationView,
} from './shared';

/**
 * The full notification inbox at /notifications (task 1-d) — every signed-in
 * role lands here from the header bell. Read endpoints are strictly per-user
 * (the API pins the JWT subject), so this page never has to reason about roles.
 *
 * The list is paged by hand ("Load more", 20 at a time) rather than usePoll:
 * marking rows read mutates local state, and a background poll re-rendering
 * the list under the cursor reads as rows jumping. Unread count stays honest
 * via the payload's unreadCount, which is window-independent.
 */

const PAGE_SIZE = 20;

type InboxTab = 'all' | 'unread';

export function NotificationsPageView() {
  const router = useRouter();
  const [items, setItems] = useState<NotificationView[]>([]);
  const [total, setTotal] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const [tab, setTab] = useState<InboxTab>('all');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const loadFirstPage = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const unreadOnly = tab === 'unread' ? '&unreadOnly=true' : '';
      const payload = await api<NotificationListPayload>(
        `/notifications?limit=${PAGE_SIZE}&offset=0${unreadOnly}`,
      );
      setItems(payload.items);
      setTotal(payload.total);
      setUnreadCount(payload.unreadCount);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    void loadFirstPage();
  }, [loadFirstPage, nonce]);

  async function loadMore() {
    setLoadingMore(true);
    setError(null);
    try {
      const unreadOnly = tab === 'unread' ? '&unreadOnly=true' : '';
      const payload = await api<NotificationListPayload>(
        `/notifications?limit=${PAGE_SIZE}&offset=${items.length}${unreadOnly}`,
      );
      setItems((prev) => [...prev, ...payload.items]);
      setTotal(payload.total);
      setUnreadCount(payload.unreadCount);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }

  async function openNotification(n: NotificationView) {
    if (!n.readAt) {
      // Optimistic: the row dims at once; a failed mark reverts on reload.
      setItems((prev) =>
        n.link ? prev : prev.map((row) => (row.id === n.id ? { ...row, readAt: new Date().toISOString() } : row)),
      );
      setUnreadCount((c) => Math.max(0, c - 1));
      try {
        await api(`/notifications/${n.id}/read`, { method: 'POST' });
      } catch {
        setNonce((v) => v + 1);
      }
    }
    if (n.link) router.push(n.link);
  }

  async function markAllRead() {
    setMarkingAll(true);
    setError(null);
    try {
      await api('/notifications/read-all', { method: 'POST' });
      setNonce((v) => v + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setMarkingAll(false);
    }
  }

  const hasMore = items.length < total;

  return (
    <div>
      <PageHeader
        title="Notifications"
        sub="Your inbox — excuse decisions, grades, payments, and campus announcements"
        actions={
          <>
            <Tabs<InboxTab>
              tabs={[
                { value: 'all', label: 'All' },
                { value: 'unread', label: unreadCount > 0 ? `Unread (${unreadCount})` : 'Unread' },
              ]}
              value={tab}
              onChange={setTab}
            />
            <Button
              variant="secondary"
              size="sm"
              loading={markingAll}
              disabled={unreadCount === 0}
              onClick={() => void markAllRead()}
            >
              <Icon name="checkCircle" className="h-4 w-4" />
              Mark all read
            </Button>
          </>
        }
      />

      <PushNotificationsCard />

      {error && (
        <div className="mb-4 space-y-3">
          <ErrorNote>{error}</ErrorNote>
          <Button variant="secondary" size="sm" onClick={() => setNonce((v) => v + 1)}>
            Try again
          </Button>
        </div>
      )}

      {loading ? (
        <div className="flex min-h-[240px] items-center justify-center text-ink-3">
          <Spinner className="h-6 w-6" />
        </div>
      ) : items.length === 0 && !error ? (
        <Card>
          <EmptyState
            icon="inbox"
            title={tab === 'unread' ? 'No unread notifications' : 'You’re all caught up'}
            body={
              tab === 'unread'
                ? 'Everything in your inbox has been read. Switch to All to look back.'
                : 'Excuse decisions, grade releases, payment receipts, and campus announcements will appear here as they happen.'
            }
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-hairline">
            {items.map((n) => (
              <li key={n.id}>
                <button
                  onClick={() => void openNotification(n)}
                  className={cn(
                    'flex min-h-[64px] w-full items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface/60 sm:px-5',
                    !n.readAt && 'bg-accent/5 hover:bg-accent/10',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
                      n.readAt ? 'bg-surface text-ink-3' : 'bg-accent/10 text-accent',
                    )}
                  >
                    <Icon name={notificationIcon(n.type)} className="h-[18px] w-[18px]" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span
                        className={cn(
                          'text-[14px] leading-snug',
                          n.readAt ? 'text-ink-2' : 'font-medium text-ink',
                        )}
                      >
                        {n.title}
                      </span>
                      {!n.readAt && (
                        <Badge tone="blue">
                          <Icon name="bell" className="mr-1 h-3 w-3" />
                          New
                        </Badge>
                      )}
                    </span>
                    {n.body && (
                      <span className="mt-0.5 block text-[13px] leading-relaxed text-ink-2">
                        {n.body}
                      </span>
                    )}
                    <span className="mt-1 block text-[12px] text-ink-3">{timeAgo(n.createdAt)}</span>
                  </span>
                  {n.link && (
                    <Icon
                      name="chevronRight"
                      className="mt-2.5 hidden h-4 w-4 shrink-0 text-ink-3 sm:block"
                    />
                  )}
                </button>
              </li>
            ))}
          </ul>

          {hasMore && (
            <div className="flex items-center justify-center border-t border-hairline p-3">
              <Button
                variant="secondary"
                size="sm"
                loading={loadingMore}
                onClick={() => void loadMore()}
              >
                Load more
                <span className="text-ink-3">
                  ({items.length} of {total})
                </span>
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
