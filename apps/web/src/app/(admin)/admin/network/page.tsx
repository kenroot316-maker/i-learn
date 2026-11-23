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
  Input,
  ProgressBar,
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
import { formatDateTime, formatPeso, formatPesoCompact } from '@/lib/format';
import { LEVEL_LABELS, type LevelType } from '@/components/admin/shared';

/**
 * /admin/network — the network dashboard (Grok H8): every campus's seat fill,
 * collection rate, attendance rate and at-risk count, side by side, with one
 * totals row.
 *
 * WHERE THE NUMBERS COME FROM: GET /network/summary (SUPER_ADMIN / HR_OFFICER).
 * The server computes each campus inside its own RLS tenant session from the
 * CURRENT academic year, so this page only formats — it never re-derives a
 * figure the API owns. Formulas live with their code (network.metrics.ts):
 *   fill = enrolled/capacity · collection = collected/assessed (CONFIRMED
 *   payments only — REFUNDED/VOIDED never count) · attendance = present+late
 *   over 30 days' marks · at-risk = ≥1 FINAL < 75 OR 30-day attendance < 75%.
 */

interface CampusMetrics {
  id: string;
  name: string;
  slug: string;
  levelTypes: string[];
  academicYear: { id: string; code: string } | null;
  enrolled: number;
  capacity: number;
  fillPct: number;
  assessedTotal: number;
  collectedTotal: number;
  collectionRatePct: number;
  attendanceMarks: number;
  attendanceRatePct: number | null;
  atRiskCount: number;
}

interface NetworkSummary {
  generatedAt: string;
  campuses: CampusMetrics[];
  totals: CampusMetrics;
}

type SortKey = 'name' | 'fillPct' | 'collectionRatePct' | 'attendanceRatePct' | 'atRiskCount';

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: 'fillPct', label: 'Sort: seat fill' },
  { value: 'collectionRatePct', label: 'Sort: collection rate' },
  { value: 'attendanceRatePct', label: 'Sort: attendance (30d)' },
  { value: 'atRiskCount', label: 'Sort: at-risk learners' },
  { value: 'name', label: 'Sort: campus name' },
];

/** Null attendance sorts last — a campus with no marks is not a zero. */
function sortValue(row: CampusMetrics, key: Exclude<SortKey, 'name'>): number {
  if (key === 'attendanceRatePct') return row.attendanceRatePct ?? -1;
  return row[key];
}

export default function NetworkPage() {
  const [summary, setSummary] = useState<NetworkSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [sortKey, setSortKey] = useState<SortKey>('fillPct');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const data = await api<NetworkSummary>('/network/summary');
        if (!cancelled) {
          setSummary(data);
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
  }, [nonce]);

  const filteredCampuses = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const rows = (summary?.campuses ?? []).filter((campus) => {
      if (!needle) return true;
      return [
        campus.name,
        campus.slug,
        campus.academicYear?.code ?? '',
        ...campus.levelTypes.map((level) => LEVEL_LABELS[level as LevelType] ?? level),
      ].some((value) => value.toLocaleLowerCase().includes(needle));
    });
    return [...rows].sort((a, b) => {
      if (sortKey === 'name') return a.name.localeCompare(b.name);
      // Metrics rank best-first; ties fall back to the campus name.
      const va = sortValue(a, sortKey) as number;
      const vb = sortValue(b, sortKey) as number;
      return vb - va || a.name.localeCompare(b.name);
    });
  }, [summary, sortKey, query]);

  const pageCount = Math.max(1, Math.ceil(filteredCampuses.length / pageSize));
  const campuses = filteredCampuses.slice((page - 1) * pageSize, page * pageSize);

  const totals = summary?.totals ?? null;
  const hasNoCampuses = !loading && !error && (summary?.campuses.length ?? 0) === 0;

  return (
    <>
      <PageHeader
        title="Network Overview"
        sub={
          summary
            ? `All campuses, side by side · computed ${formatDateTime(summary.generatedAt)}`
            : 'All campuses, side by side'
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

      {/* Org-level KPIs — the totals row, before the per-campus detail. */}
      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[104px] rounded-2xl" />
          ))}
        </div>
      ) : totals ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Enrolled learners"
            value={totals.enrolled}
            icon="graduationCap"
            hint={`${totals.capacity} seats across the network · ${totals.fillPct}% full`}
          />
          <StatCard
            label="Collection rate"
            value={`${totals.collectionRatePct}%`}
            icon="wallet"
            hint={`${formatPeso(totals.collectedTotal)} of ${formatPeso(totals.assessedTotal)} assessed`}
          />
          <StatCard
            label="Attendance (30 days)"
            value={totals.attendanceRatePct === null ? '—' : `${totals.attendanceRatePct}%`}
            icon="clock"
            hint={
              totals.attendanceMarks > 0
                ? `${totals.attendanceMarks} marks recorded`
                : 'No attendance recorded yet'
            }
          />
          <StatCard
            label="At-risk learners"
            value={totals.atRiskCount}
            icon="alertCircle"
            hint="A FINAL below 75, or 30-day attendance under 75%"
          />
        </div>
      ) : null}

      {hasNoCampuses && (
        <Card className="mt-6">
          <EmptyState
            icon="building"
            title="No campuses yet"
            body="Create a campus and run its academic year — the network metrics appear once campuses exist to measure."
            action={
              <Link href="/admin/campuses">
                <Button variant="secondary">Manage campuses</Button>
              </Link>
            }
          />
        </Card>
      )}

      {!loading && !hasNoCampuses && (
        <section className="mt-8">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-semibold tracking-tight text-ink">Campuses</h2>
              <p className="mt-0.5 text-[13px] text-ink-2">
                Measured on each campus&apos; current academic year. Collection counts CONFIRMED
                payments only — refunded and voided receipts never do.
              </p>
            </div>
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
              <div className="w-full sm:w-64">
                <Input
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setPage(1);
                  }}
                  placeholder="Search campus, level, year…"
                  aria-label="Search campuses"
                />
              </div>
              <div className="w-full sm:w-56">
                <Select
                  value={sortKey}
                  onChange={(e) => {
                    setSortKey(e.target.value as SortKey);
                    setPage(1);
                  }}
                  aria-label="Sort campuses"
                >
                  {SORT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </div>

          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Campus</TH>
                  <TH>Enrolment</TH>
                  <TH>Assessed</TH>
                  <TH>Collected</TH>
                  <TH>Attendance 30d</TH>
                  <TH>At risk</TH>
                </TR>
              </THead>
              <TBody>
                {loading ? (
                  Array.from({ length: 2 }).map((_, i) => (
                    <TR key={i}>
                      <TD colSpan={6}>
                        <Skeleton className="h-8 w-full" />
                      </TD>
                    </TR>
                  ))
                ) : (
                  <>
                    {campuses.map((campus) => (
                      <TR key={campus.id}>
                        <TD>
                          <div className="min-w-0">
                            <Link
                              href={`/admin/campuses/${campus.id}`}
                              className="text-[14px] font-medium text-ink hover:text-accent"
                            >
                              {campus.name}
                            </Link>
                            <p className="mt-0.5 text-[12px] text-ink-3">
                              {campus.academicYear?.code ?? 'No academic year'}
                              {campus.levelTypes.length > 0 &&
                                ` · ${campus.levelTypes
                                  .map((lt) => LEVEL_LABELS[lt as LevelType] ?? lt)
                                  .join(' · ')}`}
                            </p>
                          </div>
                        </TD>
                        <TD>
                          <div className="min-w-[150px]">
                            <div className="flex items-baseline justify-between gap-3">
                              <span className="text-[14px] font-medium text-ink tabular-nums">
                                {campus.enrolled}
                                <span className="text-[12px] font-normal text-ink-3">
                                  {' '}
                                  / {campus.capacity}
                                </span>
                              </span>
                              <span className="text-[12px] text-ink-2 tabular-nums">
                                {campus.fillPct}%
                              </span>
                            </div>
                            <ProgressBar value={campus.fillPct} className="mt-1.5" />
                          </div>
                        </TD>
                        <TD className="whitespace-nowrap tabular-nums text-ink-2">
                          {formatPesoCompact(campus.assessedTotal)}
                        </TD>
                        <TD>
                          <div className="whitespace-nowrap tabular-nums">
                            <span className="text-ink">{formatPesoCompact(campus.collectedTotal)}</span>
                            <span className="ml-2 text-[12px] text-ink-3">
                              {campus.collectionRatePct}%
                            </span>
                          </div>
                        </TD>
                        <TD className="whitespace-nowrap tabular-nums">
                          {campus.attendanceRatePct === null ? (
                            <span className="text-ink-3">—</span>
                          ) : (
                            <span
                              className={
                                campus.attendanceRatePct < 75 ? 'font-medium text-danger' : 'text-ink'
                              }
                            >
                              {campus.attendanceRatePct}%
                            </span>
                          )}
                        </TD>
                        <TD>
                          <Badge tone={campus.atRiskCount > 0 ? 'red' : 'gray'}>
                            {campus.atRiskCount}
                          </Badge>
                        </TD>
                      </TR>
                    ))}
                    {totals && (
                      <TR className="bg-surface/60">
                        <TD>
                          <span className="text-[14px] font-semibold text-ink">Network total</span>
                        </TD>
                        <TD>
                          <div className="flex items-baseline justify-between gap-3 min-w-[150px]">
                            <span className="text-[14px] font-semibold text-ink tabular-nums">
                              {totals.enrolled}
                              <span className="text-[12px] font-normal text-ink-3">
                                {' '}
                                / {totals.capacity}
                              </span>
                            </span>
                            <span className="text-[12px] text-ink-2 tabular-nums">
                              {totals.fillPct}%
                            </span>
                          </div>
                        </TD>
                        <TD className="whitespace-nowrap tabular-nums font-semibold text-ink">
                          {formatPesoCompact(totals.assessedTotal)}
                        </TD>
                        <TD className="whitespace-nowrap tabular-nums font-semibold text-ink">
                          {formatPesoCompact(totals.collectedTotal)}
                          <span className="ml-2 text-[12px] font-normal text-ink-3">
                            {totals.collectionRatePct}%
                          </span>
                        </TD>
                        <TD className="whitespace-nowrap tabular-nums font-semibold text-ink">
                          {totals.attendanceRatePct === null ? '—' : `${totals.attendanceRatePct}%`}
                        </TD>
                        <TD>
                          <Badge tone={totals.atRiskCount > 0 ? 'red' : 'gray'}>
                            {totals.atRiskCount}
                          </Badge>
                        </TD>
                      </TR>
                    )}
                  </>
                )}
              </TBody>
            </Table>
          </TableWrap>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[12px] text-ink-3" aria-live="polite">
              {filteredCampuses.length === 0
                ? 'No campuses match this search'
                : `Showing ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, filteredCampuses.length)} of ${filteredCampuses.length} campuses`}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-28">
                <Select
                  value={String(pageSize)}
                  onChange={(event) => {
                    setPageSize(Number(event.target.value));
                    setPage(1);
                  }}
                  aria-label="Campuses per page"
                >
                  <option value="10">10 rows</option>
                  <option value="25">25 rows</option>
                  <option value="50">50 rows</option>
                </Select>
              </div>
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>
                Previous
              </Button>
              <span className="min-w-20 text-center text-[12px] tabular-nums text-ink-2">
                Page {page} of {pageCount}
              </span>
              <Button variant="secondary" size="sm" disabled={page >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>
                Next
              </Button>
            </div>
          </div>

          <p className="mt-3 text-[12px] text-ink-3">
            At-risk counts a learner with at least one FINAL grade below 75 this year, or a
            last-30-day attendance rate under 75% (with enough marks to judge).
          </p>
        </section>
      )}
    </>
  );
}
