'use client';

import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  Modal,
  Skeleton,
  Textarea,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';

/**
 * The course page's materials card on /faculty/tasks — S22 (M8-lite).
 *
 * One class, one honest list: what learners can open right now, what is
 * scheduled, what is archived. The API owns every visibility rule (same
 * ownership fact as tasks — only the load's teacher authors); this card just
 * states the truth the server returns and never invents a state of its own.
 *
 * It renders only when ONE class is picked — "All my classes" has no course
 * page, and pretending otherwise would invent a view the server does not have.
 */

interface MaterialRow {
  id: string;
  title: string;
  body: string | null;
  linkUrl: string | null;
  availableFrom: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  visible: boolean;
}

interface MaterialsPayload {
  load: { id: string; sectionName: string; subjectCode: string; subjectName: string };
  canAuthor: boolean;
  materials: MaterialRow[];
}

type Draft = { title: string; body: string; linkUrl: string; availableFrom: string };

const EMPTY_DRAFT: Draft = { title: '', body: '', linkUrl: '', availableFrom: '' };

/** Badge + note for the three honest states a material can be in. */
function StateBadge({ row }: { row: MaterialRow }) {
  if (row.archivedAt) return <Badge tone="gray">Archived</Badge>;
  if (row.availableFrom && new Date(row.availableFrom) > new Date())
    return <Badge tone="purple">Scheduled {formatDateTime(row.availableFrom)}</Badge>;
  return <Badge tone="green">Visible</Badge>;
}

export function MaterialsCard({ loadId }: { loadId: string }) {
  const [payload, setPayload] = useState<MaterialsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editing, setEditing] = useState<MaterialRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!loadId) return;
    setLoading(true);
    setError(null);
    try {
      setPayload(await api<MaterialsPayload>(`/tasks/loads/${loadId}/materials`));
    } catch (err) {
      setPayload(null);
      setError(err instanceof Error ? err.message : 'Could not load materials.');
    } finally {
      setLoading(false);
    }
  }, [loadId]);

  useEffect(() => {
    setPayload(null);
    void refresh();
  }, [refresh]);

  const openCreate = () => {
    setDraft(EMPTY_DRAFT);
    setFormError(null);
    setCreating(true);
  };

  const openEdit = (row: MaterialRow) => {
    setDraft({
      title: row.title,
      body: row.body ?? '',
      linkUrl: row.linkUrl ?? '',
      availableFrom: row.availableFrom ? row.availableFrom.slice(0, 16) : '',
    });
    setFormError(null);
    setEditing(row);
  };

  /** One submit path for both modals — create and edit share the same fields. */
  const save = async () => {
    // Client-side mirror of the server's CreateMaterialDto (title @IsNotEmpty,
    // linkUrl @IsUrl http/https): a 400 with Nest's validation prose is not
    // feedback a teacher can act on — say it in plain words before the wire.
    if (!draft.title.trim()) {
      setFormError('Give the material a title — it is what learners see on the course page.');
      return;
    }
    const link = draft.linkUrl.trim();
    if (link && !/^https?:\/\/\S+$/i.test(link)) {
      setFormError('The link must be a full web address starting with http:// or https://.');
      return;
    }
    setSaving(true);
    setFormError(null);
    const body = {
      title: draft.title.trim(),
      body: draft.body.trim() || null,
      linkUrl: draft.linkUrl.trim() || null,
      availableFrom: draft.availableFrom || null,
    };
    try {
      if (editing) {
        await api(`/tasks/materials/${editing.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      } else {
        await api(`/tasks/loads/${loadId}/materials`, { method: 'POST', body: JSON.stringify(body) });
      }
      setCreating(false);
      setEditing(null);
      void refresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save the material.');
    } finally {
      setSaving(false);
    }
  };

  const toggleArchive = async (row: MaterialRow) => {
    try {
      await api(`/tasks/materials/${row.id}/${row.archivedAt ? 'unarchive' : 'archive'}`, {
        method: 'POST',
      });
      void refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the material.');
    }
  };

  if (!loadId) return null; // materials belong to ONE class — "All my classes" has no course page

  const materials = payload?.materials ?? [];

  const modal = (
    <Modal
      open={creating || editing !== null}
      onClose={() => {
        setCreating(false);
        setEditing(null);
      }}
      title={editing ? 'Edit material' : 'New material'}
      sub="A note, a link, or both — learners see it on this class's course page."
      footer={
        <>
          <Button
            variant="secondary"
            disabled={saving}
            onClick={() => {
              setCreating(false);
              setEditing(null);
            }}
          >
            Cancel
          </Button>
          <Button loading={saving} onClick={save}>
            {editing ? 'Save changes' : 'Post material'}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <Field label="Title" required>
          <Input
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            placeholder="Q1 reading list"
          />
        </Field>
        <Field label="Note (optional)">
          <Textarea
            rows={4}
            value={draft.body}
            onChange={(e) => setDraft({ ...draft, body: e.target.value })}
            placeholder="What to read, what to bring, reminders…"
          />
        </Field>
        <Field label="Link (optional)">
          <Input
            value={draft.linkUrl}
            onChange={(e) => setDraft({ ...draft, linkUrl: e.target.value })}
            placeholder="https://…"
          />
        </Field>
        <Field label="Show to learners from (optional)">
          <Input
            type="datetime-local"
            value={draft.availableFrom}
            onChange={(e) => setDraft({ ...draft, availableFrom: e.target.value })}
          />
        </Field>
        {formError && <ErrorNote>{formError}</ErrorNote>}
      </div>
    </Modal>
  );

  return (
    <Card className="mt-5">
      <CardHeader
        title="Class materials"
        sub={
          payload
            ? `${payload.load.subjectCode} — ${payload.load.sectionName} · what learners open on this course page`
            : 'Course-page resources for the selected class'
        }
        action={
          payload?.canAuthor ? (
            <Button size="sm" onClick={openCreate}>
              <Icon name="plus" className="h-4 w-4" />
              Add material
            </Button>
          ) : undefined
        }
      />
      {error && <ErrorNote>{error}</ErrorNote>}
      {loading && !payload ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : !payload ? null : materials.length === 0 ? (
        <EmptyState
          icon="bookOpen"
          title="No materials yet"
          body="Post a note or a link — the class page keeps everything learners need in one place."
          action={payload.canAuthor ? (
            <Button variant="secondary" size="sm" onClick={openCreate}>
              <Icon name="plus" className="h-4 w-4" />
              Add the first one
            </Button>
          ) : undefined}
        />
      ) : (
        <ul className="grid gap-3 p-4">
          {materials.map((row) => (
            <li key={row.id} className="rounded-xl border border-hairline px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-[14px] font-medium text-ink">{row.title}</p>
                    <StateBadge row={row} />
                  </div>
                  {row.body && (
                    <p className="mt-1 whitespace-pre-wrap text-[14px] text-ink-2">{row.body}</p>
                  )}
                  {row.linkUrl && (
                    <a
                      href={row.linkUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-flex items-center gap-1 text-[14px] text-accent underline underline-offset-2"
                    >
                      <Icon name="externalLink" className="h-3.5 w-3.5" />
                      Open link
                    </a>
                  )}
                </div>
                {payload.canAuthor && (
                  <div className="flex shrink-0 gap-1.5">
                    <Button variant="ghost" size="sm" onClick={() => openEdit(row)} aria-label={`Edit ${row.title}`}>
                      <Icon name="pencil" className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => toggleArchive(row)}
                      aria-label={row.archivedAt ? `Restore ${row.title}` : `Archive ${row.title}`}
                    >
                      <Icon name={row.archivedAt ? 'eye' : 'eyeOff'} className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {loading && payload ? <p className="px-4 pb-4 text-[12px] text-ink-3">Refreshing…</p> : null}
      {modal}
    </Card>
  );
}
