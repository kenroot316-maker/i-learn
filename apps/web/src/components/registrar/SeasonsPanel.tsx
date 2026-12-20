'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Modal, Select, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

/**
 * The Seasons panel of the enrollment console (Wave 6 parity): the
 * registrar-controlled enrollment periods — one per campus per school year —
 * with the DRAFT/OPEN/CLOSED lifecycle the console is the gate for.
 *
 * API contract mirrored from the legacy console: creation sends ISO instants
 * (opening at 00:00, closing at 23:59:59 of the picked day), and the 409 for a
 * duplicate season surfaces its "edit it instead" message verbatim.
 */

/** Full enrollment movement — mirrors the API's ENROLLMENT_WRITE. */
const ENROLLMENT_WRITE_ROLES = ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR'];

export interface PeriodRow {
  id: string;
  campusId: string;
  name: string;
  status: string;
  opensAt: string;
  closesAt: string;
  levelTypes: string[];
  gradeLevels: string[];
  acceptingNew: boolean;
  acceptingReturning: boolean;
  gradeCaps: Record<string, number> | null;
  createdAt: string;
  updatedAt: string;
  academicYear: { id: string; code: string; startsAt: string; endsAt: string };
}

const STATUS_TONES: Record<string, 'green' | 'amber' | 'gray'> = {
  OPEN: 'green',
  DRAFT: 'amber',
  CLOSED: 'gray',
};

/** The statuses a registrar can still move a season to from its current one. */
const NEXT_STATUSES: Record<string, string[]> = {
  DRAFT: ['OPEN', 'CLOSED'],
  OPEN: ['DRAFT', 'CLOSED'],
  CLOSED: ['DRAFT', 'OPEN'],
};

interface SeasonForm {
  academicYearId: string;
  name: string;
  opensDay: string;
  closesDay: string;
  levelTypes: string[];
}

const EMPTY_FORM: SeasonForm = { academicYearId: '', name: '', opensDay: '', closesDay: '', levelTypes: [] };

const LEVEL_LABELS: Record<string, string> = {
  JHS: 'JHS',
  SHS: 'SHS',
  COLLEGE: 'College',
};

export function SeasonsPanel({
  years,
  onOpenChange,
}: {
  years: Array<{ id: string; code: string }>;
  /** Notifies the console when any season's OPEN state changes (badge refresh). */
  onOpenChange?: () => void;
}) {
  const { user } = useSession();
  const canWrite = !!user && ENROLLMENT_WRITE_ROLES.includes(user.role);

  const [periods, setPeriods] = useState<PeriodRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<SeasonForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const rows = await api<PeriodRow[]>('/enrollment/periods');
      setPeriods(rows);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    setForm({ ...EMPTY_FORM, academicYearId: years[0]?.id ?? '' });
    setFormError(null);
    setCreateOpen(true);
  }

  async function submit() {
    const title = form.name.trim();
    if (!form.academicYearId) {
      setFormError('Choose the school year this season enrolls into.');
      return;
    }
    if (!title) {
      setFormError('Give the season a name.');
      return;
    }
    if (!form.opensDay || !form.closesDay) {
      setFormError('Both an open date and a close date are required.');
      return;
    }
    // YYYY-MM-DD strings compare correctly as text — no Date parsing needed.
    if (form.closesDay <= form.opensDay) {
      setFormError('The close date must be after the open date.');
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      await api('/enrollment/periods', {
        method: 'POST',
        body: JSON.stringify({
          academicYearId: form.academicYearId,
          name: title,
          opensAt: new Date(`${form.opensDay}T00:00:00`).toISOString(),
          closesAt: new Date(`${form.closesDay}T23:59:59`).toISOString(),
          ...(form.levelTypes.length ? { levelTypes: form.levelTypes } : {}),
        }),
      });
      setCreateOpen(false);
      await load();
      onOpenChange?.();
    } catch (e) {
      // A season that already exists for the school year arrives as the API's
      // 409 — its "edit it instead" message reads here verbatim.
      setFormError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function moveStatus(row: PeriodRow, status: string) {
    setBusy(true);
    setError(null);
    try {
      await api(`/enrollment/periods/${row.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await load();
      onOpenChange?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (periods === null && !error) {
    return <Skeleton className="h-64 rounded-2xl" />;
  }

  return (
    <div className="space-y-4">
      {error && <ErrorNote>{error}</ErrorNote>}

      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[15px] font-semibold text-ink">Enrollment seasons</p>
            <p className="mt-0.5 text-[13px] text-ink-2">
              One season per school year. OPEN is the state the console badges advertise; CLOSED
              keeps the history and can reopen for a late transferee.
            </p>
          </div>
          {canWrite && (
            <Button size="sm" onClick={openCreate}>
              New season
            </Button>
          )}
        </div>
      </Card>

      {(periods ?? []).length === 0 ? (
        <Card>
          <EmptyState
            icon="calendar"
            title="No enrollment seasons yet"
            body={
              canWrite
                ? 'Create a season for a school year to declare when enrollment opens and closes.'
                : 'The registrar has not set up any enrollment seasons yet.'
            }
          />
        </Card>
      ) : (
        <div className="grid gap-3">
          {(periods ?? []).map((row) => (
            <Card key={row.id} className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-[15px] font-semibold text-ink">{row.name}</p>
                    <Badge tone={STATUS_TONES[row.status] ?? 'gray'}>{row.status}</Badge>
                  </div>
                  <p className="mt-1 text-[13px] text-ink-2">
                    SY {row.academicYear.code} · {dateSpan(row.opensAt, row.closesAt)}
                  </p>
                  <p className="mt-1 text-[12px] text-ink-3">
                    {row.levelTypes.length
                      ? row.levelTypes.map((t) => LEVEL_LABELS[t] ?? t).join(' · ')
                      : 'All levels'}
                    {row.gradeLevels.length ? ` · ${row.gradeLevels.join(', ')}` : ''}
                    {' · '}
                    {row.acceptingNew ? 'accepting new' : 'not accepting new'}
                    {' · '}
                    {row.acceptingReturning ? 'accepting returning' : 'not accepting returning'}
                  </p>
                </div>
                {canWrite && (
                  <div className="flex flex-wrap gap-2">
                    {(NEXT_STATUSES[row.status] ?? []).map((next) => (
                      <Button
                        key={next}
                        size="sm"
                        variant={next === 'OPEN' ? 'primary' : 'secondary'}
                        disabled={busy}
                        onClick={() => void moveStatus(row, next)}
                      >
                        {next === 'OPEN' ? 'Open season' : next === 'CLOSED' ? 'Close season' : 'Back to draft'}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => !busy && setCreateOpen(false)}
        title="New enrollment season"
        sub="One season per school year — it becomes the campus's “enrollment open” window once opened."
        width="max-w-lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button loading={busy} onClick={() => void submit()}>
              Create season
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {formError && <ErrorNote>{formError}</ErrorNote>}
          <Field label="School year" required>
            <Select
              value={form.academicYearId}
              onChange={(event) => setForm({ ...form, academicYearId: event.target.value })}
            >
              <option value="">Choose…</option>
              {years.map((year) => (
                <option key={year.id} value={year.id}>
                  SY {year.code}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Season name" required hint='e.g. "SY 2027-2028 Enrollment"'>
            <Input
              value={form.name}
              maxLength={160}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="Enrollment season name"
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Opens" required>
              <Input
                type="date"
                value={form.opensDay}
                onChange={(event) => setForm({ ...form, opensDay: event.target.value })}
              />
            </Field>
            <Field label="Closes" required>
              <Input
                type="date"
                value={form.closesDay}
                onChange={(event) => setForm({ ...form, closesDay: event.target.value })}
              />
            </Field>
          </div>
          <Field label="Levels" hint="Leave empty for all campus levels.">
            <div className="flex flex-wrap gap-2">
              {Object.entries(LEVEL_LABELS).map(([value, label]) => {
                const picked = form.levelTypes.includes(value);
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={picked}
                    onClick={() =>
                      setForm({
                        ...form,
                        levelTypes: picked
                          ? form.levelTypes.filter((t) => t !== value)
                          : [...form.levelTypes, value],
                      })
                    }
                    className={
                      'rounded-lg border px-3 py-1.5 text-[13px] font-medium transition-colors ' +
                      (picked
                        ? 'border-ink bg-ink text-white'
                        : 'border-line text-ink-2 hover:border-ink-3 hover:text-ink')
                    }
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </Field>
        </div>
      </Modal>
    </div>
  );
}

/** "Jun 1, 2026 – Mar 31, 2027" — the readable span under the season name. */
function dateSpan(opensAt: string, closesAt: string): string {
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
  return `${fmt(opensAt)} – ${fmt(closesAt)}`;
}
