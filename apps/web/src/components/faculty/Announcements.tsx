'use client';

import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/portal/shell';
import { Badge, Card, EmptyState, ErrorNote, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import {
  announcementDisplayTitle,
  formatDate,
  isSuspensionAnnouncementTitle,
} from '@/lib/format';
import { ROLE_LABELS } from '@aass/shared';
import type { AnnouncementRow } from '@/components/registrar/types';

function audienceLabel(audience: string[]): string {
  if (audience.includes('ALL')) return 'Everyone';
  return audience.map((key) => (ROLE_LABELS as Record<string, string>)[key] ?? key).join(', ');
}

/** /faculty/announcements — the notices a teacher receives. Read-only. */
export function Announcements() {
  const [items, setItems] = useState<AnnouncementRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await api<AnnouncementRow[]>('/announcements?limit=50');
        if (!cancelled) setItems(rows);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      <PageHeader
        title="Announcements"
        sub="Campus and network notices your account receives"
      />

      {error && (
        <div className="mb-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {items === null ? (
        <div className="space-y-4 rounded-2xl border border-hairline bg-white p-5">
          {[0, 1, 2].map((key) => (
            <div key={key} className="space-y-2.5">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-2/3" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon="megaphone"
            title="No announcements yet"
            body="Campus and network notices appear here as soon as they are published."
          />
        </Card>
      ) : (
        <div className="divide-y divide-hairline overflow-hidden rounded-2xl border border-hairline bg-white">
          {items.map((item) => (
            <article key={item.id} className="px-5 py-4">
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-[15px] font-semibold tracking-tight text-ink">
                  {announcementDisplayTitle(item.title)}
                </h3>
                <div className="flex shrink-0 items-center gap-2">
                  {isSuspensionAnnouncementTitle(item.title) && (
                    <Badge tone="amber">Suspension</Badge>
                  )}
                  {item.pinned && <Badge tone="blue">Pinned</Badge>}
                  {item.scope === 'network' ? (
                    <Badge tone="gray">All campuses</Badge>
                  ) : (
                    <Badge tone="purple">This campus</Badge>
                  )}
                </div>
              </div>
              <p className="mt-1.5 text-[14px] leading-relaxed whitespace-pre-line text-ink-2">
                {item.body}
              </p>
              <p className="mt-2 text-[12px] text-ink-3">
                {item.authorName} · {formatDate(item.publishedAt)} · {audienceLabel(item.audience)}
              </p>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
