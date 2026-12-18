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
  StatCard,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
  Tabs,
  Toggle,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { roleLabel } from '@/lib/portals';
import { useSession } from '@/lib/session';
import { todayIso } from '@/components/faculty/types';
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
  type ScanLogPayload,
  type ScanResult,
  type SessionListPayload,
  type SessionRow,
  type StaffDayPayload,
} from '@/components/attendance/types';
import { IdCardsTab } from '@/components/admin/attendance/IdCardsTab';

type View = 'sessions' | 'staff' | 'ledger' | 'cards';

/** Seven days back is the default ledger window, matching the API's own default. */
function weekAgoIso(): string {
  const date = new Date();
  date.setDate(date.getDate() - 6);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * /admin/attendance — oversight of the scan station.
 *
 * Four questions, one per tab, in the order leadership actually asks them:
 *
 *  1. **Sessions** — was roll call taken at all today, and where?
 *  2. **Staff** — who has not timed in?
 *  3. **Ledger** — what did the station read, including what it refused?
 *  4. **ID cards** — which physical badges resolve, and to whom (item #14, C14;
 *     the legacy tab, ported — the registry the gate scanner reads from).
 *
 * The ledger tab is the one that answers the complaints. "My badge didn't work
 * at 07:42" is only answerable because refusals are kept and carry the raw ID
 * that was read, and that is why they are the *default* second half of this
 * page rather than a hidden diagnostic.
 */
export function AdminAttendance() {
  const { hasFeature, activeCampus } = useSession();
  const scanning = hasFeature('attendance.idScan');
  const activeCampusId = activeCampus?.id ?? '';

  const [view, setView] = useState<View>('sessions');
  const [date, setDate] = useState(todayIso());
  const [ledgerFrom, setLedgerFrom] = useState(weekAgoIso());
  const [ledgerTo, setLedgerTo] = useState(todayIso());
  const [refusalsOnly, setRefusalsOnly] = useState(false);

  const [sessions, setSessions] = useState<SessionListPayload | null>(null);
  const [staffDay, setStaffDay] = useState<StaffDayPayload | null>(null);
  const [ledger, setLedger] = useState<ScanLogPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [openBoard, setOpenBoard] = useState<SessionRow | null>(null);

  const load = useCallback(async () => {
    // No campus selected → nothing tenant-scoped to load (the guard below
    // renders); this also keeps the Reload button from firing tenantless.
    if (!activeCampusId) return;
    // The ID-card tab fetches through IdCardsTab (its own query + reload);
    // this loader would only flash a skeleton over a tab it does not own.
    // Still settle the page-level loading flag — on a cold open straight onto
    // the tab, the shared skeleton branch below would otherwise never clear.
    if (view === 'cards') {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (view === 'sessions') {
        setSessions(await api<SessionListPayload>(`/attendance/sessions?date=${date}`));
      } else if (view === 'staff') {
        setStaffDay(await api<StaffDayPayload>(`/attendance/staff?date=${date}`));
      } else {
        setLedger(
          await api<ScanLogPayload>(
            `/attendance/scan-log?from=${ledgerFrom}&to=${ledgerTo}&limit=200`,
          ),
        );
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [view, date, ledgerFrom, ledgerTo, activeCampusId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Must precede the feature gate: flags resolve off the ACTIVE campus, so with
  // none selected every flag reads OFF and the page would wrongly claim the
  // module is disabled instead of pointing at the campus switcher (legacy
  // AdminAttendance's fix, carried with the cards-tab mount).
  if (!activeCampus) {
    return (
      <Card>
        <EmptyState
          icon="mapPin"
          title="No campus selected"
          body="Select a campus in the top-right switcher to view its data."
        />
      </Card>
    );
  }

  if (!scanning) {
    return (
      <Card>
        <EmptyState
          icon="lock"
          title="ID scanning is not enabled for this campus"
          body="There is nothing to oversee: no sessions can be opened and no scans are being recorded. Manual attendance sheets are unaffected."
        />
      </Card>
    );
  }

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <Tabs<View>
          value={view}
          onChange={setView}
          tabs={[
            { value: 'sessions', label: 'Sessions' },
            { value: 'staff', label: 'Staff' },
            { value: 'ledger', label: 'Scan log' },
            { value: 'cards', label: 'ID cards' },
          ]}
        />
        <div className="flex flex-wrap items-end gap-3">
          {view === 'ledger' ? (
            <>
              <Field label="From">
                <Input
                  type="date"
                  value={ledgerFrom}
                  max={ledgerTo}
                  onChange={(e) => setLedgerFrom(e.target.value)}
                />
              </Field>
              <Field label="To">
                <Input
                  type="date"
                  value={ledgerTo}
                  min={ledgerFrom}
                  max={todayIso()}
                  onChange={(e) => setLedgerTo(e.target.value)}
                />
              </Field>
              <label className="flex items-center gap-2 pb-2 text-[13px] text-ink-2">
                <Toggle
                  checked={refusalsOnly}
                  onChange={setRefusalsOnly}
                  label="Show refusals only"
                />
                Refusals only
              </label>
            </>
          ) : view === 'cards' ? (
            // The card registry has no day dimension — its search box lives
            // inside the tab, and Reload is meaningless there.
            null
          ) : (
            <Field label="Day">
              <Input
                type="date"
                value={date}
                max={todayIso()}
                className="w-[170px]"
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
          )}
          {view !== 'cards' && (
            <Button variant="secondary" onClick={() => void load()} disabled={loading}>
              <Icon name="refresh" className="h-4 w-4" />
              Reload
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="mb-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {loading && !sessions && !staffDay && !ledger ? (
        <Skeleton className="h-72 w-full" />
      ) : view === 'sessions' ? (
        <SessionsTab
          payload={sessions}
          campusName={activeCampus?.name ?? ''}
          onOpen={setOpenBoard}
        />
      ) : view === 'staff' ? (
        <StaffTab payload={staffDay} />
      ) : view === 'ledger' ? (
        <LedgerTab payload={ledger} refusalsOnly={refusalsOnly} />
      ) : (
        // The card registry fetches (and arms) on its own — a different
        // endpoint family from the three payload-driven tabs above.
        <IdCardsTab />
      )}

      <BoardModal session={openBoard} onClose={() => setOpenBoard(null)} />
    </div>
  );
}

/* ------------------------------ sessions tab ------------------------------- */

function SessionsTab({
  payload,
  campusName,
  onOpen,
}: {
  payload: SessionListPayload | null;
  campusName: string;
  onOpen: (session: SessionRow) => void;
}) {
  if (!payload) return <Skeleton className="h-72 w-full" />;
  if (payload.sessions.length === 0) {
    return (
      <Card>
        <EmptyState
          icon="calendar"
          title="No sessions opened"
          body={`Nobody opened a roll-call session for ${campusName} on ${payload.date}. The manual sheet may still have been used — this lists scan sessions only.`}
        />
      </Card>
    );
  }

  const open = payload.sessions.filter((s) => s.status === 'OPEN').length;
  const marked = payload.sessions.reduce((sum, s) => sum + s.marked, 0);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Sessions" value={payload.sessions.length} />
        <StatCard label="Still open" value={open} hint="Accepting scans right now" />
        <StatCard label="Learners marked" value={marked} />
      </div>

      <Card>
        <CardHeader
          title={`Sessions on ${formatDate(payload.date)}`}
          sub="One row per class that opened a window. Open a row to see its class list."
        />
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Class</TH>
                <TH>Section</TH>
                <TH>Level</TH>
                <TH>Window</TH>
                <TH>Status</TH>
                <TH align="right">Marked</TH>
                <TH>Opened by</TH>
              </TR>
            </THead>
            <TBody>
              {payload.sessions.map((session) => (
                <TR key={session.id} className="cursor-pointer" onClick={() => onOpen(session)}>
                  <TD>
                    <span className="text-[14px] text-ink">
                      {session.loadId ? (session.subjectCode ?? 'Class') : 'Homeroom'}
                    </span>
                    {session.subjectName && (
                      <span className="block text-[12px] text-ink-3">{session.subjectName}</span>
                    )}
                  </TD>
                  <TD className="text-[14px] text-ink-2">{session.sectionName}</TD>
                  <TD>
                    <Badge tone="gray">{session.gradeLevel}</Badge>
                  </TD>
                  <TD className="tabular-nums text-[13px] text-ink-2">
                    {windowLabel(session)}
                  </TD>
                  <TD>
                    <SessionStatusBadge status={session.status} />
                  </TD>
                  <TD align="right" className="tabular-nums text-[14px] text-ink">
                    {session.marked}
                  </TD>
                  <TD className="text-[13px] text-ink-3">{session.openedByName ?? '—'}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      </Card>
    </div>
  );
}

/* -------------------------------- staff tab -------------------------------- */

function StaffTab({ payload }: { payload: StaffDayPayload | null }) {
  if (!payload) return <Skeleton className="h-72 w-full" />;
  if (payload.rows.length === 0) {
    return (
      <Card>
        <EmptyState
          icon="users"
          title="No staff accounts on this campus"
          body="Staff attendance follows the accounts attached to the campus."
        />
      </Card>
    );
  }

  const notIn = payload.rows.filter((row) => !row.recorded);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="Staff" value={payload.summary.staff} />
        <StatCard label="Timed in" value={payload.summary.recorded} />
        <StatCard
          label="Not in"
          value={payload.summary.notIn}
          hint="No scan and no mark — not the same as absent"
        />
        <StatCard label="Late" value={payload.summary.late} />
      </div>

      {notIn.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/20 bg-warning/5 px-4 py-3 text-[13px] text-warning">
          <Icon name="alertCircle" className="h-4 w-4 shrink-0" />
          <span>Not yet in:</span>
          <span className="text-ink-2">{notIn.map((row) => row.name).join(' · ')}</span>
        </div>
      )}

      <Card>
        <CardHeader
          title={`Staff attendance — ${formatDate(payload.date)}`}
          sub="Everyone on the campus, whether or not they have timed in. A blank row means nobody has recorded them either way."
        />
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Name</TH>
                <TH>Role</TH>
                <TH>Employee no.</TH>
                <TH>Status</TH>
                <TH>In / out</TH>
                <TH>Method</TH>
                <TH>Note</TH>
              </TR>
            </THead>
            <TBody>
              {payload.rows.map((row) => (
                <TR key={row.userId}>
                  <TD className="text-[14px] text-ink">{row.name}</TD>
                  <TD>
                    <Badge tone="gray">{roleLabel(row.role)}</Badge>
                  </TD>
                  <TD className="font-mono text-[13px] text-ink-3">{row.employeeNo ?? '—'}</TD>
                  <TD>
                    <AttendanceStatusBadge status={row.status} />
                  </TD>
                  <TD>
                    <TimeCell timeIn={row.timeIn} timeOut={row.timeOut} minutesLate={row.minutesLate} />
                  </TD>
                  <TD className="text-[13px] text-ink-3">{row.method ?? '—'}</TD>
                  <TD className="text-[13px] text-ink-3">{row.note ?? '—'}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      </Card>
    </div>
  );
}

/* ------------------------------- ledger tab -------------------------------- */

function LedgerTab({
  payload,
  refusalsOnly,
}: {
  payload: ScanLogPayload | null;
  refusalsOnly: boolean;
}) {
  if (!payload) return <Skeleton className="h-72 w-full" />;

  const rows = refusalsOnly
    ? payload.scans.filter((scan) => scan.result !== 'ACCEPTED')
    : payload.scans;

  // Grouped so a repeated badge failure reads as one problem rather than thirty
  // identical rows — which is what an operator actually needs to see.
  const byResult = rows.reduce<Record<string, number>>((acc, scan) => {
    acc[scan.result] = (acc[scan.result] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Reads" value={payload.summary.total} hint={`${payload.from} → ${payload.to}`} />
        <StatCard label="Accepted" value={payload.summary.accepted} />
        <StatCard
          label="Refused"
          value={payload.summary.rejected}
          hint="Kept on purpose — this is what makes a complaint answerable"
        />
      </div>

      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          {Object.entries(byResult).map(([result, count]) => (
            <span key={result} className="inline-flex items-center gap-2">
              <ScanResultBadge result={result as ScanResult} />
              <span className="text-[13px] tabular-nums text-ink-2">{count}</span>
            </span>
          ))}
        </div>
      )}

      <Card>
        <CardHeader
          title="Scan log"
          sub={
            refusalsOnly
              ? 'Refusals in this window. The raw ID that was read is shown, because that is the only way to tell a misprint from a mis-scan.'
              : 'Every read in this window, newest first. Newest 200 only — narrow the dates for anything older.'
          }
        />
        {rows.length === 0 ? (
          <div className="px-5 pb-5">
            <EmptyState
              icon="scan"
              title={refusalsOnly ? 'No refusals in this window' : 'Nothing was read in this window'}
              body={
                refusalsOnly
                  ? 'Every read in this window was accepted. That is the outcome you want.'
                  : 'No card was scanned at any station between these dates.'
              }
            />
          </div>
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Time</TH>
                  <TH>Result</TH>
                  <TH>Direction</TH>
                  <TH>Person</TH>
                  <TH>Raw ID</TH>
                  <TH>Session</TH>
                  <TH>Station</TH>
                  <TH>Operator</TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((scan) => (
                  <TR key={scan.id}>
                    <TD className="whitespace-nowrap tabular-nums text-[13px] text-ink-2">
                      {formatDate(scan.scannedAt)} {clockOf(scan.scannedAt)}
                    </TD>
                    <TD>
                      <ScanResultBadge result={scan.result} />
                    </TD>
                    <TD>
                      <ScanKindBadge kind={scan.kind} />
                    </TD>
                    <TD className="text-[14px] text-ink">
                      {scan.personName ?? <span className="text-ink-3">unresolved</span>}
                    </TD>
                    <TD className="font-mono text-[12px] text-ink-3">{scan.idValue}</TD>
                    <TD className="text-[13px] text-ink-2">{scan.sectionName ?? '—'}</TD>
                    <TD className="text-[13px] text-ink-3">{scan.deviceLabel ?? '—'}</TD>
                    <TD className="text-[13px] text-ink-3">{scan.scannedByName ?? '—'}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        )}
      </Card>
    </div>
  );
}

/* ------------------------------ board modal -------------------------------- */

/**
 * A session's roster, read once on open.
 *
 * Deliberately not polled: this is a look back at a class that has already been
 * taken, not a live board. The live one is at /faculty/attendance and on the
 * station itself, where someone is actually watching it.
 */
function BoardModal({ session, onClose }: { session: SessionRow | null; onClose: () => void }) {
  const [board, setBoard] = useState<BoardPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session) {
      setBoard(null);
      setError(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const payload = await api<BoardPayload>(`/attendance/sessions/${session.id}`);
        if (!cancelled) setBoard(payload);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session]);

  if (!session) return null;

  return (
    <Modal
      open
      onClose={onClose}
      width="max-w-3xl"
      title={sessionLabel(session)}
      sub={`${session.sectionName} · ${session.startsAt ? formatDate(session.startsAt) : 'no window'} · ${windowLabel(session)}`}
    >
      <div className="space-y-4">
        {error && <ErrorNote>{error}</ErrorNote>}
        {!board && !error ? (
          <Skeleton className="h-64 w-full" />
        ) : board ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <AttendanceCountStrip counts={board.summary} />
              <RosterProgress marked={board.summary.marked} total={board.summary.total} />
            </div>
            <div className="max-h-[50vh] overflow-y-auto rounded-[10px] border border-hairline">
              <Table>
                <THead>
                  <TR>
                    <TH>Learner</TH>
                    <TH>Status</TH>
                    <TH>In / out</TH>
                  </TR>
                </THead>
                <TBody>
                  {board.rows.map((row) => (
                    <TR key={row.enrollmentId}>
                      <TD className="text-[14px] text-ink">
                        {row.lastName}, {row.firstName}
                        <span className="ml-2 font-mono text-[12px] text-ink-3">{row.lrn}</span>
                      </TD>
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
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
