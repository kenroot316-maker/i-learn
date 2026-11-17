'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Input,
  Modal,
  Skeleton,
  Toggle,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useApi } from '@/components/student/use-api';
import { eventKindLabel } from '@/components/faith/status';
import { formatDateTime } from '@/lib/format';
import type { EventAttendance, FormationEvent } from '@/components/faith/types';

/**
 * Attendance sheet for one formation event. The roster comes back ordered by
 * section then name; the toggle records presence and the note is kept free-form
 * (e.g. "excused — medical"). Saved in one PUT against the event.
 */
export function AttendanceSheet({
  open,
  onClose,
  event,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  event: FormationEvent | null;
  onSaved?: () => void;
}) {
  const sheet = useApi<EventAttendance>(
    open && event ? `/faith/events/${event.id}/attendance` : null,
  );
  const [present, setPresent] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sheet.data) return;
    const p: Record<string, boolean> = {};
    const n: Record<string, string> = {};
    for (const r of sheet.data.roster) {
      p[r.studentId] = r.attended;
      n[r.studentId] = r.note ?? '';
    }
    setPresent(p);
    setNotes(n);
    setError(null);
    setBusy(false);
  }, [sheet.data]);

  const roster = sheet.data?.roster ?? [];
  const attendedCount = useMemo(
    () => roster.filter((r) => present[r.studentId]).length,
    [roster, present],
  );

  async function save() {
    if (!event) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/faith/events/${event.id}/attendance`, {
        method: 'PUT',
        body: JSON.stringify({
          entries: roster.map((r) => ({
            studentId: r.studentId,
            attended: !!present[r.studentId],
            note: notes[r.studentId]?.trim() || undefined,
          })),
        }),
      });
      onSaved?.();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const title = event ? event.title : 'Attendance';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Event attendance"
      sub={
        event
          ? `${title} · ${eventKindLabel(event.kind)} · ${formatDateTime(event.startsAt)}`
          : undefined
      }
      width="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!sheet.data || !roster.length}>
            Save attendance
          </Button>
        </>
      }
    >
      {sheet.loading ? (
        <Skeleton className="h-72 rounded-2xl" />
      ) : sheet.error ? (
        <ErrorNote>{sheet.error}</ErrorNote>
      ) : roster.length ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-[13px] text-ink-2">
              <span className="font-medium tabular-nums text-ink">{attendedCount}</span> of{' '}
              <span className="tabular-nums">{roster.length}</span> marked present
            </p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                const next: Record<string, boolean> = {};
                for (const r of roster) next[r.studentId] = true;
                setPresent(next);
              }}
            >
              Mark all present
            </Button>
          </div>

          <div className="divide-y divide-line rounded-xl border border-line">
            {roster.map((r) => (
              <div
                key={r.studentId}
                className="flex flex-wrap items-center gap-3 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] text-ink">{r.name}</p>
                  <p className="tabular-nums text-[12px] text-ink-3">
                    {r.lrn ?? 'No LRN on record'}
                    {r.recorded ? ' · recorded' : ''}
                  </p>
                </div>
                <Input
                  value={notes[r.studentId] ?? ''}
                  onChange={(e) =>
                    setNotes((prev) => ({ ...prev, [r.studentId]: e.target.value }))
                  }
                  placeholder="Note (optional)"
                  className="max-w-[220px]"
                />
                <Toggle
                  checked={!!present[r.studentId]}
                  onChange={(next) => setPresent((prev) => ({ ...prev, [r.studentId]: next }))}
                  label={`Mark ${r.name} present`}
                />
              </div>
            ))}
          </div>

          {error && <ErrorNote>{error}</ErrorNote>}
        </div>
      ) : (
        <Card className="border-0 shadow-none">
          <EmptyState
            icon="users"
            title="No students to record"
            body="This campus has no enrolled students to take attendance for."
          />
        </Card>
      )}
    </Modal>
  );
}
