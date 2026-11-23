'use client';

import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { RetryButton } from '@/components/portal/retry';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  IconButton,
  Input,
  Menu,
  Modal,
  Skeleton,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import { AnnouncementComposerModal } from '@/components/admin/announcement-composer';
import { audienceLabel, type AnnouncementRow } from '@/components/admin/shared';

/** /admin/announcements — compose + publish, network-wide or campus-scoped. */
export default function AnnouncementsPage() {
  const { user, campuses, activeCampus } = useSession();
  const canCompose = user?.role === 'SUPER_ADMIN' || user?.role === 'CAMPUS_ADMIN';

  const [announcements, setAnnouncements] = useState<AnnouncementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<AnnouncementRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    setLoading(true);
    setError(null);
    let cancelled = false;
    (async () => {
      try {
        const rows = await api<AnnouncementRow[]>('/announcements?limit=100');
        if (!cancelled) setAnnouncements(rows);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return announcements;
    return announcements.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.body.toLowerCase().includes(q) ||
        a.authorName.toLowerCase().includes(q),
    );
  }, [announcements, query]);

  const canDelete = (a: AnnouncementRow) =>
    user?.role === 'SUPER_ADMIN' || user?.role === 'CAMPUS_ADMIN' || a.authorName === user?.name;

  async function remove(row: AnnouncementRow) {
    setBusyId(row.id);
    setActionError(null);
    try {
      await api<{ ok: boolean }>(`/announcements/${row.id}`, { method: 'DELETE' });
      setAnnouncements((prev) => prev.filter((a) => a.id !== row.id));
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Announcements"
        sub="Network-wide and campus-scoped notices, targeted by role."
        actions={
          canCompose ? (
            <Button onClick={() => setComposerOpen(true)}>
              <Icon name="plus" className="h-4 w-4" />
              New announcement
            </Button>
          ) : undefined
        }
      />

      {error && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{error}</ErrorNote>
          <RetryButton onClick={() => setReloadKey((key) => key + 1)} loading={loading} />
        </div>
      )}
      {actionError && (
        <div className="mb-6">
          <ErrorNote>{actionError}</ErrorNote>
        </div>
      )}

      <div className="mb-4 flex items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Icon
            name="search"
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search title, body, or author"
            className="pl-9"
          />
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-72 rounded-2xl" />
      ) : error ? null : filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon="megaphone"
            title={query ? 'No matching announcements' : 'No announcements yet'}
            body={
              query
                ? 'Try a different search term.'
                : 'Publish a notice to the network or a campus to get started.'
            }
            action={
              query ? (
                <Button variant="secondary" onClick={() => setQuery('')}>
                  Clear search
                </Button>
              ) : canCompose ? (
                <Button onClick={() => setComposerOpen(true)}>
                  <Icon name="plus" className="h-4 w-4" />
                  New announcement
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <Card className="divide-y divide-hairline">
          {filtered.map((a) => (
            <div key={a.id} className="flex items-start gap-4 px-5 py-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[15px] font-semibold tracking-tight text-ink">{a.title}</h3>
                  {a.pinned && <Badge tone="amber">Pinned</Badge>}
                  <Badge tone={a.scope === 'network' ? 'blue' : 'gray'}>
                    {a.scope === 'network' ? 'All campuses' : 'Campus'}
                  </Badge>
                  <Badge tone="gray">{audienceLabel(a.audience)}</Badge>
                </div>
                <p className="mt-1.5 line-clamp-2 text-[14px] text-ink-2">{a.body}</p>
                <p className="mt-1.5 text-[12px] text-ink-3">
                  {a.authorName} · {formatDateTime(a.publishedAt)}
                </p>
              </div>
              {canDelete(a) && (
                <Menu
                  items={[
                    {
                      label: 'Delete announcement',
                      icon: 'trash',
                      danger: true,
                      onSelect: () => setConfirmTarget(a),
                    },
                  ]}
                >
                  <IconButton
                    icon="ellipsis"
                    label="Announcement actions"
                    disabled={busyId === a.id}
                  />
                </Menu>
              )}
            </div>
          ))}
        </Card>
      )}

      <AnnouncementComposerModal
        open={composerOpen}
        onClose={() => setComposerOpen(false)}
        onPublished={(row) => setAnnouncements((prev) => [row, ...prev])}
        campuses={campuses.map((c) => ({ id: c.id, name: c.name }))}
        callerRole={user?.role ?? ''}
        activeCampusId={activeCampus?.id ?? user?.campusId ?? null}
      />

      <Modal
        open={!!confirmTarget}
        onClose={() => setConfirmTarget(null)}
        title="Delete announcement?"
        sub={confirmTarget?.title}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={busyId === confirmTarget?.id}
              onClick={async () => {
                if (confirmTarget) {
                  await remove(confirmTarget);
                  setConfirmTarget(null);
                }
              }}
            >
              Delete
            </Button>
          </>
        }
      >
        <p className="text-[14px] text-ink-2">
          This permanently removes the announcement. Readers will no longer see it in any portal.
        </p>
      </Modal>
    </>
  );
}
