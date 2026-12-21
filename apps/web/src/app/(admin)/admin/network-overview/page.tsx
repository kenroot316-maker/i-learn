'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Skeleton,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
} from '@/components/ui';
import { useSession } from '@/lib/session';
import { api } from '@/lib/api';
import { formatDateTime, formatPeso, formatPesoCompact } from '@/lib/format';

/**
 * /admin/network-overview — ROADMAP §5.5, the SUPER_ADMIN cross-campus
 * OPERATIONS comparison. A sibling of /admin/network (the Grok H8 seat-fill
 * dashboard): that page asks "how full and how collected is each campus",
 * this one asks "how are the campuses actually RUNNING" — active learners,
 * faculty on duty, this week's attendance, fees still outstanding, money in
 * this month, and how much unread inbox each campus is carrying.
 *
 * ONE comparison table, campuses as rows, sorted by enrollment; the totals
 * row is the whole-network read. Clicking a campus row switches the active
 * campus — the same setActiveCampus semantics as the shell's campus switcher
 * (tenant change, so every client fetch re-runs under the new tenant).
 * The GET rides api() like every other read.
 *
 * WHERE THE NUMBERS COME FROM: GET /v1/admin/network-overview. The server
 * computes each campus inside its own RLS tenant session (never a tenant-less
 * aggregate), bounded-parallel 4 lanes, cached 60s — the response says how
 * old it is and we print that honestly.
 *
 * PORT NOTE (SFC-CSR parity, item #9): the legacy page also rendered an
 * offline-cache banner under this repo's offline read-cache layer; that layer
 * does not exist here yet, so the banner is dropped and the page stays the
 * plain online reader.
 */

interface CampusRow {
  id: string;
  name: string;
  slug: string;
  ok: boolean;
  error?: string;
  activeStudents: number;
  facultyCount: number;
  attendanceWeekRatePct: number | null;
  attendanceWeekMarks: number;
  outstandingFeesTotal: number;
  collectedThisMonthTotal: number;
  unreadNotifications: number;
}

interface NetworkOverview {
  generatedAt: string;
  cacheAgeSeconds: number;
  cached: boolean;
  campuses: CampusRow[];
  totals: {
    activeStudents: number;
    facultyCount: number;
    attendanceWeekRatePct: number | null;
    outstandingFeesTotal: number;
    collectedThisMonthTotal: number;
    unreadNotifications: number;
  };
  campusesErrored: number;
}

/** The §5.5 sort: biggest enrollment first; failed legs sink to the bottom. */
function sortRows(rows: CampusRow[]): CampusRow[] {
  return [...rows].sort((a, b) => {
    if (a.ok !== b.ok) return a.ok ? -1 : 1;
    return b.activeStudents - a.activeStudents || a.name.localeCompare(b.name);
  });
}

export default function NetworkOverviewPage() {
  const { user, activeCampus, setActiveCampus } = useSession();
  const [data, setData] = useState<NetworkOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  // Courtesy check only — the API's RolesGuard is the real gate; this keeps a
  // campus-scoped admin who typed the URL from staring at a confusing 403.
  // Declared before the fetch effect, which reads it as its fetch gate.
  const notOwner = !!user && user.role !== 'SUPER_ADMIN';

  useEffect(() => {
    // The courtesy gate below is the fetch gate too: the API 403s every role
    // but SUPER_ADMIN on this read, so firing it for a campus-scoped admin
    // would put the exact confusing 403 the card exists to explain into the
    // error slot above it. The admin layout's role gate resolves `user` before
    // this page mounts, so `notOwner` is already the settled truth here.
    if (notOwner) {
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const res = await api<NetworkOverview>('/admin/network-overview');
        if (!cancelled) {
          setData(res);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [notOwner, nonce]);

  const rows = useMemo(() => sortRows(data?.campuses ?? []), [data]);
  const totals = data?.totals ?? null;
  const hasNoCampuses = !loading && !error && (data?.campuses.length ?? 0) === 0;

  /** Existing switcher semantics: tenant change (session.tsx). */
  function switchToCampus(campusId: string) {
    if (campusId === activeCampus?.id) return;
    setActiveCampus(campusId);
  }

  function attendanceCell(row: {
    attendanceWeekRatePct: number | null;
    attendanceWeekMarks: number;
  }) {
    if (row.attendanceWeekRatePct === null) {
      return <span className="text-ink-3">—</span>;
    }
    return (
      <span
        className={row.attendanceWeekRatePct < 75 ? 'font-medium text-danger' : 'text-ink'}
        title={`${row.attendanceWeekMarks} marks in the last 7 days`}
      >
        {row.attendanceWeekRatePct}%
      </span>
    );
  }

  return (
    <>
      <PageHeader
        title="Network operations"
        sub={
          data
            ? `All campuses, running state · computed ${formatDateTime(data.generatedAt)}${
                data.cached ? ` · served from a ${data.cacheAgeSeconds}s-old cache` : ''
              }`
            : 'All campuses, running state'
        }
        actions={
          <Button variant="secondary" size="sm" loading={loading} onClick={() => setNonce((n) => n + 1)}>
            <Icon name="refresh" className="h-4 w-4" />
            Refresh
          </Button>
        }
      />

      {error && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{error}</ErrorNote>
          <Button variant="secondary" size="sm" onClick={() => setNonce((n) => n + 1)}>
            <Icon name="refresh" className="h-4 w-4" />
            Retry
          </Button>
        </div>
      )}

      {notOwner && !loading && (
        <Card className="mb-6">
          <EmptyState
            icon="building"
            title="Network owner view"
            body="This operations comparison is drawn from every campus at once, so it is reserved for the super admin. Your campus desk has its own numbers."
            action={
              <Link href="/admin">
                <Button variant="secondary">Back to overview</Button>
              </Link>
            }
          />
        </Card>
      )}

      {hasNoCampuses && !notOwner && (
        <Card>
          <EmptyState
            icon="building"
            title="No campuses yet"
            body="Create a campus and the network view gains a row."
            action={
              <Link href="/admin/campuses">
                <Button variant="secondary">Manage campuses</Button>
              </Link>
            }
          />
        </Card>
      )}

      {loading && (
        <div className="space-y-3">
          <Skeleton className="h-[52px] w-full rounded-2xl" />
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full rounded-2xl" />
          ))}
        </div>
      )}

      {!loading && !error && !notOwner && !hasNoCampuses && data && (
        <section className="space-y-4">
          <div className="grid gap-6">
            {/* Desktop / tablet — the comparison table, sticky header. */}
            <TableWrap className="hidden max-h-[70vh] overflow-y-auto md:block [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10 [&_thead]:bg-raised">
              <Table>
                <THead>
                  <TR>
                    <TH>Campus</TH>
                    <TH align="right">Learners</TH>
                    <TH align="right">Faculty</TH>
                    <TH align="right">Attendance 7d</TH>
                    <TH align="right">Outstanding</TH>
                    <TH align="right">Collected mo.</TH>
                    <TH align="right">Unread</TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.map((campus) => (
                    <TR
                      key={campus.id}
                      aria-label={campus.ok ? `Switch to ${campus.name}` : campus.name}
                      onClick={() => campus.ok && switchToCampus(campus.id)}
                      className={campus.ok ? 'cursor-pointer' : undefined}
                    >
                      <TD>
                        {campus.ok ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              switchToCampus(campus.id);
                            }}
                            className="text-left text-[14px] font-medium text-ink hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                            aria-label={`Switch to ${campus.name}`}
                          >
                            {campus.name}
                          </button>
                        ) : (
                          <span className="text-[14px] font-medium text-ink-3">{campus.name}</span>
                        )}
                        {!campus.ok && (
                          <p className="mt-1 flex items-center gap-1.5 text-[12px] text-warning">
                            <Icon name="alertCircle" className="h-3.5 w-3.5" />
                            {campus.error ?? 'Metrics unavailable'}
                          </p>
                        )}
                      </TD>
                      <TD align="right" className="whitespace-nowrap tabular-nums">
                        {campus.ok ? (
                          <span className="font-semibold text-ink">{campus.activeStudents}</span>
                        ) : (
                          '—'
                        )}
                      </TD>
                      <TD align="right" className="whitespace-nowrap tabular-nums text-ink-2">
                        {campus.ok ? campus.facultyCount : '—'}
                      </TD>
                      <TD align="right" className="whitespace-nowrap tabular-nums">
                        {campus.ok ? attendanceCell(campus) : '—'}
                      </TD>
                      <TD align="right" className="whitespace-nowrap tabular-nums text-ink">
                        {campus.ok ? formatPesoCompact(campus.outstandingFeesTotal) : '—'}
                      </TD>
                      <TD align="right" className="whitespace-nowrap tabular-nums text-ink-2">
                        {campus.ok ? formatPesoCompact(campus.collectedThisMonthTotal) : '—'}
                      </TD>
                      <TD align="right" className="whitespace-nowrap">
                        {campus.ok ? (
                          <Badge tone={campus.unreadNotifications > 25 ? 'amber' : 'gray'}>
                            {campus.unreadNotifications}
                          </Badge>
                        ) : (
                          '—'
                        )}
                      </TD>
                    </TR>
                  ))}
                  {totals && (
                    <TR className="bg-surface">
                      <TD>
                        <span className="text-[14px] font-bold text-ink">
                          Network total
                          {data.campusesErrored > 0 && (
                            <span className="ml-2 text-[12px] font-normal text-ink-3">
                              {data.campusesErrored} campus{data.campusesErrored === 1 ? '' : 'es'} unavailable
                            </span>
                          )}
                        </span>
                      </TD>
                      <TD align="right" className="whitespace-nowrap tabular-nums font-bold text-ink">
                        {totals.activeStudents}
                      </TD>
                      <TD align="right" className="whitespace-nowrap tabular-nums font-bold text-ink">
                        {totals.facultyCount}
                      </TD>
                      <TD align="right" className="whitespace-nowrap tabular-nums font-bold text-ink">
                        {totals.attendanceWeekRatePct === null ? '—' : `${totals.attendanceWeekRatePct}%`}
                      </TD>
                      <TD align="right" className="whitespace-nowrap tabular-nums font-bold text-ink">
                        {formatPeso(totals.outstandingFeesTotal)}
                      </TD>
                      <TD align="right" className="whitespace-nowrap tabular-nums font-bold text-ink">
                        {formatPeso(totals.collectedThisMonthTotal)}
                      </TD>
                      <TD align="right" className="whitespace-nowrap tabular-nums font-bold text-ink">
                        {totals.unreadNotifications}
                      </TD>
                    </TR>
                  )}
                </TBody>
              </Table>
            </TableWrap>

            {/* Mobile — one card per campus, same numbers, same order. */}
            <div className="grid gap-4 md:hidden">
              {rows.map((campus) => (
                <Card key={campus.id} className="p-4">
                  <div className="flex items-center justify-between gap-3">
                    {campus.ok ? (
                      <button
                        type="button"
                        onClick={() => switchToCampus(campus.id)}
                        className="min-h-[44px] text-left text-[15px] font-semibold text-ink"
                        aria-label={`Switch to ${campus.name}`}
                      >
                        {campus.name}
                        <Icon name="chevronRight" className="ml-1 inline h-4 w-4 text-ink-3" />
                      </button>
                    ) : (
                      <span className="text-[15px] font-semibold text-ink-3">{campus.name}</span>
                    )}
                    {campus.ok ? (
                      <span className="text-[12px] text-ink-3">{campus.activeStudents} learners</span>
                    ) : (
                      <Badge tone="amber">Unavailable</Badge>
                    )}
                  </div>
                  {!campus.ok ? (
                    <p className="mt-2 text-[12px] text-warning">
                      {campus.error ?? 'Metrics unavailable'} — the rest of the network is unaffected.
                    </p>
                  ) : (
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
                      {[
                        ['Learners', String(campus.activeStudents)],
                        ['Faculty', String(campus.facultyCount)],
                        [
                          'Attendance 7d',
                          campus.attendanceWeekRatePct === null ? '—' : `${campus.attendanceWeekRatePct}%`,
                        ],
                        ['Outstanding', formatPesoCompact(campus.outstandingFeesTotal)],
                        ['Collected mo.', formatPesoCompact(campus.collectedThisMonthTotal)],
                        ['Unread', String(campus.unreadNotifications)],
                      ].map(([label, value]) => (
                        <div key={label}>
                          <dt className="text-[11px] uppercase tracking-[0.08em] text-ink-3">{label}</dt>
                          <dd className="mt-0.5 text-[15px] font-semibold tabular-nums text-ink">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </Card>
              ))}
              {totals && (
                <Card className="p-4">
                  <p className="text-[11px] uppercase tracking-[0.08em] text-ink-3">Network total</p>
                  <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
                    {[
                      ['Learners', String(totals.activeStudents)],
                      ['Faculty', String(totals.facultyCount)],
                      [
                        'Attendance 7d',
                        totals.attendanceWeekRatePct === null ? '—' : `${totals.attendanceWeekRatePct}%`,
                      ],
                      ['Outstanding', formatPeso(totals.outstandingFeesTotal)],
                      ['Collected mo.', formatPeso(totals.collectedThisMonthTotal)],
                      ['Unread', String(totals.unreadNotifications)],
                    ].map(([label, value]) => (
                      <div key={label}>
                        <dt className="text-[11px] uppercase tracking-[0.08em] text-ink-3">{label}</dt>
                        <dd className="mt-0.5 text-[16px] font-bold tabular-nums text-ink">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </Card>
              )}
            </div>
          </div>

          <p className="text-[12px] text-ink-3">
            Learners with an ACTIVE record · faculty accounts on duty · attendance = present + late
            over the last 7 days (marks-weighted in the total) · outstanding = this year&apos;s fees
            minus CONFIRMED payments · collected = CONFIRMED payments this calendar month · unread =
            inbox rows nobody has opened. A campus row opens that campus — the same switch the
            campus picker performs.
          </p>
        </section>
      )}
    </>
  );
}
