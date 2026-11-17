'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Card, EmptyState, ErrorNote, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import {
  announcementDisplayTitle,
  formatDate,
  isSuspensionAnnouncementTitle,
} from '@/lib/format';
import { RetryButton } from '@/components/portal/retry';
import type { Announcement } from '@/components/student/portal-types';

function FeedSkeleton() {
  return (
    <div className="space-y-4 rounded-2xl border border-hairline bg-white p-5">
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-2.5">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      ))}
    </div>
  );
}

/**
 * Campus + network announcements for the signed-in user (audience-filtered by
 * the API). Shared by the student and parent portals.
 */
export function AnnouncementFeed({ limit, emptyBody }: { limit?: number; emptyBody?: string }) {
  const [items, setItems] = useState<Announcement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const rows = await api<Announcement[]>('/announcements?limit=50');
      setItems(limit ? rows.slice(0, limit) : rows);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [limit]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <Card className="p-5">
        <ErrorNote>{error}</ErrorNote>
        <div className="mt-3">
          <RetryButton onClick={() => void load()} loading={busy} />
        </div>
      </Card>
    );
  }
  if (!items) return <FeedSkeleton />;
  if (!items.length) {
    return (
      <Card>
        <EmptyState
          icon="megaphone"
          title="No announcements yet"
          body={emptyBody ?? 'Campus and network announcements will appear here once published.'}
        />
      </Card>
    );
  }

  return (
    <div className="divide-y divide-hairline overflow-hidden rounded-2xl border border-hairline bg-white">
      {items.map((a) => (
        <article key={a.id} className="px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <h3 className="text-[15px] font-semibold tracking-tight text-ink">
              {announcementDisplayTitle(a.title)}
            </h3>
            <div className="flex shrink-0 items-center gap-2">
              {isSuspensionAnnouncementTitle(a.title) && (
                <Badge tone="amber">Suspension</Badge>
              )}
              {a.pinned && <Badge tone="blue">Pinned</Badge>}
              {a.scope === 'network' && <Badge tone="gray">All campuses</Badge>}
            </div>
          </div>
          <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2 whitespace-pre-line">{a.body}</p>
          <p className="mt-2 text-[12px] text-ink-3">
            {a.authorName} · {formatDate(a.publishedAt)}
          </p>
        </article>
      ))}
    </div>
  );
}
