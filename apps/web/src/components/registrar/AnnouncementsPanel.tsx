'use client';

import { useCallback, useEffect, useState } from 'react';
import { ROLE_KEYS, ROLE_LABELS } from '@aass/shared';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  Modal,
  Skeleton,
  Textarea,
  Toggle,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import {
  announcementDisplayTitle,
  formatDate,
  isSuspensionAnnouncementTitle,
} from '@/lib/format';
import type { AnnouncementRow } from '@/components/registrar/types';

const AUDIENCE_VALUES: string[] = ['ALL', ...ROLE_KEYS];

function audienceLabel(audience: string[]): string {
  if (audience.includes('ALL')) return 'Everyone';
  return audience
    .map((key) => (ROLE_LABELS as Record<string, string>)[key] ?? key)
    .join(', ');
}

/** /registrar/announcements — the campus feed plus composing for this campus. */
export function AnnouncementsPanel() {
  const { user } = useSession();
  const [items, setItems] = useState<AnnouncementRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [form, setForm] = useState<{ title: string; body: string; audience: string[]; pinned: boolean }>(
    { title: '', body: '', audience: ['ALL'], pinned: false },
  );

  const canWrite =
    user?.role === 'REGISTRAR' || user?.role === 'SUPER_ADMIN' || user?.role === 'CAMPUS_ADMIN';

  const load = useCallback(async () => {
    const rows = await api<AnnouncementRow[]>('/announcements?limit=50');
    setItems(rows);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await api<AnnouncementRow[]>('/announcements?limit=50');
        if (!cancelled) {
          setItems(rows);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  function toggleAudience(key: string) {
    setForm((current) => {
      if (key === 'ALL') return { ...current, audience: current.audience.includes('ALL') ? [] : ['ALL'] };
      const withoutAll = current.audience.filter((value) => value !== 'ALL');
      return {
        ...current,
        audience: withoutAll.includes(key)
          ? withoutAll.filter((value) => value !== key)
          : [...withoutAll, key],
      };
    });
  }

  async function publish() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await api('/academic/announcements', {
        method: 'POST',
        body: JSON.stringify({
          title: form.title.trim(),
          body: form.body.trim(),
          audience: form.audience.length ? form.audience : ['ALL'],
          pinned: form.pinned,
        }),
      });
      await load();
      setComposing(false);
      setForm({ title: '', body: '', audience: ['ALL'], pinned: false });
      setNote('Announcement published to this campus.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Announcements"
        sub="Campus and network notices your account receives"
        actions={
          canWrite ? (
            <Button onClick={() => setComposing(true)}>
              <Icon name="megaphone" className="h-4 w-4" />
              Compose
            </Button>
          ) : undefined
        }
      />

      {error && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{error}</ErrorNote>
          <Button variant="secondary" size="sm" onClick={() => setNonce((n) => n + 1)}>
            <Icon name="refresh" className="h-4 w-4" />
            Retry
          </Button>
        </div>
      )}
      {note && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-success">
          <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{note}</span>
        </div>
      )}

      {!canWrite && (
        <div className="mb-5 rounded-xl border border-hairline bg-surface/60 px-4 py-3 text-[13px] text-ink-2">
          Your role can read announcements. Publishing is done by the registrar or a campus admin.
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
            body={
              canWrite
                ? 'Compose the first notice for this campus — it reaches the roles you choose.'
                : 'Campus and network announcements will appear here once they are published.'
            }
            action={
              canWrite ? (
                <Button onClick={() => setComposing(true)}>
                  <Icon name="megaphone" className="h-4 w-4" />
                  Compose
                </Button>
              ) : undefined
            }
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

      <Modal
        open={composing}
        onClose={() => setComposing(false)}
        title="Compose an announcement"
        sub="Published to this campus. Network-wide notices are sent by a network admin."
        width="max-w-xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setComposing(false)} disabled={busy}>
              Cancel
            </Button>
            <Button
              loading={busy}
              disabled={!form.title.trim() || !form.body.trim() || form.audience.length === 0}
              onClick={publish}
            >
              <Icon name="send" className="h-4 w-4" />
              Publish
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Title" required>
            <Input
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              placeholder="Enrollment for the second semester opens Monday"
            />
          </Field>
          <Field label="Message" required hint="Plain text — line breaks are kept.">
            <Textarea
              value={form.body}
              onChange={(event) => setForm({ ...form, body: event.target.value })}
              placeholder="Who is affected, what they must do, and by when."
              className="min-h-[140px]"
            />
          </Field>
          <div>
            <p className="mb-2 text-[13px] font-medium text-ink">Audience</p>
            <div className="flex flex-wrap gap-2">
              {AUDIENCE_VALUES.map((key) => {
                const on = form.audience.includes(key);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => toggleAudience(key)}
                    className={
                      on
                        ? 'rounded-full bg-ink px-3 py-1.5 text-[12px] font-medium text-white'
                        : 'rounded-full border border-hairline px-3 py-1.5 text-[12px] text-ink-2 hover:bg-surface'
                    }
                  >
                    {key === 'ALL' ? 'Everyone' : (ROLE_LABELS as Record<string, string>)[key] ?? key}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-hairline px-4 py-3">
            <div>
              <p className="text-[13px] font-medium text-ink">Pin to the top</p>
              <p className="mt-0.5 text-[12px] text-ink-3">
                Pinned notices stay above newer ones in every feed.
              </p>
            </div>
            <Toggle
              checked={form.pinned}
              onChange={(next) => setForm({ ...form, pinned: next })}
              label="Pin this announcement"
            />
          </div>
        </div>
      </Modal>
    </>
  );
}
