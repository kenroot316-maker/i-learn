'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Field,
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
import { api, apiText, downloadText } from '@/lib/api';
import { useSession } from '@/lib/session';

/**
 * The Stats + Masterlist views of the enrollment console (Wave 6 parity).
 *
 * Stats folds two feeds together: the campus-wide numbers for the selected
 * year (totals, per-level fill) and — when the year has a season — that
 * season's per-grade fill plus the admissions intake funnel.
 * Masterlist is the school-wide SF1-style roster with a CSV download; the
 * JSON feed and the CSV share filters and the 5000-row export cap, and the
 * export is audited server-side.
 */

/** Full enrollment movement — mirrors the API's ENROLLMENT_WRITE. */
const ENROLLMENT_WRITE_ROLES = ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR'];

/* --------------------------------- types ---------------------------------- */

interface CampusStats {
  academicYear: { id: string; code: string };
  totals: {
    enrolled: number;
    male: number;
    female: number;
    capacity: number;
    utilization: number;
    new: number;
    returning: number;
  };
  perLevelType: Array<{
    levelType: string;
    enrolled: number;
    male: number;
    female: number;
    capacity: number;
    utilization: number;
  }>;
}

interface PeriodStats {
  period: {
    id: string;
    name: string;
    status: string;
    academicYear: { id: string; code: string };
  };
  perGrade: Array<{
    gradeLevel: string;
    headcount: number;
    capacity: number;
    male: number;
    female: number;
    sections: Array<{ id: string; name: string; fill: number; capacity: number }>;
  }>;
  newVsReturning: { new: number; returning: number };
  funnel: Array<{ status: string; count: number }>;
  totals: {
    enrolled: number;
    male: number;
    female: number;
    capacity: number;
    utilization: number;
  };
}

interface MasterlistReport {
  academicYear: { id: string; code: string };
  rows: Array<{
    lrn: string | null;
    name: string;
    sex: string | null;
    birthDate: string | null;
    age: number | null;
    gradeLevel: string;
    sectionName: string;
    guardianName: string | null;
    guardianPhone: string | null;
    status: string;
  }>;
  summary: { male: number; female: number; total: number };
}

interface PeriodRowLite {
  id: string;
  name: string;
  status: string;
  academicYear: { id: string; code: string };
}

const FUNNEL_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under review',
  NEEDS_DOCUMENTS: 'Needs documents',
  EXAM_SCHEDULED: 'Exam scheduled',
  WAITLISTED: 'Waitlisted',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  ENROLLED: 'Enrolled',
  WITHDRAWN: 'Withdrawn',
  EXPIRED: 'Expired',
};

const pct = (value: number) => `${Math.round(value * 100)}%`;

/* ------------------------------- Stats view ------------------------------- */

export function EnrollmentStatsView({ years, yearId }: { years: Array<{ id: string; code: string }>; yearId: string }) {
  const [campus, setCampus] = useState<CampusStats | null>(null);
  const [periods, setPeriods] = useState<PeriodRowLite[] | null>(null);
  const [periodStats, setPeriodStats] = useState<PeriodStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const stats = await api<CampusStats>(
          yearId ? `/enrollment/stats?academicYearId=${yearId}` : '/enrollment/stats',
        );
        const seasonRows = await api<PeriodRowLite[]>('/enrollment/periods');
        if (cancelled) return;
        setCampus(stats);
        setPeriods(seasonRows);
        setError(null);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [yearId]);

  // The season of the selected year (if any) drives the per-grade view.
  const season = useMemo(
    () => (periods ?? []).find((row) => row.academicYear.id === yearId) ?? null,
    [periods, yearId],
  );

  useEffect(() => {
    if (!season) {
      setPeriodStats(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const stats = await api<PeriodStats>(`/enrollment/periods/${season.id}/stats`);
        if (!cancelled) setPeriodStats(stats);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [season]);

  if (loading) return <Skeleton className="h-96 rounded-2xl" />;
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!campus) return null;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Enrolled" value={campus.totals.enrolled} icon="users" hint={`SY ${campus.academicYear.code}`} />
        <StatCard label="Male / Female" value={`${campus.totals.male} / ${campus.totals.female}`} icon="user" />
        <StatCard
          label="Seats used"
          value={`${campus.totals.enrolled}/${campus.totals.capacity}`}
          icon="building"
          hint={pct(campus.totals.utilization) + ' utilization'}
        />
        <StatCard
          label="New / Returning"
          value={`${campus.totals.new} / ${campus.totals.returning}`}
          icon="arrowRight"
          hint="Returning counts PROMOTION-sourced enrollments"
        />
      </div>

      <Card>
        <CardHeader title="Fill by level" sub={`Every ENROLLED learner of SY ${campus.academicYear.code} against section capacity.`} />
        {campus.perLevelType.length === 0 ? (
          <EmptyState icon="grid" title="No enrollments yet" body="Enroll learners into sections to see the fill." />
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Level</TH>
                  <TH className="text-right">Enrolled</TH>
                  <TH className="text-right">Capacity</TH>
                  <TH className="text-right">Utilization</TH>
                  <TH className="text-right">Male</TH>
                  <TH className="text-right">Female</TH>
                </TR>
              </THead>
              <TBody>
                {campus.perLevelType.map((level) => (
                  <TR key={level.levelType}>
                    <TD>{level.levelType}</TD>
                    <TD className="text-right tabular-nums">{level.enrolled}</TD>
                    <TD className="text-right tabular-nums">{level.capacity}</TD>
                    <TD className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        <ProgressBar value={level.utilization * 100} className="w-16" />
                        <span className="text-[12px] tabular-nums text-ink-2">{pct(level.utilization)}</span>
                      </div>
                    </TD>
                    <TD className="text-right tabular-nums">{level.male}</TD>
                    <TD className="text-right tabular-nums">{level.female}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        )}
      </Card>

      {season && periodStats && (
        <Card>
          <CardHeader
            title={`Season: ${periodStats.period.name}`}
            sub={`Per-grade headcount against capacity for SY ${periodStats.period.academicYear.code}.`}
          />
          {periodStats.perGrade.length === 0 ? (
            <EmptyState icon="grid" title="No enrollments in this season's year" body="Promote or enroll learners to see the per-grade fill." />
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Grade</TH>
                    <TH className="text-right">Headcount</TH>
                    <TH className="text-right">Capacity</TH>
                    <TH className="text-right">Male</TH>
                    <TH className="text-right">Female</TH>
                    <TH>Sections</TH>
                  </TR>
                </THead>
                <TBody>
                  {periodStats.perGrade.map((grade) => (
                    <TR key={grade.gradeLevel}>
                      <TD className="font-medium">{grade.gradeLevel}</TD>
                      <TD className="text-right tabular-nums">{grade.headcount}</TD>
                      <TD className="text-right tabular-nums">{grade.capacity}</TD>
                      <TD className="text-right tabular-nums">{grade.male}</TD>
                      <TD className="text-right tabular-nums">{grade.female}</TD>
                      <TD>
                        <div className="flex flex-wrap gap-1.5">
                          {grade.sections.map((section) => (
                            <Badge key={section.id} tone="gray">
                              {section.name} {section.fill}/{section.capacity}
                            </Badge>
                          ))}
                        </div>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </Card>
      )}

      {season && periodStats && (
        <Card>
          <CardHeader title="Intake funnel" sub="Application statuses across the campus, in pipeline order." />
          <div className="grid grid-cols-2 gap-2 p-5 sm:grid-cols-4 lg:grid-cols-6">
            {periodStats.funnel.map((row) => (
              <div key={row.status} className="rounded-xl bg-surface px-3 py-2.5">
                <p className="text-[11px] font-medium uppercase tracking-wide text-ink-3">
                  {FUNNEL_LABELS[row.status] ?? row.status}
                </p>
                <p className="mt-1 text-[20px] font-semibold tabular-nums text-ink">{row.count}</p>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

/* ----------------------------- Masterlist view ---------------------------- */

export function MasterlistView({ years, yearId }: { years: Array<{ id: string; code: string }>; yearId: string }) {
  const { user } = useSession();
  const canWrite = !!user && ENROLLMENT_WRITE_ROLES.includes(user.role);
  const [ayId, setAyId] = useState(yearId || years[0]?.id || '');
  const [gradeLevel, setGradeLevel] = useState('');
  const [report, setReport] = useState<MasterlistReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setAyId(yearId || years[0]?.id || '');
  }, [yearId, years]);

  useEffect(() => {
    if (!ayId) return;
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const params = new URLSearchParams({ academicYearId: ayId });
        if (gradeLevel.trim()) params.set('gradeLevel', gradeLevel.trim());
        const payload = await api<MasterlistReport>(`/enrollment/masterlist?${params}`);
        if (!cancelled) {
          setReport(payload);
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
  }, [ayId, gradeLevel]);

  async function exportCsv() {
    if (!report) return;
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ academicYearId: ayId });
      if (gradeLevel.trim()) params.set('gradeLevel', gradeLevel.trim());
      const csv = await apiText(`/enrollment/masterlist.csv?${params}`);
      downloadText(`masterlist-${report.academicYear.code}.csv`, csv);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="School year" className="w-[200px]">
            <Select value={ayId} onChange={(event) => setAyId(event.target.value)}>
              {years.map((year) => (
                <option key={year.id} value={year.id}>
                  SY {year.code}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Grade level" className="w-[160px]" hint="e.g. G7 — empty = all grades">
            <input
              className="h-9 w-full rounded-lg border border-line bg-white px-3 text-[13px] text-ink outline-none focus:border-ink-3"
              value={gradeLevel}
              onChange={(event) => setGradeLevel(event.target.value)}
              placeholder="All grades"
            />
          </Field>
          <div className="ml-auto">
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void exportCsv()} disabled={!report || report.rows.length === 0}>
              Download CSV
            </Button>
          </div>
        </div>
        {report && (
          <p className="mt-3 text-[13px] text-ink-2">
            SY {report.academicYear.code} — {report.summary.total} learners ({report.summary.male} male,{' '}
            {report.summary.female} female). The CSV download is audited and capped at 5,000 rows.
          </p>
        )}
      </Card>

      {loading ? (
        <Skeleton className="h-72 rounded-2xl" />
      ) : error ? (
        <ErrorNote>{error}</ErrorNote>
      ) : report && report.rows.length > 0 ? (
        <Card>
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH className="text-right">#</TH>
                  <TH>LRN</TH>
                  <TH>Name</TH>
                  <TH>Sex</TH>
                  <TH>Birth date</TH>
                  <TH className="text-right">Age</TH>
                  <TH>Grade</TH>
                  <TH>Section</TH>
                  <TH>Guardian</TH>
                  <TH>Guardian phone</TH>
                </TR>
              </THead>
              <TBody>
                {report.rows.map((row, index) => (
                  <TR key={`${row.lrn ?? 'row'}-${index}`}>
                    <TD className="text-right tabular-nums">{index + 1}</TD>
                    <TD className="tabular-nums">{row.lrn ?? '—'}</TD>
                    <TD className="font-medium">{row.name}</TD>
                    <TD>{row.sex ?? '—'}</TD>
                    <TD>{row.birthDate ?? '—'}</TD>
                    <TD className="text-right tabular-nums">{row.age ?? '—'}</TD>
                    <TD>{row.gradeLevel}</TD>
                    <TD>{row.sectionName}</TD>
                    <TD>{row.guardianName ?? '—'}</TD>
                    <TD className="tabular-nums">{row.guardianPhone ?? '—'}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        </Card>
      ) : (
        <Card>
          <EmptyState
            icon="users"
            title="No enrolled learners match"
            body="Adjust the school year or grade filter, or enroll learners first."
          />
        </Card>
      )}
      {canWrite && report && report.rows.length > 0 && (
        <p className="px-1 text-[12px] text-ink-3">
          Sorted grade order then family name — the printed SF1 ordering.
        </p>
      )}
    </div>
  );
}
