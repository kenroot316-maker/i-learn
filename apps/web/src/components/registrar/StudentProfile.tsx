'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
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
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatPeso } from '@/lib/format';
import {
  ATTENDANCE_LABELS,
  LEVEL_SHORT,
  attendanceTone,
  dayLabel,
  enrollmentLabel,
  enrollmentTone,
  percent,
  type ProfilePayload,
} from '@/components/registrar/types';

type Tab = 'grades' | 'attendance' | 'finance';

/** /registrar/students/[id] — the 360° learner profile. */
export function StudentProfile({ studentId }: { studentId: string }) {
  const [data, setData] = useState<ProfilePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('grades');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const payload = await api<ProfilePayload>(`/enrollment/students/${studentId}`);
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
  }, [studentId]);

  if (loading) {
    return (
      <>
        <PageHeader title="Learner profile" sub="Loading the 360° record…" />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <Skeleton className="h-96 rounded-2xl" />
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </>
    );
  }

  if (error || !data) {
    return (
      <>
        <PageHeader
          title="Learner profile"
          actions={
            <Link href="/registrar/students">
              <Button variant="secondary">
                <Icon name="arrowLeft" className="h-4 w-4" />
                Directory
              </Button>
            </Link>
          }
        />
        <ErrorNote>{error ?? 'That learner could not be loaded.'}</ErrorNote>
      </>
    );
  }

  const { student, current, guardians, attendance, grades, finance } = data;
  const attendance_ = attendance.summary;
  const hasGrades = grades.terms.length > 0;

  return (
    <>
      <PageHeader
        title={`${student.firstName} ${student.lastName}`}
        sub={
          <>
            LRN {student.lrn ?? '—'} · {current ? `${current.gradeLevel} · ${current.sectionName}` : 'Not enrolled'}
          </>
        }
        actions={
          <Link href="/registrar/students">
            <Button variant="secondary">
              <Icon name="arrowLeft" className="h-4 w-4" />
              Directory
            </Button>
          </Link>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Enrollment status"
          value={<span className="text-[20px]">{enrollmentLabel(current?.status ?? null)}</span>}
          icon="clipboardCheck"
          hint={current ? `SY ${current.academicYearCode}` : 'No enrollment on record'}
        />
        <StatCard
          label={`Attendance ${attendance_.month ? `· ${attendance_.month}` : ''}`}
          value={percent(attendance_.rate)}
          icon="checkCircle"
          hint={`${attendance_.total} marks this month`}
        />
        <StatCard
          label="Balance"
          value={<span className="text-[22px]">{formatPeso(finance.balance)}</span>}
          icon="wallet"
          hint={`${formatPeso(finance.paid)} paid of ${formatPeso(finance.assessmentTotal)}`}
        />
        <StatCard
          label="Guardians"
          value={guardians.length}
          icon="users"
          hint={guardians[0]?.name ?? 'No guardian on record'}
        />
      </div>

      <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-5">
          <Card>
            <CardHeader title="Learner information" />
            <div className="px-5 pb-5">
              <div className="flex items-center gap-3">
                <Avatar name={`${student.firstName} ${student.lastName}`} size="lg" />
                <div className="min-w-0">
                  <p className="font-medium text-ink">
                    {student.lastName}, {student.firstName}
                    {student.middleName ? ` ${student.middleName}` : ''}
                  </p>
                  <p className="mt-0.5 text-[13px] text-ink-2 tabular-nums">
                    {student.lrn ?? 'No LRN on record'}
                  </p>
                </div>
              </div>
              <dl className="mt-5 space-y-3 text-[13px]">
                <Row label="Sex" value={student.sex ?? '—'} />
                <Row
                  label="Birth date"
                  value={student.birthDate ? formatDate(student.birthDate) : '—'}
                />
                <Row label="Address" value={student.address ?? '—'} />
                <Row label="Contact" value={student.phone ?? student.email ?? '—'} />
                <Row label="Campus" value={student.campus?.name ?? '—'} />
                <Row
                  label="Class adviser"
                  value={current?.adviserName ?? '—'}
                />
                <Row
                  label="Level"
                  value={
                    current
                      ? `${LEVEL_SHORT[current.levelType] ?? current.levelType}${current.program ? ` · ${current.program}` : ''}`
                      : '—'
                  }
                />
              </dl>
            </div>
          </Card>

          <Card>
            <CardHeader title="Guardians" sub={`${guardians.length} on record`} />
            <div className="px-5 pb-5">
              {guardians.length === 0 ? (
                <p className="text-[13px] text-ink-2">No guardian is linked to this learner yet.</p>
              ) : (
                <ul className="space-y-3.5">
                  {guardians.map((guardian) => (
                    <li key={`${guardian.name}-${guardian.relationship}`}>
                      <p className="text-[14px] font-medium text-ink">{guardian.name}</p>
                      <p className="mt-0.5 text-[12px] text-ink-2">
                        {guardian.relationship}
                        {guardian.occupation ? ` · ${guardian.occupation}` : ''}
                      </p>
                      <p className="mt-0.5 text-[12px] text-ink-3 tabular-nums">
                        {guardian.phone ?? guardian.email ?? 'No contact on file'}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="Enrollment history" sub={`${data.enrollments.length} records`} />
            <div className="px-5 pb-5">
              {data.enrollments.length === 0 ? (
                <p className="text-[13px] text-ink-2">This learner has never been enrolled.</p>
              ) : (
                <ol className="space-y-4">
                  {data.enrollments.map((enrollment) => (
                    <li key={enrollment.id} className="flex gap-3">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-ink-3" />
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-ink">
                          {enrollment.section.gradeLevel} · {enrollment.section.name}
                        </p>
                        <p className="mt-0.5 text-[12px] text-ink-2">
                          SY {enrollment.academicYear.code} · {enrollment.section.levelType}
                        </p>
                        <div className="mt-1.5">
                          <Badge tone={enrollmentTone(enrollment.status)}>
                            {enrollmentLabel(enrollment.status)}
                          </Badge>
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </Card>
        </div>

        <div className="min-w-0">
          <div className="mb-4">
            <Tabs
              value={tab}
              onChange={setTab}
              tabs={[
                { value: 'grades', label: 'Grades' },
                { value: 'attendance', label: 'Attendance' },
                { value: 'finance', label: 'Balance' },
              ]}
            />
          </div>

          {tab === 'grades' &&
            (!hasGrades ? (
              <Card>
                <EmptyState
                  icon="chartBar"
                  title="No grades recorded yet"
                  body="Grades appear here once the faculty finalise a quarter or semester for this learner."
                />
              </Card>
            ) : (
              <div className="space-y-5">
                {grades.terms.map((term) => (
                  <Card key={term.id}>
                    <CardHeader
                      title={`${term.code} · SY ${term.academicYearCode}`}
                      sub={`${formatDate(term.startsAt)} – ${formatDate(term.endsAt)}`}
                      action={
                        term.gwa !== null ? (
                          <span className="text-right">
                            <span className="block text-[12px] text-ink-3">General average</span>
                            <span className="text-[17px] font-semibold tabular-nums">
                              {term.gwa.toFixed(2)}
                            </span>
                          </span>
                        ) : undefined
                      }
                    />
                    <div className="-mt-1">
                      <TableWrap className="rounded-none border-x-0 border-b-0">
                        <Table>
                          <THead>
                            <TR>
                              <TH>Subject</TH>
                              <TH align="right">WW</TH>
                              <TH align="right">PT</TH>
                              <TH align="right">QA</TH>
                              <TH align="right">Final</TH>
                              <TH>Remarks</TH>
                            </TR>
                          </THead>
                          <TBody>
                            {term.subjects.map((subject) => {
                              const component = (code: string) =>
                                subject.components.find((c) => c.component === code) ?? null;
                              const ww = component('WW');
                              const pt = component('PT');
                              const qa = component('QA');
                              const finalRow = component('FINAL');
                              return (
                                <TR key={subject.subjectId}>
                                  <TD>
                                    <span className="font-medium text-ink">{subject.code}</span>
                                    <span className="mt-0.5 block text-[12px] text-ink-3">
                                      {subject.name}
                                      {subject.units ? ` · ${subject.units} units` : ''}
                                    </span>
                                  </TD>
                                  <TD align="right">{scoreOf(ww)}</TD>
                                  <TD align="right">{scoreOf(pt)}</TD>
                                  <TD align="right">{scoreOf(qa)}</TD>
                                  <TD align="right">
                                    {subject.final !== null ? subject.final.toFixed(2) : '—'}
                                  </TD>
                                  <TD className="text-[13px] text-ink-2">
                                    {finalRow?.remarks ?? '—'}
                                  </TD>
                                </TR>
                              );
                            })}
                          </TBody>
                        </Table>
                      </TableWrap>
                    </div>
                  </Card>
                ))}
              </div>
            ))}

          {tab === 'attendance' && (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard label="Present" value={attendance_.PRESENT} hint={`of ${attendance_.total} marks`} />
                <StatCard label="Late" value={attendance_.LATE} />
                <StatCard label="Absent" value={attendance_.ABSENT} />
                <StatCard label="Excused" value={attendance_.EXCUSED} />
              </div>
              <Card>
                <CardHeader
                  title="Recent attendance"
                  sub={`${attendance.recent.length} most recent records`}
                />
                {attendance.recent.length === 0 ? (
                  <EmptyState
                    icon="checkCircle"
                    title="No attendance recorded"
                    body="Daily and subject attendance for this learner will appear here."
                  />
                ) : (
                  <TableWrap className="rounded-none border-x-0 border-b-0">
                    <Table>
                      <THead>
                        <TR>
                          <TH>Date</TH>
                          <TH>Subject</TH>
                          <TH>Status</TH>
                          <TH>Note</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {attendance.recent.map((record) => (
                          <TR key={record.id}>
                            <TD className="whitespace-nowrap text-ink-2">
                              {dayLabel(record.date.slice(0, 10))}
                            </TD>
                            <TD>
                              {record.subjectCode ? (
                                <>
                                  <span className="font-medium text-ink">{record.subjectCode}</span>
                                  <span className="mt-0.5 block text-[12px] text-ink-3">
                                    {record.subjectName}
                                  </span>
                                </>
                              ) : (
                                <span className="text-ink-2">Homeroom</span>
                              )}
                            </TD>
                            <TD>
                              <Badge tone={attendanceTone(record.status)}>
                                {ATTENDANCE_LABELS[record.status] ?? record.status}
                              </Badge>
                            </TD>
                            <TD className="text-[13px] text-ink-2">{record.note ?? '—'}</TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </TableWrap>
                )}
              </Card>
            </div>
          )}

          {tab === 'finance' && (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-3">
                <StatCard
                  label="Charged"
                  value={<span className="text-[22px]">{formatPeso(finance.assessmentTotal)}</span>}
                  icon="docText"
                />
                <StatCard
                  label="Paid"
                  value={<span className="text-[22px]">{formatPeso(finance.paid)}</span>}
                  icon="banknote"
                />
                <StatCard
                  label="Balance"
                  value={<span className="text-[22px]">{formatPeso(finance.balance)}</span>}
                  icon="wallet"
                />
              </div>

              <Card>
                <CardHeader title="Fee charges" sub={`${finance.assessments.length} on record`} />
                {finance.assessments.length === 0 ? (
                  <EmptyState
                    icon="docText"
                    title="No fee charges yet"
                    body="Fee charges raised by the business office will show up here."
                  />
                ) : (
                  <TableWrap className="rounded-none border-x-0 border-b-0">
                    <Table>
                      <THead>
                        <TR>
                          <TH>School year</TH>
                          <TH align="right">Total</TH>
                          <TH align="right">Paid</TH>
                          <TH align="right">Balance</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {finance.assessments.map((assessment) => (
                          <TR key={assessment.id}>
                            <TD className="text-ink-2">{assessment.academicYear.code}</TD>
                            <TD align="right">{formatPeso(assessment.total)}</TD>
                            <TD align="right">{formatPeso(assessment.paid)}</TD>
                            <TD align="right">{formatPeso(assessment.balance)}</TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </TableWrap>
                )}
              </Card>

              <Card>
                <CardHeader title="Payments" sub={`${finance.payments.length} receipts`} />
                {finance.payments.length === 0 ? (
                  <div className="pb-2">
                    <EmptyState
                      icon="banknote"
                      title="No payments on record"
                      body="Official receipts issued to this learner will appear here."
                    />
                  </div>
                ) : (
                  <TableWrap className="rounded-none border-x-0 border-b-0">
                    <Table>
                      <THead>
                        <TR>
                          <TH>OR number</TH>
                          <TH>Paid</TH>
                          <TH>Method</TH>
                          <TH align="right">Amount</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {finance.payments.map((payment) => (
                          <TR key={payment.id}>
                            <TD className="font-medium text-ink tabular-nums">{payment.orNumber}</TD>
                            <TD className="whitespace-nowrap text-ink-2">
                              {formatDate(payment.paidAt)}
                            </TD>
                            <TD className="text-ink-2">{payment.method.replace(/_/g, ' ')}</TD>
                            <TD align="right">{formatPeso(payment.amount)}</TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </TableWrap>
                )}
              </Card>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="text-ink-2">{label}</dt>
      <dd className="max-w-[62%] text-right text-ink">{value}</dd>
    </div>
  );
}

function scoreOf(cell: { rawScore: number | null; baseScore: number | null } | null): string {
  if (!cell || cell.rawScore === null) return '—';
  return cell.baseScore && cell.baseScore !== 100
    ? `${cell.rawScore}/${cell.baseScore}`
    : String(cell.rawScore);
}
