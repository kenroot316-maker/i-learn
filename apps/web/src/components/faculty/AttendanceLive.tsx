'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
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
import { formatDate, formatDateTime } from '@/lib/format';
import { usePoll } from '@/components/vote/use-poll';
import { useSession } from '@/lib/session';
import { RetryButton } from '@/components/portal/retry';
import { type LoadsPayload } from '@/components/registrar/types';
import { todayIso, weekdayLabel } from '@/components/faculty/types';
import {
  AttendanceCountStrip,
  AttendanceStatusBadge,
  RosterProgress,
  ScanKindBadge,
  ScanResultBadge,
  SessionStatusBadge,
  TimeCell,
} from '@/components/attendance/bits';
import {
  clockOf,
  sessionLabel,
  windowLabel,
  type BoardPayload,
  type SessionListPayload,
  type SessionRow,
} from '@/components/attendance/types';

interface ScopeOption {
  key: string;
  label: string;
  sub: string;
  loadId: string | null;
  sectionId: string;
}

/**
 * /faculty/attendance → the Live session tab.
 *
 * The manual sheet beside this answers "mark this class now". This answers the
 * different question a scan station creates: *is the class open, and who has
 * walked in?* — which is a thing a teacher watches rather than fills in.
 *
 * Two polls at different rates on purpose. The board ticks at 3s because it is
 * the thing being watched; the session list is refreshed only when the board's
 * marked count moves, so a class of forty scanning in does not cost forty list
 * queries.
 */
export function AttendanceLive() {
  const { user } = useSession();

  const [date, setDate] = useState(todayIso());
  const [list, setList] = useState<SessionListPayload | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const listRequestRef = useRef(0);

  const [loads, setLoads] = useState<LoadsPayload | null>(null);
  const [opening, setOpening] = useState(false);
  const [draft, setDraft] = useState({
    scopeKey: '',
    date: todayIso(),
    startsAt: '',
    endsAt: '',
    graceMinutes: '15',
  });

  /* ------------------------------ session list ------------------------------ */

  const loadList = useCallback(async () => {
    const requestId = ++listRequestRef.current;
    setListLoading(true);
    setError(null);
    try {
      const payload = await api<SessionListPayload>(`/attendance/sessions?date=${date}`);
      if (requestId !== listRequestRef.current) return;
      setList(payload);
      setError(null);
      // Keep the selection if it is still there; otherwise fall on the first
      // open session, which is the one a teacher almost always wants.
      setSelected((current) => {
        if (current && payload.sessions.some((s) => s.id === current)) return current;
        return payload.sessions.find((s) => s.status === 'OPEN')?.id ?? payload.sessions[0]?.id ?? null;
      });
    } catch (e) {
      if (requestId === listRequestRef.current) setError((e as Error).message);
    } finally {
      if (requestId === listRequestRef.current) setListLoading(false);
    }
  }, [date]);

  useEffect(() => {
    // A date change is a new attendance context: do not leave the prior day's
    // sessions selectable if the new day's request is slow or fails.
    setList(null);
    setSelected(null);
    void loadList();
  }, [loadList]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const payload = await api<LoadsPayload>('/academic/loads?mine=true');
        if (!cancelled) setLoads(payload);
      } catch {
        // The picker is only needed to open a session; the board still works
        // without it, so a failure here must not blank the page.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* -------------------------------- the board ------------------------------- */

  const board = usePoll<BoardPayload>(selected ? `/attendance/sessions/${selected}` : null);

  // Refresh the list when the board's marked count changes — one extra query per
  // actual arrival, rather than one per poll tick.
  const marked = board.data?.summary.marked;
  useEffect(() => {
    if (marked === undefined) return;
    void loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marked]);

  const selectedRow = list?.sessions.find((s) => s.id === selected) ?? null;

  /* --------------------------------- actions -------------------------------- */

  async function openSession() {
    const scope = scopes.find((s) => s.key === draft.scopeKey);
    if (!scope) {
      setError('Pick a class to open.');
      return;
    }
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const created = await api<BoardPayload>('/attendance/sessions', {
        method: 'POST',
        body: JSON.stringify({
          ...(scope.loadId ? { loadId: scope.loadId } : { sectionId: scope.sectionId }),
          date: draft.date,
          graceMinutes: Number(draft.graceMinutes) || 15,
          ...(draft.startsAt ? { startsAt: draft.startsAt } : {}),
          ...(draft.endsAt ? { endsAt: draft.endsAt } : {}),
        }),
      });
      setOpening(false);
      setNote(
        `${sessionLabel(created.session)} is open. Scan at /scan, or mark the sheet.`,
      );
      if (draft.date !== date) setDate(draft.date);
      setSelected(created.session.id);
      await loadList();
    } catch (e) {
      // 409 here means another session already exists for that class and day —
      // the message says which, so it is shown as-is rather than reworded.
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function closeSession() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await api<BoardPayload>(`/attendance/sessions/${selected}/close`, { method: 'PATCH' });
      setNote('Session closed. Scans against it will now be refused until it is reopened.');
      await loadList();
      board.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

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
          sub: `${load.section.gradeLevel} · daily roll call`,
          loadId: null,
          sectionId: load.section.id,
        });
      }
    }
    return [...options, ...advised.values()];
  }, [loads, user?.id]);

  /* ---------------------------------- view ---------------------------------- */

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Day">
            <Input
              type="date"
              value={date}
              className="w-[170px]"
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <p className="pb-2 text-[13px] text-ink-3">
            {weekdayLabel(date)}
            {list?.isToday ? ' · today' : ''}
          </p>
        </div>
        <div className="flex items-center gap-2 pb-0.5">
          <Button
            variant="secondary"
            onClick={() => {
              setDraft({
                scopeKey: scopes[0]?.key ?? '',
                date,
                startsAt: '',
                endsAt: '',
                graceMinutes: '15',
              });
              setOpening(true);
            }}
          >
            <Icon name="plus" className="h-4 w-4" />
            Open a session
          </Button>
          <Link href="/scan" target="_blank" className="inline-flex">
            <Button variant="ghost">
              <Icon name="scan" className="h-4 w-4" />
              Open station
            </Button>
          </Link>
        </div>
      </div>

      <div className="mb-5 space-y-3">
        {error && (
          <>
            <ErrorNote>{error}</ErrorNote>
            {list === null && (
              <div>
                <RetryButton onClick={() => void loadList()} loading={listLoading} />
              </div>
            )}
          </>
        )}
        {note && (
          <div className="flex items-start gap-2.5 rounded-xl border border-success/15 bg-success/5 px-4 py-3 text-[13px] text-success">
            <Icon name="checkCircle" className="mt-px h-4 w-4 shrink-0" />
            <span>{note}</span>
          </div>
        )}
      </div>

      {listLoading && !list ? (
        <Skeleton className="h-64 w-full" />
      ) : error && !list ? null : !list || list.sessions.length === 0 ? (
        <Card>
          <EmptyState
            icon="radio"
            title="No sessions for this day"
            body="A session is a roll-call window for one class on one day. Open one and a scan station can start reading IDs into it."
            action={
              <Button
                variant="primary"
                onClick={() => {
                  setDraft({
                    scopeKey: scopes[0]?.key ?? '',
                    date,
                    startsAt: '',
                    endsAt: '',
                    graceMinutes: '15',
                  });
                  setOpening(true);
                }}
              >
                Open a session
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
          {/* ------------------------- session picker ------------------------- */}
          <div className="space-y-2">
            {list.sessions.map((session) => (
              <SessionCard
                key={session.id}
                session={session}
                active={session.id === selected}
                onSelect={() => setSelected(session.id)}
              />
            ))}
          </div>

          {/* ---------------------------- live board -------------------------- */}
          <div className="min-w-0 space-y-6">
            {!selected || !board.data ? (
              <Card>
                <div className="flex min-h-[260px] items-center justify-center p-6 text-ink-3">
                  <Skeleton className="h-40 w-full" />
                </div>
              </Card>
            ) : (
              <LiveBoard
                board={board.data}
                busy={busy}
                stale={board.error}
                onClose={() => void closeSession()}
              />
            )}
          </div>
        </div>
      )}

      <Modal
        open={opening}
        onClose={() => setOpening(false)}
        title="Open a session"
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpening(false)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void openSession()}>
              {busy ? 'Opening…' : 'Open session'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Class" hint="Only the classes you handle are listed.">
            <Select
              value={draft.scopeKey}
              onChange={(e) => setDraft({ ...draft, scopeKey: e.target.value })}
            >
              {scopes.length === 0 && <option value="">No classes assigned</option>}
              {scopes.map((scope) => (
                <option key={scope.key} value={scope.key}>
                  {scope.label} · {scope.sub}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Day">
            <Input
              type="date"
              value={draft.date}
              onChange={(e) => setDraft({ ...draft, date: e.target.value })}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Bell (optional)"
              hint="Leave blank to use the timetable's own window for this weekday."
            >
              <Input
                type="time"
                value={draft.startsAt}
                onChange={(e) => setDraft({ ...draft, startsAt: e.target.value })}
              />
            </Field>
            <Field label="Window ends (optional)">
              <Input
                type="time"
                value={draft.endsAt}
                onChange={(e) => setDraft({ ...draft, endsAt: e.target.value })}
              />
            </Field>
          </div>

          <Field
            label="Grace period"
            hint="Minutes after the bell that still count as present. Later reads are marked late."
          >
            <Input
              type="number"
              min={0}
              max={240}
              value={draft.graceMinutes}
              onChange={(e) => setDraft({ ...draft, graceMinutes: e.target.value })}
            />
          </Field>

          <p className="text-[12px] leading-relaxed text-ink-3">
            One session per class per day. Opening a second is refused rather than
            reusing the first, so two boards can never run against the same
            attendance sheet and each show half the picture.
          </p>
        </div>
      </Modal>
    </div>
  );
}

/* ------------------------------ session card ------------------------------- */

function SessionCard({
  session,
  active,
  onSelect,
}: {
  session: SessionRow;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={
        'w-full rounded-apple border px-4 py-3 text-left transition-colors ' +
        (active
          ? 'border-accent/30 bg-accent/5'
          : 'border-hairline bg-white hover:bg-surface')
      }
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[14px] font-medium text-ink">
            {session.loadId ? (session.subjectCode ?? 'Class') : 'Homeroom'}
          </p>
          <p className="truncate text-[12px] text-ink-3">
            {session.sectionName} · {session.gradeLevel}
          </p>
        </div>
        <SessionStatusBadge status={session.status} />
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <span className="text-[12px] tabular-nums text-ink-3">
          {session.startsAt ? `${clockOf(session.startsAt)}–${clockOf(session.endsAt)}` : 'no window'}
        </span>
        <span className="text-[12px] tabular-nums text-ink-2">{session.marked} marked</span>
      </div>
    </button>
  );
}

/* -------------------------------- live board ------------------------------- */

function LiveBoard({
  board,
  busy,
  stale,
  onClose,
}: {
  board: BoardPayload;
  busy: boolean;
  stale: string | null;
  onClose: () => void;
}) {
  const { session, rows, scans, summary } = board;
  const open = session.status === 'OPEN';
  const waiting = rows.filter((row) => !row.scanned);

  return (
    <>
      <Card>
        <CardHeader
          title={sessionLabel(session)}
          sub={`${session.sectionName} · ${formatDate(session.date)} · ${windowLabel(session)}`}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <SessionStatusBadge status={session.status} />
              {open && (
                <Button variant="secondary" disabled={busy} onClick={onClose}>
                  {busy ? 'Closing…' : 'Close session'}
                </Button>
              )}
            </div>
          }
        />

        <div className="px-5 pb-5">
          <AttendanceCountStrip counts={summary} />
          <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-hairline pt-4">
            <RosterProgress
              marked={summary.marked}
              total={summary.total}
              rate={summary.rate}
              coverageRate={summary.coverageRate}
            />
            <span className="text-[12px] text-ink-3">
              Opened {formatDateTime(session.openedAt)}
              {session.openedByName ? ` by ${session.openedByName}` : ''}
              {session.closedAt ? ` · closed ${formatDateTime(session.closedAt)}` : ''}
            </span>
          </div>
          {stale && (
            <p className="mt-3 text-[12px] text-warning">
              Showing the last good reading — {stale}
            </p>
          )}
        </div>
      </Card>

      {rows.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard label="On time" value={summary.present} />
          <StatCard label="Late" value={summary.late} />
          <StatCard label="Outstanding" value={summary.unmarked} />
        </div>
      )}

      <Card>
        <CardHeader
          title="Attendance sheet"
          sub="Every enrolled learner, whether or not they have scanned — so an outstanding name is visible rather than merely missing."
        />
        {rows.length === 0 ? (
          <div className="px-5 pb-5">
            <EmptyState
              icon="users"
              title="No learners enrolled"
              body="This section has no enrolled learners, so there is nothing to scan into."
            />
          </div>
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH className="w-10">#</TH>
                  <TH>Learner</TH>
                  <TH>LRN</TH>
                  <TH>Status</TH>
                  <TH>Time in / out</TH>
                  <TH>Note</TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((row, index) => (
                  <TR key={row.enrollmentId}>
                    <TD className="tabular-nums text-ink-3">{index + 1}</TD>
                    <TD>
                      <span className="text-[14px] text-ink">
                        {row.lastName}, {row.firstName}
                      </span>
                    </TD>
                    <TD className="tabular-nums text-ink-3">{row.lrn ?? '—'}</TD>
                    <TD>
                      <AttendanceStatusBadge status={row.status} />
                    </TD>
                    <TD>
                      <TimeCell
                        timeIn={row.timeIn}
                        timeOut={row.timeOut}
                        minutesLate={row.minutesLate}
                      />
                    </TD>
                    <TD className="text-[13px] text-ink-3">{row.note ?? '—'}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Scans"
            sub="The last 50 reads against this session, refusals included."
          />
          {scans.length === 0 ? (
            <div className="px-5 pb-5 text-[13px] text-ink-3">
              Nothing has been scanned into this session yet.
            </div>
          ) : (
            <ul className="divide-y divide-hairline px-5 pb-2">
              {scans.map((scan) => (
                <li key={scan.id} className="flex items-center gap-3 py-2.5">
                  <span className="w-[52px] shrink-0 text-[13px] tabular-nums text-ink-3">
                    {clockOf(scan.scannedAt)}
                  </span>
                  <ScanKindBadge kind={scan.kind} />
                  <span className="min-w-0 flex-1 truncate text-[14px] text-ink">
                    {scan.personName ?? (
                      <span className="font-mono text-[13px] text-ink-3">{scan.idValue}</span>
                    )}
                  </span>
                  <ScanResultBadge result={scan.result} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Outstanding"
            sub="Enrolled learners with no scan and no manual mark."
          />
          {waiting.length === 0 ? (
            <div className="px-5 pb-5">
              <div className="flex items-center gap-2 text-[13px] text-success">
                <Icon name="checkCircle" className="h-4 w-4" />
                Everyone on this attendance sheet is accounted for.
              </div>
            </div>
          ) : (
            <ul className="divide-y divide-hairline px-5 pb-2">
              {waiting.map((row) => (
                <li key={row.enrollmentId} className="flex items-center justify-between py-2.5">
                  <span className="text-[14px] text-ink">
                    {row.lastName}, {row.firstName}
                  </span>
                  <span className="text-[12px] tabular-nums text-ink-3">{row.lrn ?? '—'}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {!open && (
        <div className="flex items-start gap-2.5 rounded-xl border border-hairline bg-surface px-4 py-3 text-[13px] text-ink-2">
          <Icon name="lock" className="mt-px h-4 w-4 shrink-0 text-ink-3" />
          <span>
            This session is closed. A closed session refuses every scan with{' '}
            <Badge tone="gray">Session closed</Badge> — reopen it by opening a new
            one for the same class and day.
          </span>
        </div>
      )}
    </>
  );
}
