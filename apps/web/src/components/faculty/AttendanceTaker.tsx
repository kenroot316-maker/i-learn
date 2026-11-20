'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Select,
  Skeleton,
  StatCard,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { RetryButton } from '@/components/portal/retry';
import { scheduleText, type LoadsPayload } from '@/components/registrar/types';
import {
  ATTENDANCE_CODES,
  ATTENDANCE_LABELS,
  ATTENDANCE_LETTERS,
  todayIso,
  weekdayLabel,
  type AttendanceCode,
  type MarkResult,
  type RosterPayload,
} from '@/components/faculty/types';

interface ScopeOption {
  key: string;
  label: string;
  sub: string;
  loadId: string | null;
  sectionId: string;
}

/** /faculty/attendance — take the daily or subject attendance for one class. */
export function AttendanceTaker() {
  const { user } = useSession();
  const [loads, setLoads] = useState<LoadsPayload | null>(null);
  const [scopeKey, setScopeKey] = useState('');
  const [date, setDate] = useState(todayIso());
  const [roster, setRoster] = useState<RosterPayload | null>(null);
  const [marks, setMarks] = useState<Record<string, AttendanceCode | null>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [openNote, setOpenNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Kept apart from `error` (the roster's own): only this one blanks the page. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const rosterRequestRef = useRef(0);

  /* ------------------------------- load scopes ------------------------------ */

  const loadLoads = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const payload = await api<LoadsPayload>('/academic/loads?mine=true');
      setLoads(payload);
      const requested =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('load')
          : null;
      const fallback = payload.loads[0]?.id ?? '';
      setScopeKey(requested && payload.loads.some((l) => l.id === requested) ? requested : fallback);
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLoads();
  }, [loadLoads]);

  const scopes = useMemo<ScopeOption[]>(() => {
    if (!loads) return [];
    const options: ScopeOption[] = loads.loads.map((load) => ({
      key: load.id,
      label: `${load.subject.code} — ${load.subject.name}`,
      sub: `${load.section.gradeLevel} · ${load.section.name}${load.term ? ` · ${load.term.code}` : ''}`,
      loadId: load.id,
      sectionId: load.section.id,
    }));
    const advised = new Map<string, ScopeOption>();
    for (const load of loads.loads) {
      if (load.section.adviser?.id && load.section.adviser.id === user?.id) {
        advised.set(load.section.id, {
          key: `section:${load.section.id}`,
          label: `Homeroom — ${load.section.name}`,
          sub: `${load.section.gradeLevel} · daily attendance`,
          loadId: null,
          sectionId: load.section.id,
        });
      }
    }
    return [...options, ...advised.values()];
  }, [loads, user?.id]);

  const scope = scopes.find((row) => row.key === scopeKey) ?? null;

  /* --------------------------------- roster --------------------------------- */

  const loadRoster = useCallback(async () => {
    const requestId = ++rosterRequestRef.current;
    if (!scope) {
      setRoster(null);
      setMarks({});
      setNotes({});
      setRosterLoading(false);
      return;
    }
    setRosterLoading(true);
    setError(null);
    // Never leave the previous class/date's roster actionable while a new one loads.
    setRoster(null);
    setMarks({});
    setNotes({});
    setOpenNote(null);
    try {
      const params = new URLSearchParams({ date });
      if (scope.loadId) params.set('loadId', scope.loadId);
      else params.set('sectionId', scope.sectionId);
      const payload = await api<RosterPayload>(`/attendance/roster?${params}`);
      if (requestId !== rosterRequestRef.current) return;
      setRoster(payload);
      const seeded: Record<string, AttendanceCode | null> = {};
      const seededNotes: Record<string, string> = {};
      for (const row of payload.rows) {
        seeded[row.enrollmentId] = row.status;
        if (row.note) seededNotes[row.enrollmentId] = row.note;
      }
      setMarks(seeded);
      setNotes(seededNotes);
      setOpenNote(null);
    } catch (e) {
      if (requestId === rosterRequestRef.current) setError((e as Error).message);
    } finally {
      if (requestId === rosterRequestRef.current) setRosterLoading(false);
    }
  }, [scope, date]);

  useEffect(() => {
    if (scope) void loadRoster();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, date]);

  const tally = useMemo(() => {
    const counts: Record<AttendanceCode, number> = { PRESENT: 0, LATE: 0, ABSENT: 0, EXCUSED: 0 };
    for (const status of Object.values(marks)) if (status) counts[status] += 1;
    const marked = counts.PRESENT + counts.LATE + counts.ABSENT + counts.EXCUSED;
    return {
      ...counts,
      marked,
      unmarked: (roster?.rows.length ?? 0) - marked,
      coverageRate: roster?.rows.length
        ? Math.round((marked / roster.rows.length) * 1000) / 10
        : null,
      rate: marked ? Math.round(((counts.PRESENT + counts.LATE) / marked) * 1000) / 10 : null,
    };
  }, [marks, roster]);

  function markAll(status: AttendanceCode) {
    if (!roster) return;
    setMarks((current) => {
      const next = { ...current };
      for (const row of roster.rows) next[row.enrollmentId] = status;
      return next;
    });
  }

  async function save() {
    if (!roster || !scope) return;
    const records = roster.rows
      .filter((row) => marks[row.enrollmentId])
      .map((row) => ({
        enrollmentId: row.enrollmentId,
        status: marks[row.enrollmentId] as AttendanceCode,
        ...(notes[row.enrollmentId] ? { note: notes[row.enrollmentId] } : {}),
      }));
    if (records.length === 0) {
      setError('Mark at least one learner before saving.');
      return;
    }
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const result = await api<MarkResult>('/attendance/mark', {
        method: 'POST',
        body: JSON.stringify({
          ...(scope.loadId ? { loadId: scope.loadId } : { sectionId: scope.sectionId }),
          date,
          records,
        }),
      });
      setNote(
        `Saved ${result.saved} mark${result.saved === 1 ? '' : 's'} for ${weekdayLabel(result.date)} — ` +
          `${result.tally.PRESENT} present, ${result.tally.LATE} late, ${result.tally.ABSENT} absent, ${result.tally.EXCUSED} excused.`,
      );
      await loadRoster();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <Skeleton className="h-96 rounded-2xl" />;
  }

  if (loadError) {
    return (
      <>
        <ErrorNote>{loadError}</ErrorNote>
        <div className="mt-3">
          <RetryButton onClick={() => void loadLoads()} loading={loading} />
        </div>
      </>
    );
  }

  if (scopes.length === 0) {
    return (
      <Card>
        <EmptyState
          icon="checkCircle"
          title="No class to take attendance for"
          body="Attendance follows your teaching load or a section you advise. Ask the registrar to assign your subjects."
        />
      </Card>
    );
  }

  return (
    <>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Field label="Class" className="w-[300px]">
          <Select value={scopeKey} onChange={(event) => setScopeKey(event.target.value)}>
            {scopes.map((row) => (
              <option key={row.key} value={row.key}>
                {row.label} — {row.sub}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date" className="w-[180px]">
          <Input
            type="date"
            value={date}
            max={todayIso()}
            onChange={(event) => setDate(event.target.value)}
          />
        </Field>
        <Button variant="secondary" onClick={loadRoster} disabled={rosterLoading}>
          <Icon name="refresh" className="h-4 w-4" />
          Reload
        </Button>
        <Button
          className="ml-auto"
          loading={busy}
          disabled={!roster || roster.isFuture}
          onClick={save}
        >
          <Icon name="check" className="h-4 w-4" />
          Save attendance
        </Button>
      </div>

      {error && (
        <div className="mb-4">
          <ErrorNote>{error}</ErrorNote>
          {!roster && (
            <div className="mt-3">
              <RetryButton onClick={() => void loadRoster()} loading={rosterLoading} />
            </div>
          )}
        </div>
      )}
      {note && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-success">
          <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{note}</span>
        </div>
      )}

      {roster && (
        <>
          <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <StatCard
              label="Marked"
              value={`${tally.marked}/${roster.rows.length}`}
              icon="checkCircle"
              hint={tally.unmarked ? `${tally.unmarked} still unmarked` : 'Everyone is marked'}
            />
            <StatCard label="Present" value={tally.PRESENT} />
            <StatCard label="Late" value={tally.LATE} />
            <StatCard label="Absent" value={tally.ABSENT} />
            <StatCard
              label="Coverage"
              value={tally.coverageRate === null ? '—' : `${tally.coverageRate.toFixed(1)}%`}
              hint="Marked, over the enrolled"
            />
            <StatCard
              label="Attendance rate"
              value={tally.rate === null ? '—' : `${tally.rate.toFixed(1)}%`}
              hint="Present or late, over the marked"
            />
          </div>

          {roster.isFuture ? (
            <div className="mb-4 rounded-xl border border-warning/20 bg-warning/5 px-4 py-3 text-[13px] text-warning">
              That date is in the future — attendance cannot be recorded for it yet.
            </div>
          ) : !roster.schoolDay ? (
            <div className="mb-4 rounded-xl border border-hairline bg-surface/60 px-4 py-3 text-[13px] text-ink-2">
              {weekdayLabel(roster.date)} is not a school day, but you can still record a meeting.
            </div>
          ) : null}

          <Card className="mb-4">
            <CardHeader
              title="Whole class"
              sub={`${roster.rows.length} learners on the attendance sheet`}
              action={
                <div className="flex flex-wrap items-center gap-2">
                  {ATTENDANCE_CODES.map((code) => (
                    <Button key={code} variant="secondary" size="sm" onClick={() => markAll(code)}>
                      All {ATTENDANCE_LABELS[code].toLowerCase()}
                    </Button>
                  ))}
                </div>
              }
            />
            <div className="px-5 pb-5">
              <p className="text-[13px] text-ink-2">{scheduleText(roster.scope.schedule)}</p>
              {roster.saved && roster.savedAt && (
                <p className="mt-1.5 text-[12px] text-ink-3">
                  Previously recorded — the sheet is pre-filled with what is already on file.
                </p>
              )}
            </div>
          </Card>

          {rosterLoading ? (
            <Skeleton className="h-80 rounded-2xl" />
          ) : roster.rows.length === 0 ? (
            <Card>
              <EmptyState
                icon="users"
                title="Nobody is enrolled in this class"
                body="Learners appear here once the registrar enrols them into the section."
              />
            </Card>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    {/* # and LRN hide below sm: at 360px the roster has to fit
                        name + one tap per mark in the shell's 328px content, or
                        the teacher is scrolling sideways while holding a phone. */}
                    <TH className="hidden w-12 sm:table-cell">#</TH>
                    <TH>Learner</TH>
                    <TH className="hidden sm:table-cell">LRN</TH>
                    <TH>Status</TH>
                    <TH>
                      <span className="sr-only">Note</span>
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {roster.rows.map((row, index) => (
                    <TR key={row.enrollmentId}>
                      <TD className="hidden text-ink-3 tabular-nums sm:table-cell">{index + 1}</TD>
                      <TD>
                        <span className="font-medium text-ink">
                          {row.lastName}, {row.firstName}
                          {row.middleName ? ` ${row.middleName.charAt(0)}.` : ''}
                        </span>
                        {/* LRN travels under the name on a phone, where the
                            column it used to have no longer exists. */}
                        <span className="block text-[12px] text-ink-3 tabular-nums sm:hidden">
                          {row.lrn ?? '—'}
                        </span>
                        {row.note && (
                          <span className="mt-0.5 block text-[12px] text-ink-3">{row.note}</span>
                        )}
                      </TD>
                      <TD className="hidden tabular-nums text-ink-2 sm:table-cell">{row.lrn ?? '—'}</TD>
                      <TD>
                        <div className="inline-flex overflow-hidden rounded-lg border border-hairline">
                          {ATTENDANCE_CODES.map((code) => {
                            const on = marks[row.enrollmentId] === code;
                            return (
                              <button
                                key={code}
                                type="button"
                                aria-pressed={on}
                                title={ATTENDANCE_LABELS[code]}
                                onClick={() =>
                                  setMarks((current) => ({
                                    ...current,
                                    [row.enrollmentId]: current[row.enrollmentId] === code ? null : code,
                                  }))
                                }
                                className={
                                  on
                                    ? 'bg-ink px-2.5 py-2 text-[13px] font-medium text-white sm:px-3 sm:py-1.5 sm:text-[12px]'
                                    : 'px-2.5 py-2 text-[13px] text-ink-2 hover:bg-surface sm:px-3 sm:py-1.5 sm:text-[12px]'
                                }
                              >
                                {/* Full word on desktop, DepEd letter on a phone:
                                    the same tap target at a third of the width. */}
                                <span className="hidden sm:inline">{ATTENDANCE_LABELS[code]}</span>
                                <span className="sm:hidden">{ATTENDANCE_LETTERS[code]}</span>
                              </button>
                            );
                          })}
                        </div>
                      </TD>
                      <TD align="right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setOpenNote(openNote === row.enrollmentId ? null : row.enrollmentId)
                          }
                        >
                          <Icon name="doc" className="h-3.5 w-3.5" />
                          {notes[row.enrollmentId] ? (
                            <span className="hidden sm:inline">Note</span>
                          ) : (
                            <span className="hidden sm:inline">Add note</span>
                          )}
                          <span className="sr-only">
                            {notes[row.enrollmentId] ? 'Edit note' : 'Add note'} — {row.lastName},{' '}
                            {row.firstName}
                          </span>
                        </Button>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}

          {openNote && (
            <Card className="mt-4">
              <CardHeader
                title="Excuse note"
                sub={
                  roster.rows.find((row) => row.enrollmentId === openNote)
                    ? `${
                        roster.rows.find((row) => row.enrollmentId === openNote)!.lastName
                      }, ${
                        roster.rows.find((row) => row.enrollmentId === openNote)!.firstName
                      } · ${weekdayLabel(roster.date)}`
                    : undefined
                }
                action={
                  <Button variant="secondary" size="sm" onClick={() => setOpenNote(null)}>
                    Close
                  </Button>
                }
              />
              <div className="px-5 pb-5">
                <Input
                  value={notes[openNote] ?? ''}
                  onChange={(event) =>
                    setNotes((current) => ({ ...current, [openNote]: event.target.value }))
                  }
                  placeholder="e.g. Medical certificate on file"
                />
                <p className="mt-2 text-[12px] text-ink-3">
                  Notes travel with the mark onto the daily attendance record (SF2) when a learner
                  is excused.
                </p>
              </div>
            </Card>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button loading={busy} disabled={roster.isFuture} onClick={save}>
              <Icon name="check" className="h-4 w-4" />
              Save attendance
            </Button>
            <span className="text-[13px] text-ink-3">
              One save records the whole class for {weekdayLabel(date)}.
            </span>
            {roster.scope.levelType && (
              <Badge tone="gray">{roster.scope.gradeLevel}</Badge>
            )}
          </div>
        </>
      )}
    </>
  );
}
