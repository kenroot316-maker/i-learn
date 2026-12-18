'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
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
  Field,
  IconButton,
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
  Tabs,
  Textarea,
  Toggle,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatPeso } from '@/lib/format';
import { useSession } from '@/lib/session';
import {
  ATTENDANCE_LABELS,
  LEVEL_SHORT,
  attendanceTone,
  canWriteRegistrar,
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

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div className="space-y-5">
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

          {/* Item #14 (C12): the registrar's transferee credit evaluation —
              self-contained card; fetches its own endpoint so the 360° payload
              above stays untouched. */}
          <TransfereeEvaluationCard studentId={student.id} />
        </div>

        <div>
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

/* --------------------- transferee evaluation (item #14, C12) ---------------- */

/**
 * The registrar's credit-evaluation sheet for one transferee (item #14, C12 —
 * NET-NEW: absent on both sides; the shape below is the honest minimum).
 * Self-contained: fetches its own endpoint on mount so the 360° payload above
 * stays untouched, and renders in the profile's left column beside the
 * enrollment history it complements. The edit affordance rides
 * canWriteRegistrar — the same SA/CA/REG gate every other registrar mutation
 * uses — so leadership reads the sheet but never sees a button that 403s.
 */
interface TransfereeCreditLine {
  id: string;
  subjectName: string;
  gradeLevel: string | null;
  grade: string | null;
  units: number | null;
  credited: boolean;
  note: string | null;
}

interface TransfereeEvaluationSheet {
  id: string;
  previousSchool: string;
  /** PENDING | COMPLETED — the API stamps the signature on COMPLETED only. */
  status: string;
  notes: string | null;
  evaluatedByName: string | null;
  evaluatedAt: string | null;
  updatedAt: string;
  credits: TransfereeCreditLine[];
}

function TransfereeEvaluationCard({ studentId }: { studentId: string }) {
  const { user } = useSession();
  const canWrite = canWriteRegistrar(user?.role);

  // undefined = still loading; null = the API answered "no sheet yet" —
  // the two must render differently (skeleton vs honest empty state).
  const [sheet, setSheet] = useState<TransfereeEvaluationSheet | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const payload = await api<{ evaluation: TransfereeEvaluationSheet | null }>(
        `/enrollment/students/${studentId}/transferee-evaluation`,
      );
      setSheet(payload.evaluation ?? null);
    } catch (e) {
      setError((e as Error).message);
      setSheet(null);
    }
  }, [studentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const creditedCount = sheet ? sheet.credits.filter((line) => line.credited).length : 0;
  const creditedUnits = sheet
    ? sheet.credits.reduce((sum, line) => sum + (line.credited ? (line.units ?? 0) : 0), 0)
    : 0;

  return (
    <Card>
      <CardHeader
        title="Transferee evaluation"
        sub={
          sheet
            ? sheet.status === 'COMPLETED'
              ? 'Signed off — credits decided'
              : 'Draft — not yet signed off'
            : 'Credit evaluation for learners transferring in'
        }
        action={
          canWrite ? (
            <Button variant="secondary" size="sm" onClick={() => setEditOpen(true)}>
              <Icon name="clipboardCheck" className="h-4 w-4" />
              {sheet ? 'Edit evaluation' : 'Record evaluation'}
            </Button>
          ) : undefined
        }
      />
      <div className="px-5 pb-5">
        {error && (
          <div className="mb-3">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}
        {note && (
          <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-success">
            <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{note}</span>
            <IconButton
              icon="x"
              label="Dismiss note"
              onClick={() => setNote(null)}
              className="ml-auto shrink-0"
            />
          </div>
        )}
        {sheet === undefined ? (
          <Skeleton className="h-24 w-full" />
        ) : sheet === null ? (
          <p className="text-[13px] text-ink-2">
            No evaluation on record yet. When this learner transfers in from another school, the
            registrar records here which subjects presented are credited toward this campus's
            program — and which are not, with the reason.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="space-y-3 text-[13px]">
              <div className="flex items-start justify-between gap-4">
                <dt className="text-ink-2">Previous school</dt>
                <dd className="max-w-[62%] text-right text-ink">{sheet.previousSchool}</dd>
              </div>
              <div className="flex items-start justify-between gap-4">
                <dt className="text-ink-2">Status</dt>
                <dd className="flex items-center gap-2 text-right">
                  <Badge tone={sheet.status === 'COMPLETED' ? 'green' : 'amber'}>
                    {sheet.status === 'COMPLETED' ? 'Completed' : 'Pending'}
                  </Badge>
                  {sheet.status === 'COMPLETED' && sheet.evaluatedByName && (
                    <span className="text-ink-3">
                      {sheet.evaluatedByName}
                      {sheet.evaluatedAt ? ` · ${formatDate(sheet.evaluatedAt)}` : ''}
                    </span>
                  )}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-4">
                <dt className="text-ink-2">Credits granted</dt>
                <dd className="text-right tabular-nums text-ink">
                  {creditedCount}/{sheet.credits.length} subjects
                  {creditedUnits > 0 ? ` · ${creditedUnits} units` : ''}
                </dd>
              </div>
              {sheet.notes && (
                <div>
                  <dt className="text-ink-2">Notes</dt>
                  <dd className="mt-1 whitespace-pre-wrap text-ink-2">{sheet.notes}</dd>
                </div>
              )}
            </div>

            {sheet.credits.length > 0 && (
              <div>
                <p className="mb-2 text-[12px] font-medium uppercase tracking-[0.08em] text-ink-3">
                  Subjects presented
                </p>
                <div className="max-h-64 overflow-y-auto rounded-xl border border-hairline">
                  <ul className="divide-y divide-hairline">
                    {sheet.credits.map((line) => (
                      <li
                        key={line.id}
                        className="flex items-start justify-between gap-3 px-3.5 py-2.5"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] font-medium text-ink">
                            {line.subjectName}
                          </span>
                          <span className="block truncate text-[12px] text-ink-3">
                            {[
                              line.gradeLevel,
                              line.grade ? `grade ${line.grade}` : null,
                              line.units !== null ? `${line.units} units` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ') || 'No prior record detail'}
                          </span>
                          {line.note && !line.credited && (
                            <span className="mt-0.5 block text-[12px] text-danger">{line.note}</span>
                          )}
                        </span>
                        <Badge tone={line.credited ? 'green' : 'gray'}>
                          {line.credited ? 'Credited' : 'Not credited'}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </div>
        )}

      <TransfereeEvaluationModal
        open={editOpen}
        studentId={studentId}
        sheet={sheet ?? null}
        onClose={() => setEditOpen(false)}
        onSaved={(message) => {
          setEditOpen(false);
          setNote(message);
          void load();
        }}
      />
      </div>
    </Card>
  );
}

/** One editable credit line in the evaluation sheet editor. */
interface CreditDraft {
  subjectName: string;
  gradeLevel: string;
  grade: string;
  /** Input string — parsed on save (0–12, halves allowed). */
  units: string;
  credited: boolean;
  note: string;
}

/**
 * The sheet editor. Seeds from the loaded sheet (or a blank draft), validates
 * locally, then POSTs the WHOLE sheet — matching the API's wholesale-replace
 * contract, so the profile card after save is exactly what this form held.
 */
function TransfereeEvaluationModal({
  open,
  studentId,
  sheet,
  onClose,
  onSaved,
}: {
  open: boolean;
  studentId: string;
  sheet: TransfereeEvaluationSheet | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [previousSchool, setPreviousSchool] = useState('');
  const [status, setStatus] = useState<'PENDING' | 'COMPLETED'>('PENDING');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<CreditDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fresh draft per open, seeded from the loaded sheet (or blank) — the
  // picker/modals convention: re-arming on open discards stale edits.
  useEffect(() => {
    if (!open) return;
    setPreviousSchool(sheet?.previousSchool ?? '');
    setStatus(sheet?.status === 'COMPLETED' ? 'COMPLETED' : 'PENDING');
    setNotes(sheet?.notes ?? '');
    setLines(
      (sheet?.credits ?? []).map((line) => ({
        subjectName: line.subjectName,
        gradeLevel: line.gradeLevel ?? '',
        grade: line.grade ?? '',
        units: line.units === null ? '' : String(line.units),
        credited: line.credited,
        note: line.note ?? '',
      })),
    );
    setSaving(false);
    setError(null);
  }, [open, sheet]);

  function addLine() {
    setLines((current) => [
      ...current,
      { subjectName: '', gradeLevel: '', grade: '', units: '', credited: true, note: '' },
    ]);
  }

  function patchLine(index: number, patch: Partial<CreditDraft>) {
    setLines((current) =>
      current.map((line, i) => (i === index ? { ...line, ...patch } : line)),
    );
  }

  function removeLine(index: number) {
    setLines((current) => current.filter((_, i) => i !== index));
  }

  async function save() {
    if (!previousSchool.trim()) {
      setError('Name the school the credits are presented from.');
      return;
    }
    const parsed = lines.map((line) => {
      const rawUnits = line.units.trim();
      return {
        subjectName: line.subjectName.trim(),
        gradeLevel: line.gradeLevel.trim() || undefined,
        grade: line.grade.trim() || undefined,
        units: rawUnits ? Number(rawUnits) : undefined,
        credited: line.credited,
        note: line.note.trim() || undefined,
      };
    });
    const nameless = parsed.findIndex((line) => !line.subjectName);
    if (nameless >= 0) {
      setError(`Line ${nameless + 1}: every subject needs a name.`);
      return;
    }
    const badUnits = parsed.findIndex(
      (line) =>
        line.units !== undefined &&
        (!Number.isFinite(line.units) || line.units < 0 || line.units > 12),
    );
    if (badUnits >= 0) {
      setError(`Line ${badUnits + 1}: units must be between 0 and 12.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api(`/enrollment/students/${studentId}/transferee-evaluation`, {
        method: 'POST',
        body: JSON.stringify({
          previousSchool: previousSchool.trim(),
          status,
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          credits: parsed,
        }),
      });
      onSaved(
        status === 'COMPLETED'
          ? `Evaluation signed off — ${parsed.filter((line) => line.credited).length}/${parsed.length} subjects credited.`
          : 'Evaluation saved as a draft — sign it off when the review is done.',
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title="Transferee credit evaluation"
      sub="One sheet per learner — record which subjects presented are credited, and which are not."
      width="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button loading={saving} onClick={save}>
            Save evaluation
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Previous school" required>
            <Input
              value={previousSchool}
              onChange={(e) => setPreviousSchool(e.target.value)}
              maxLength={160}
              placeholder="e.g. St. Mary's Academy"
            />
          </Field>
          <Field label="Status" hint="COMPLETED stamps the sign-off with your account and the time.">
            <Select
              value={status}
              onChange={(e) => setStatus(e.target.value === 'COMPLETED' ? 'COMPLETED' : 'PENDING')}
            >
              <option value="PENDING">Pending — being worked on</option>
              <option value="COMPLETED">Completed — signed off</option>
            </Select>
          </Field>
        </div>

        <Field
          label="Notes"
          hint="Optional — overall remarks shown on the profile card."
        >
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            maxLength={1000}
          />
        </Field>

        <div>
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="text-[13px] font-medium text-ink">Subjects presented</p>
            <Button variant="ghost" size="sm" onClick={addLine} disabled={saving}>
              <Icon name="plus" className="h-4 w-4" />
              Add line
            </Button>
          </div>
          {lines.length === 0 ? (
            <p className="rounded-xl border border-hairline px-4 py-6 text-center text-[13px] text-ink-3">
              No subject lines yet — add one per subject on the learner's prior record.
            </p>
          ) : (
            <div className="max-h-72 space-y-3 overflow-y-auto rounded-xl border border-hairline p-3">
              {lines.map((line, index) => (
                <div
                  key={index}
                  className="rounded-lg border border-hairline bg-surface/50 p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <Field
                      label={`Line ${index + 1} — subject`}
                      required
                      className="min-w-0 flex-1"
                    >
                      <Input
                        value={line.subjectName}
                        onChange={(e) => patchLine(index, { subjectName: e.target.value })}
                        maxLength={160}
                        placeholder="e.g. Algebra I"
                      />
                    </Field>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove line ${index + 1}`}
                      onClick={() => removeLine(index)}
                      disabled={saving}
                      className="mt-6 shrink-0"
                    >
                      <Icon name="trash" className="h-4 w-4" />
                    </Button>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <Field label="Prior grade level">
                      <Input
                        value={line.gradeLevel}
                        onChange={(e) => patchLine(index, { gradeLevel: e.target.value })}
                        maxLength={60}
                        placeholder="G8"
                      />
                    </Field>
                    <Field label="Grade presented">
                      <Input
                        value={line.grade}
                        onChange={(e) => patchLine(index, { grade: e.target.value })}
                        maxLength={60}
                        placeholder="88"
                      />
                    </Field>
                    <Field label="Units">
                      <Input
                        type="number"
                        min={0}
                        max={12}
                        step="0.5"
                        value={line.units}
                        onChange={(e) => patchLine(index, { units: e.target.value })}
                        placeholder="3"
                      />
                    </Field>
                    <div className="flex items-end gap-2 pb-1">
                      <Toggle
                        checked={line.credited}
                        onChange={(next) => patchLine(index, { credited: next })}
                        label={`Line ${index + 1} credited`}
                      />
                      <span className="text-[12px] text-ink-2">
                        {line.credited ? 'Credited' : 'Not credited'}
                      </span>
                    </div>
                  </div>
                  {!line.credited && (
                    <Field
                      label="Reason not credited"
                      hint="Shown on the profile card under the line."
                      className="mt-2"
                    >
                      <Input
                        value={line.note}
                        onChange={(e) => patchLine(index, { note: e.target.value })}
                        maxLength={280}
                        placeholder="e.g. below the 75 bar"
                      />
                    </Field>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {error && <ErrorNote>{error}</ErrorNote>}
        <p className="text-[12px] text-ink-3">
          Saving replaces the whole sheet's subject lines — the card on the learner's profile is
          exactly what this form holds.
        </p>
      </div>
    </Modal>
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
