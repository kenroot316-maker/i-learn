'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  ProgressBar,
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
import {
  LEVEL_SHORT,
  attendanceTone,
  dayLabel,
  enrollmentLabel,
  enrollmentTone,
  percent,
  type OverviewPayload,
} from '@/components/registrar/types';

/** /registrar — enrollment counts per level + attendance for the day. */
export function OverviewPanel() {
  const { user, activeCampus } = useSession();
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const canWrite =
    user?.role === 'REGISTRAR' || user?.role === 'SUPER_ADMIN' || user?.role === 'CAMPUS_ADMIN';

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const payload = await api<OverviewPayload>('/academic/overview');
        if (!cancelled) {
          setData(payload);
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

  if (loading) {
    return (
      <>
        <PageHeader title="Registrar" sub="Loading the enrollment picture…" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} className="h-[104px] rounded-2xl" />
          ))}
        </div>
        <Skeleton className="mt-5 h-72 rounded-2xl" />
      </>
    );
  }

  if (error || !data) {
    return (
      <>
        <PageHeader title="Registrar" />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{error ?? 'The registrar overview could not be loaded.'}</ErrorNote>
          <Button variant="secondary" size="sm" onClick={() => setNonce((n) => n + 1)}>
            <Icon name="refresh" className="h-4 w-4" />
            Retry
          </Button>
        </div>
      </>
    );
  }

  const { counts, attendance, academicYear, activeTerm } = data;
  const fill = counts.capacity ? Math.round((counts.enrolled / counts.capacity) * 100) : 0;
  const empty = counts.sections === 0;

  return (
    <>
      <PageHeader
        title="Registrar"
        sub={
          <>
            {activeCampus?.name ?? 'Campus'} ·{' '}
            {academicYear ? `SY ${academicYear.code}` : 'No school year set'}
            {activeTerm ? ` · ${activeTerm.code} (${activeTerm.type.toLowerCase()})` : ''}
          </>
        }
      />

      {!canWrite && (
        <div className="mb-5 rounded-xl border border-hairline bg-surface/60 px-4 py-3 text-[13px] text-ink-2">
          Your role can read the registrar records but not change them.
        </div>
      )}

      {empty ? (
        <Card>
          <EmptyState
            icon="bookOpen"
            title="No sections for this school year yet"
            body="Create the school year, its quarters, then the sections and subjects before enrolling learners."
            action={
              <Link href="/registrar/academic">
                <Button>
                  <Icon name="plus" className="h-4 w-4" />
                  Set up academics
                </Button>
              </Link>
            }
          />
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Enrolled learners"
              value={counts.enrolled}
              icon="users"
              hint={`${counts.students} on the campus register`}
            />
            <StatCard
              label="Sections"
              value={counts.sections}
              icon="bookOpen"
              hint={`${counts.loads} subject loads`}
            />
            <StatCard
              label="Subjects"
              value={counts.subjects}
              icon="docText"
              hint={`${counts.capacity} seats across sections`}
            />
            <StatCard
              label={attendance.isToday ? 'Attendance today' : 'Attendance'}
              value={percent(attendance.rate)}
              icon="checkCircle"
              hint={
                attendance.marked
                  ? `${attendance.marked} marks · ${dayLabel(attendance.date)}`
                  : 'No attendance recorded yet'
              }
            />
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Level</TH>
                    <TH align="right">Sections</TH>
                    <TH align="right">Enrolled</TH>
                    <TH align="right">Capacity</TH>
                    <TH className="w-[26%]">Fill</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.levels.map((level) => {
                    const levelPct = level.capacity
                      ? Math.round((level.enrolled / level.capacity) * 100)
                      : 0;
                    return (
                      <TR key={`${level.levelType}:${level.gradeLevel}`}>
                        <TD>
                          <span className="font-medium text-ink">{level.gradeLevel}</span>
                          <span className="mt-0.5 block text-[12px] text-ink-3">
                            {LEVEL_SHORT[level.levelType] ?? level.levelType}
                          </span>
                        </TD>
                        <TD align="right">{level.sections}</TD>
                        <TD align="right">{level.enrolled}</TD>
                        <TD align="right">{level.capacity}</TD>
                        <TD>
                          <div className="flex items-center gap-2.5">
                            <ProgressBar value={levelPct} className="w-full" />
                            <span className="w-10 shrink-0 text-right text-[12px] text-ink-3 tabular-nums">
                              {levelPct}%
                            </span>
                          </div>
                        </TD>
                      </TR>
                    );
                  })}
                </TBody>
              </Table>
            </TableWrap>

            <div className="space-y-5">
              <Card>
                <CardHeader
                  title={attendance.isToday ? 'Attendance today' : 'Latest attendance'}
                  sub={
                    attendance.marked
                      ? `${dayLabel(attendance.date)} · ${attendance.marked} marks`
                      : dayLabel(attendance.date)
                  }
                />
                <div className="px-5 pb-5">
                  {attendance.marked === 0 ? (
                    <p className="text-[13px] text-ink-2">
                      Nothing recorded for this day yet. Faculty take attendance from the faculty
                      portal.
                    </p>
                  ) : (
                    <>
                      <p className="text-[32px] leading-none font-semibold tracking-tight tabular-nums">
                        {percent(attendance.rate)}
                      </p>
                      <p className="mt-1 text-[12px] text-ink-3">
                        Present or late, over {attendance.marked} marks
                      </p>
                      <dl className="mt-4 space-y-2.5">
                        {(
                          [
                            ['PRESENT', attendance.present],
                            ['LATE', attendance.late],
                            ['ABSENT', attendance.absent],
                            ['EXCUSED', attendance.excused],
                          ] as Array<[string, number]>
                        ).map(([status, count]) => (
                          <div key={status} className="flex items-center justify-between gap-3">
                            <dt>
                              <Badge tone={attendanceTone(status)}>
                                {status.charAt(0) + status.slice(1).toLowerCase()}
                              </Badge>
                            </dt>
                            <dd className="text-[14px] tabular-nums">{count}</dd>
                          </div>
                        ))}
                      </dl>
                    </>
                  )}
                </div>
              </Card>

              <Card>
                <CardHeader title="Enrollment status" sub={`SY ${academicYear?.code ?? '—'}`} />
                <div className="space-y-2.5 px-5 pb-5">
                  {data.statusCounts.map((row) => (
                    <div key={row.status} className="flex items-center justify-between gap-3">
                      <span>
                        <Badge tone={enrollmentTone(row.status)}>{enrollmentLabel(row.status)}</Badge>
                      </span>
                      <span className="text-[14px] tabular-nums">{row.count}</span>
                    </div>
                  ))}
                  <div className="mt-4 border-t border-hairline pt-3">
                    <div className="flex items-center justify-between gap-3 text-[13px] text-ink-2">
                      <span>Seat utilisation</span>
                      <span className="tabular-nums">
                        {counts.enrolled} / {counts.capacity}
                      </span>
                    </div>
                    <ProgressBar value={fill} className="mt-2" />
                  </div>
                </div>
              </Card>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Link href="/registrar/enrollment">
              <Button variant="secondary">
                <Icon name="clipboardCheck" className="h-4 w-4" />
                Enroll learners
              </Button>
            </Link>
            <Link href="/registrar/students">
              <Button variant="secondary">
                <Icon name="users" className="h-4 w-4" />
                Student directory
              </Button>
            </Link>
            <Link href="/registrar/reports">
              <Button variant="secondary">
                <Icon name="printer" className="h-4 w-4" />
                DepEd reports
              </Button>
            </Link>
          </div>
        </>
      )}
    </>
  );
}
