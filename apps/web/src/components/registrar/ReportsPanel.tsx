'use client';

import { useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { RetryButton } from '@/components/portal/retry';
import {
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  Select,
  Skeleton,
  Tabs,
} from '@/components/ui';
import { api, apiText, downloadText } from '@/lib/api';
import { formatDate } from '@/lib/format';
import {
  ATTENDANCE_LABELS,
  LEVEL_SHORT,
  TERM_TYPE_LABELS,
  downloadCsv,
  monthIso,
  useDebounced,
  type DirectoryRow,
  type OverviewPayload,
  type SectionRow,
  type Sf1Payload,
  type Sf2Payload,
  type TermRef,
} from '@/components/registrar/types';
import {
  Sf9Card,
  Sf10Sheet,
  Sf5Sheet,
  Sf6Sheet,
} from '@/components/registrar/reports/sheets';
import {
  fileSafe,
  type EnrollmentOption,
  type Sf10Payload,
  type Sf5Payload,
  type Sf6Payload,
  type Sf9Payload,
} from '@/components/registrar/reports/types';
import { useSubjectGroups } from '@/components/grading/useSubjectGroups';

type Report = 'sf1' | 'sf2' | 'sf9' | 'sf10' | 'sf5' | 'sf6';
/** SF9 scope — one learner's card, or the whole section's class set. */
type Sf9Scope = 'single' | 'class';

/**
 * DepEd school forms in print — function name leads, form code in parentheses
 * (canonical glossary, worklog 11-prep). SF1/SF2 print from their live
 * endpoints; SF9 (single + class set), SF10, SF5, SF6 read the locked,
 * already-transmuted grade rows.
 */
const REPORT_TABS: ReadonlyArray<{ value: Report; label: string }> = [
  { value: 'sf1', label: 'Student masterlist (SF1)' },
  { value: 'sf2', label: 'Daily attendance record (SF2)' },
  { value: 'sf9', label: 'Report card (SF9)' },
  { value: 'sf10', label: 'Permanent record (SF10)' },
  { value: 'sf5', label: 'Promotion report (SF5)' },
  { value: 'sf6', label: 'Promotion summary (SF6)' },
];

const SF9_SCOPE_TABS: ReadonlyArray<{ value: Sf9Scope; label: string }> = [
  { value: 'single', label: 'Single learner' },
  { value: 'class', label: 'Class set' },
];

export function ReportsPanel() {
  const [report, setReport] = useState<Report>('sf1');
  const [sections, setSections] = useState<SectionRow[]>([]);
  const [sectionId, setSectionId] = useState('');
  const [month, setMonth] = useState(monthIso());
  const [terms, setTerms] = useState<TermRef[]>([]);
  const [termId, setTermId] = useState('');
  const [gradeLevel, setGradeLevel] = useState('');
  const [learners, setLearners] = useState<EnrollmentOption[]>([]);
  const [enrollmentId, setEnrollmentId] = useState('');
  const [sf9Scope, setSf9Scope] = useState<Sf9Scope>('single');
  const [sf1, setSf1] = useState<Sf1Payload | null>(null);
  const [sf2, setSf2] = useState<Sf2Payload | null>(null);
  const [sf9, setSf9] = useState<Sf9Payload | null>(null);
  const [sf9Cards, setSf9Cards] = useState<Sf9Payload[] | null>(null);
  const [sf10, setSf10] = useState<Sf10Payload | null>(null);
  const [sf5, setSf5] = useState<Sf5Payload | null>(null);
  const [sf6, setSf6] = useState<Sf6Payload | null>(null);
  // SF10 learner picker — the same directory lookup the students page uses.
  const [students, setStudents] = useState<DirectoryRow[]>([]);
  const [studentId, setStudentId] = useState('');
  const [studentQuery, setStudentQuery] = useState('');
  const debouncedStudentQuery = useDebounced(studentQuery);
  // I4 remarks assistant preview for the single SF9 card (on-screen only).
  const [suggested, setSuggested] = useState<string | null>(null);
  // MAPEH grouping map — fetched only while an SF9/SF10 form is open so the
  // report cards can print MAPEH as one learning area. Best-effort: a failed
  // fetch prints the flat subject rows instead of failing the form.
  const subjectGroups = useSubjectGroups(report === 'sf9' || report === 'sf10');
  const [loading, setLoading] = useState(false);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);
  /** Bumped by the retry button — re-runs the current report's fetch. */
  const [nonce, setNonce] = useState(0);
  const [bootstrapRetryKey, setBootstrapRetryKey] = useState(0);

  useEffect(() => {
    setBootstrapping(true);
    setError(null);
    let cancelled = false;
    (async () => {
      try {
        const [rows, overview] = await Promise.all([
          api<SectionRow[]>('/academic/sections'),
          api<OverviewPayload>('/academic/overview'),
        ]);
        if (cancelled) return;
        setSections(rows);
        setSectionId(rows[0]?.id ?? '');
        setGradeLevel(rows[0]?.gradeLevel ?? '');
        setTerms(overview.terms ?? []);
        setTermId(overview.activeTerm?.id ?? overview.terms?.[0]?.id ?? '');
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setBootstrapping(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bootstrapRetryKey]);

  // Report card (SF9): the learner picker lists the section's enrolled learners.
  useEffect(() => {
    if (report !== 'sf9' || !sectionId) return;
    let cancelled = false;
    (async () => {
      try {
        const rows = await api<EnrollmentOption[]>(
          `/enrollment?sectionId=${sectionId}&status=ENROLLED`,
        );
        if (cancelled) return;
        setLearners(rows);
        setEnrollmentId((current) =>
          rows.some((row) => row.id === current) ? current : (rows[0]?.id ?? ''),
        );
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [report, sectionId]);

  // Permanent record (SF10): the learner picker is the campus directory —
  // name/LRN search, exactly the lookup the students page runs.
  useEffect(() => {
    if (report !== 'sf10') return;
    let cancelled = false;
    (async () => {
      try {
        const params = debouncedStudentQuery.trim()
          ? `?q=${encodeURIComponent(debouncedStudentQuery.trim())}`
          : '';
        const rows = await api<DirectoryRow[]>(`/enrollment/students${params}`);
        if (cancelled) return;
        setStudents(rows);
        setStudentId((current) =>
          rows.some((row) => row.id === current) ? current : (rows[0]?.id ?? ''),
        );
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [report, debouncedStudentQuery]);

  useEffect(() => {
    if (report === 'sf2' && !/^\d{4}-\d{2}$/.test(month)) return;
    if (report === 'sf10' && !studentId) return;
    if ((report === 'sf9' || report === 'sf5') && (!sectionId || !termId)) return;
    if (report === 'sf9' && sf9Scope === 'single' && !enrollmentId) return;
    if (report === 'sf6' && (!gradeLevel || !termId)) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    /** Only the fetched report's sheet survives; everything else is dropped. */
    const adopt = () => {
      setSf1(null);
      setSf2(null);
      setSf9(null);
      setSf9Cards(null);
      setSf10(null);
      setSf5(null);
      setSf6(null);
      setSuggested(null);
    };
    (async () => {
      try {
        if (report === 'sf1') {
          const payload = await api<Sf1Payload>(`/enrollment/sf1?sectionId=${sectionId}`);
          if (!cancelled) {
            adopt();
            setSf1(payload);
          }
        } else if (report === 'sf2') {
          const payload = await api<Sf2Payload>(
            `/attendance/sf2?sectionId=${sectionId}&month=${month}`,
          );
          if (!cancelled) {
            adopt();
            setSf2(payload);
          }
        } else if (report === 'sf9') {
          if (sf9Scope === 'class') {
            const cards = await api<Sf9Payload[]>(
              `/academic/reports/sf9-batch/${sectionId}?termId=${termId}`,
            );
            if (!cancelled) {
              adopt();
              setSf9Cards(cards);
            }
          } else {
            const payload = await api<Sf9Payload>(
              `/academic/reports/sf9/${enrollmentId}?termId=${termId}`,
            );
            if (!cancelled) {
              adopt();
              setSf9(payload);
            }
            // I4 remarks assistant preview — best-effort: a failed suggestion
            // never fails the card itself.
            try {
              const suggestion = await api<{ suggested: string }>(
                `/academic/reports/remarks-suggestion?enrollmentId=${enrollmentId}&termId=${termId}`,
              );
              if (!cancelled) setSuggested(suggestion.suggested);
            } catch {
              if (!cancelled) setSuggested(null);
            }
          }
        } else if (report === 'sf10') {
          const payload = await api<Sf10Payload>(`/academic/reports/sf10/${studentId}`);
          if (!cancelled) {
            adopt();
            setSf10(payload);
          }
        } else if (report === 'sf5') {
          const payload = await api<Sf5Payload>(
            `/academic/reports/sf5?sectionId=${sectionId}&termId=${termId}`,
          );
          if (!cancelled) {
            adopt();
            setSf5(payload);
          }
        } else {
          const payload = await api<Sf6Payload>(
            `/academic/reports/sf6?gradeLevel=${encodeURIComponent(gradeLevel)}&termId=${termId}`,
          );
          if (!cancelled) {
            adopt();
            setSf6(payload);
          }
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
  }, [
    report,
    sectionId,
    month,
    termId,
    gradeLevel,
    enrollmentId,
    studentId,
    sf9Scope,
    nonce,
  ]);

  const section = sections.find((row) => row.id === sectionId) ?? null;
  const termCode = terms.find((row) => row.id === termId)?.code ?? termId;
  // Grade-level options for the promotion summary, in DepEd order of appearance.
  const gradeLevels = [...new Set(sections.map((row) => row.gradeLevel))];

  async function downloadCsvFile() {
    setCsvBusy(true);
    try {
      if (report === 'sf1' && sf1) {
        downloadCsv(
          `SF1_${sf1.section.name}_${sf1.academicYear.code}.csv`,
          [
            'No.',
            'LRN',
            'Name',
            'Sex',
            'Birth date',
            'Age',
            'Address',
            'Guardian',
            'Relationship',
            'Contact',
          ],
          sf1.rows.map((row) => [
            row.no,
            row.lrn,
            row.name,
            row.sex,
            // Birth date as a bare calendar day 'YYYY-MM-DD' (the sheet's format).
            // Dates are date-only UTC-pinned, so slicing off any time part is the
            // Manila-correct day — and a null prints as an empty cell, not "null".
            row.birthDate ? row.birthDate.slice(0, 10) : '',
            row.age,
            row.address,
            row.guardian,
            row.guardianRelationship,
            row.guardianContact,
          ]),
        );
        return;
      }
      if (report === 'sf2' && sf2) {
        downloadCsv(
          `SF2_${sf2.section.name}_${sf2.month}.csv`,
          [
            'No.',
            'LRN',
            'Name',
            ...sf2.columns.map((column) => `${column.date} (${column.weekday})`),
            ...sf2.legend.map((row) => ATTENDANCE_LABELS[row.status] ?? row.status),
            'Marked',
          ],
          sf2.rows.map((row) => [
            row.no,
            row.lrn,
            row.name,
            ...sf2.columns.map((column) => row.marks[column.date]?.code ?? ''),
            row.present,
            row.late,
            row.absent,
            row.excused,
            row.marked,
          ]),
        );
        return;
      }
      // SF9/SF10/SF5/SF6 download the API-rendered CSV so the file can never
      // disagree with the on-screen sheet (same payload, one builder).
      if (report === 'sf9' && sf9Scope === 'single' && sf9 && enrollmentId) {
        const text = await apiText(
          `/academic/reports/sf9.csv?enrollmentId=${enrollmentId}&termId=${termId}`,
        );
        downloadText(`SF9_${fileSafe(sf9.learner.name)}_${sf9.term.code}.csv`, text);
        return;
      }
      if (report === 'sf9' && sf9Scope === 'class') {
        const text = await apiText(
          `/academic/reports/sf9-batch.csv?sectionId=${sectionId}&termId=${termId}`,
        );
        downloadText(
          `SF9-batch_${fileSafe(section?.name ?? 'section')}_${termCode}.csv`,
          text,
        );
        return;
      }
      if (report === 'sf10' && sf10) {
        const text = await apiText(`/academic/reports/sf10.csv?studentId=${studentId}`);
        downloadText(`SF10_${fileSafe(sf10.learner.name)}.csv`, text);
        return;
      }
      if (report === 'sf5' && sf5) {
        const text = await apiText(
          `/academic/reports/sf5.csv?sectionId=${sectionId}&termId=${termId}`,
        );
        downloadText(`SF5_${fileSafe(sf5.section.name)}_${sf5.term.code}.csv`, text);
        return;
      }
      if (report === 'sf6' && sf6) {
        const text = await apiText(
          `/academic/reports/sf6.csv?gradeLevel=${encodeURIComponent(gradeLevel)}&termId=${termId}`,
        );
        downloadText(`SF6_${fileSafe(sf6.gradeLevel)}_${sf6.term.code}.csv`, text);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCsvBusy(false);
    }
  }

  if (bootstrapping) {
    return (
      <>
        <PageHeader title="DepEd reports" sub="Loading sections…" />
        <Skeleton className="h-96 rounded-2xl" />
      </>
    );
  }

  // SF10 is per learner, not per section — it can render without any sections.
  if (sections.length === 0 && report !== 'sf10') {
    return (
      <>
        <PageHeader title="DepEd reports" />
        <Card>
          {error ? (
            <div className="flex flex-wrap items-center justify-between gap-3 p-5">
              <ErrorNote>{error}</ErrorNote>
              <RetryButton
                onClick={() => setBootstrapRetryKey((value) => value + 1)}
                loading={bootstrapping}
              />
            </div>
          ) : (
            <EmptyState
              icon="docText"
              title="No sections to report on"
              body="School Forms are per section — set up sections and enroll learners first."
            />
          )}
        </Card>
      </>
    );
  }

  const reportSheet =
    report === 'sf1' ? (
      sf1 ? (
        <Sf1Sheet data={sf1} />
      ) : null
    ) : report === 'sf2' ? (
      sf2 ? (
        <Sf2Sheet data={sf2} />
      ) : null
    ) : report === 'sf9' ? (
      sf9Scope === 'class' ? (
        sf9Cards === null ? null : sf9Cards.length === 0 ? (
          <Card className="print:hidden">
            <EmptyState
              icon="users"
              title="Nobody is enrolled in this section"
              body="Class sets print one report card per enrolled learner — enroll learners first."
            />
          </Card>
        ) : (
          // Class set: one shared print root, one page-break per card.
          <div id="sf-print" className="bg-white">
            {sf9Cards.map((card) => (
              <Sf9Card key={card.learner.studentId} data={card} batch subjectGroups={subjectGroups} />
            ))}
          </div>
        )
      ) : learners.length === 0 ? (
        <Card className="print:hidden">
          <EmptyState
            icon="users"
            title="Nobody is enrolled in this section"
            body="Report cards are printed per learner — enroll learners into the section first."
          />
        </Card>
      ) : sf9 ? (
        <Sf9Card data={sf9} suggestedRemarks={suggested} subjectGroups={subjectGroups} />
      ) : null
    ) : report === 'sf10' ? (
      sf10 ? (
        <Sf10Sheet data={sf10} subjectGroups={subjectGroups} />
      ) : null
    ) : report === 'sf5' ? (
      sf5 ? (
        <Sf5Sheet data={sf5} />
      ) : null
    ) : sf6 ? (
      <Sf6Sheet data={sf6} />
    ) : null;

  return (
    <>
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          #sf-print, #sf-print * { visibility: visible !important; }
          #sf-print {
            position: absolute !important;
            left: 0; top: 0; width: 100%;
            padding: 0; margin: 0;
          }
          #sf-print table { page-break-inside: auto; }
          #sf-print tr { page-break-inside: avoid; }
          @page { size: ${report === 'sf9' || report === 'sf10' ? 'portrait' : 'landscape'}; margin: 12mm; }
        }
      `}</style>

      <div className="print:hidden">
        <PageHeader
          title="DepEd reports"
          sub="Official DepEd school forms, printed from live data — function names first, form codes in parentheses."
          actions={
            <>
              <Button variant="secondary" onClick={downloadCsvFile} loading={csvBusy} disabled={loading}>
                <Icon name="download" className="h-4 w-4" />
                CSV
              </Button>
              <Button onClick={() => window.print()} disabled={loading}>
                <Icon name="printer" className="h-4 w-4" />
                Print
              </Button>
            </>
          }
        />

        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div className="max-w-full overflow-x-auto">
            <Tabs value={report} onChange={setReport} tabs={REPORT_TABS} />
          </div>
          {report !== 'sf6' && report !== 'sf10' && (
            <Field label="Section" className="w-[280px]">
              <Select value={sectionId} onChange={(event) => setSectionId(event.target.value)}>
                {sections.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.gradeLevel} · {row.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {report === 'sf9' && (
            <Field label="Scope">
              <Tabs value={sf9Scope} onChange={setSf9Scope} tabs={SF9_SCOPE_TABS} />
            </Field>
          )}
          {report === 'sf9' && sf9Scope === 'single' && (
            <Field label="Learner" className="w-[260px]">
              <Select
                value={enrollmentId}
                onChange={(event) => setEnrollmentId(event.target.value)}
              >
                {learners.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.student.name}
                    {row.student.lrn ? ` · ${row.student.lrn}` : ''}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {report === 'sf10' && (
            <>
              <Field label="Search learner" className="w-[220px]">
                <Input
                  value={studentQuery}
                  onChange={(event) => setStudentQuery(event.target.value)}
                  placeholder="Name or LRN"
                />
              </Field>
              <Field label="Learner" className="w-[300px]">
                <Select
                  value={studentId}
                  onChange={(event) => setStudentId(event.target.value)}
                >
                  {students.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.lastName}, {row.firstName}
                      {row.middleName ? ` ${row.middleName.charAt(0)}.` : ''}
                      {row.lrn ? ` · ${row.lrn}` : ''}
                      {row.gradeLevel ? ` · ${row.gradeLevel}` : ''}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
          {report === 'sf6' && (
            <Field label="Grade level" className="w-[220px]">
              <Select value={gradeLevel} onChange={(event) => setGradeLevel(event.target.value)}>
                {gradeLevels.map((level) => {
                  const sample = sections.find((row) => row.gradeLevel === level);
                  return (
                    <option key={level} value={level}>
                      {level}
                      {sample ? ` · ${LEVEL_SHORT[sample.levelType] ?? sample.levelType}` : ''}
                    </option>
                  );
                })}
              </Select>
            </Field>
          )}
          {(report === 'sf9' || report === 'sf5' || report === 'sf6') && (
            <Field label="Term" className="w-[200px]">
              <Select value={termId} onChange={(event) => setTermId(event.target.value)}>
                {terms.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.code} · {TERM_TYPE_LABELS[row.type] ?? row.type}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {report === 'sf2' && (
            <Field label="Month" className="w-[180px]">
              <Input type="month" value={month} onChange={(event) => setMonth(event.target.value)} />
            </Field>
          )}
        </div>

        {error && (
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <ErrorNote>{error}</ErrorNote>
            <RetryButton onClick={() => setNonce((value) => value + 1)} loading={loading} />
          </div>
        )}
      </div>

      {loading ? (
        <Skeleton className="h-96 rounded-2xl print:hidden" />
      ) : (
        reportSheet
      )}

      <p className="mt-4 text-[12px] text-ink-3 print:hidden">
        {report === 'sf1'
          ? 'Student masterlist (SF1) — School Register. Ages are computed as of today.'
          : report === 'sf2'
            ? 'Daily attendance record (SF2) — a day counts from the homeroom record, else the most severe subject mark.'
            : report === 'sf9'
              ? sf9Scope === 'class'
                ? 'Report card class set (SF9) — one card per enrolled learner, page-broken for batch printing.'
                : 'Report card (SF9) — quarterly grades as locked in the class record, on the DepEd transmuted scale. The suggested remarks line is the I4 assistant\'s preview; the adviser\'s own remark is what prints on the official card.'
              : report === 'sf10'
                ? 'Permanent record (SF10 / Form 137) — the learner\'s whole Basic Ed history: per-term transmuted grades, year finals, attendance and eligibility per school year.'
                : report === 'sf5'
                  ? 'Promotion report (SF5) — per learner per learning area, with the DepEd promotion decision.'
                  : 'Promotion summary (SF6) — promotion counts and repetition rate per section of the grade level.'}
        {section && report !== 'sf6' && report !== 'sf10'
          ? ` Section adviser: ${section.adviser?.name ?? 'unassigned'}.`
          : ''}
      </p>
    </>
  );
}

/* ---------------------------------- SF1 ----------------------------------- */

function Sf1Sheet({ data }: { data: Sf1Payload }) {
  return (
    <div id="sf-print" className="rounded-2xl border border-hairline bg-white p-6 print:rounded-none print:border-0 print:p-0">
      <header className="mb-4 text-center">
        <p className="text-[12px] text-ink-2">Republic of the Philippines · Department of Education</p>
        <h2 className="mt-1 text-[18px] font-semibold tracking-tight text-ink">{data.school.name}</h2>
        <p className="mt-0.5 text-[14px] font-medium text-ink">
          Student masterlist (SF1) — School Register
        </p>
      </header>

      <dl className="mb-4 grid grid-cols-2 gap-x-8 gap-y-1 text-[12px] sm:grid-cols-4">
        <Meta label="School year" value={data.academicYear.code} />
        <Meta label="Grade level" value={data.section.gradeLevel} />
        <Meta label="Section" value={data.section.name} />
        <Meta label="Track / strand" value={data.section.track ?? '—'} />
        <Meta label="Adviser" value={data.section.adviserName ?? 'Unassigned'} />
        <Meta
          label="Level"
          value={LEVEL_SHORT[data.section.levelType] ?? data.section.levelType}
        />
        <Meta label="Enrolled" value={`${data.summary.total} of ${data.section.capacity}`} />
        <Meta
          label="Male / Female"
          value={`${data.summary.male} / ${data.summary.female}`}
        />
      </dl>

      {data.rows.length === 0 ? (
        <EmptyState
          icon="users"
          title="Nobody is enrolled in this section"
          body="Enroll learners into the section and the register fills itself in."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="bg-surface/70">
                {['No.', 'LRN', 'Name', 'Sex', 'Birth date', 'Age', 'Address', 'Guardian', 'Relationship', 'Contact'].map(
                  (heading, index) => (
                    <th
                      key={heading}
                      className={`border border-hairline px-2 py-1.5 text-left font-medium text-ink ${
                        index === 0 ? 'w-[36px]' : ''
                      }`}
                    >
                      {heading}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.studentId}>
                  <td className="border border-hairline px-2 py-1.5 tabular-nums">{row.no}</td>
                  <td className="border border-hairline px-2 py-1.5 tabular-nums">{row.lrn ?? '—'}</td>
                  <td className="border border-hairline px-2 py-1.5 font-medium text-ink">
                    {row.name}
                  </td>
                  <td className="border border-hairline px-2 py-1.5">{row.sex ?? '—'}</td>
                  <td className="border border-hairline px-2 py-1.5">
                    {row.birthDate ? formatDate(row.birthDate) : '—'}
                  </td>
                  <td className="border border-hairline px-2 py-1.5 tabular-nums">
                    {row.age ?? '—'}
                  </td>
                  <td className="border border-hairline px-2 py-1.5">{row.address ?? '—'}</td>
                  <td className="border border-hairline px-2 py-1.5">{row.guardian ?? '—'}</td>
                  <td className="border border-hairline px-2 py-1.5">
                    {row.guardianRelationship ?? '—'}
                  </td>
                  <td className="border border-hairline px-2 py-1.5">
                    {row.guardianContact ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <footer className="mt-6 grid grid-cols-3 gap-6 text-[11px] text-ink-2">
        <div>
          <p className="border-t border-ink pt-1.5">Prepared by (Registrar)</p>
        </div>
        <div>
          <p className="border-t border-ink pt-1.5">Certified correct (Principal)</p>
        </div>
        <div>
          <p className="border-t border-ink pt-1.5">Attested (Class Adviser)</p>
        </div>
      </footer>
    </div>
  );
}

/* ---------------------------------- SF2 ----------------------------------- */

function Sf2Sheet({ data }: { data: Sf2Payload }) {
  return (
    <div id="sf-print" className="rounded-2xl border border-hairline bg-white p-6 print:rounded-none print:border-0 print:p-0">
      <header className="mb-4 text-center">
        <p className="text-[12px] text-ink-2">Republic of the Philippines · Department of Education</p>
        <h2 className="mt-1 text-[18px] font-semibold tracking-tight text-ink">{data.school.name}</h2>
        <p className="mt-0.5 text-[14px] font-medium text-ink">
          Daily attendance record (SF2) — Daily Attendance Report of Learners
        </p>
      </header>

      <dl className="mb-4 grid grid-cols-2 gap-x-8 gap-y-1 text-[12px] sm:grid-cols-4">
        <Meta label="School year" value={data.academicYear.code} />
        <Meta label="Grade level" value={data.section.gradeLevel} />
        <Meta label="Section" value={data.section.name} />
        <Meta label="Report month" value={data.month} />
        <Meta label="Adviser" value={data.section.adviserName ?? 'Unassigned'} />
        <Meta label="School days" value={data.summary.schoolDays} />
        <Meta label="Class days" value={data.summary.classDays} />
        <Meta label="Enrolled" value={`${data.summary.total} (${data.summary.male}M / ${data.summary.female}F)`} />
      </dl>

      {data.rows.length === 0 ? (
        <EmptyState
          icon="checkCircle"
          title="Nobody is enrolled in this section"
          body="Attendance can only be reported once learners are enrolled."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[10px]">
            <thead>
              <tr className="bg-surface/70">
                <th className="border border-hairline px-1.5 py-1.5 text-left font-medium text-ink">
                  No.
                </th>
                <th className="border border-hairline px-1.5 py-1.5 text-left font-medium text-ink">
                  Name
                </th>
                {data.columns.map((column) => (
                  <th
                    key={column.date}
                    className={`border border-hairline px-1 py-1.5 text-center font-medium ${
                      column.future ? 'text-ink-3' : 'text-ink'
                    }`}
                    title={column.date}
                  >
                    {column.day}
                  </th>
                ))}
                {data.legend.map((row) => (
                  <th
                    key={row.status}
                    className="border border-hairline px-1.5 py-1.5 text-center font-medium text-ink"
                  >
                    {row.letter}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.studentId}>
                  <td className="border border-hairline px-1.5 py-1.5 tabular-nums">{row.no}</td>
                  <td className="border border-hairline px-1.5 py-1.5 font-medium whitespace-nowrap text-ink">
                    {row.name}
                  </td>
                  {data.columns.map((column) => {
                    const mark = row.marks[column.date];
                    return (
                      <td
                        key={column.date}
                        className={`border border-hairline px-1 py-1.5 text-center tabular-nums ${
                          column.future ? 'text-ink-3' : ''
                        }`}
                        title={
                          mark
                            ? `${column.date} · ${ATTENDANCE_LABELS[mark.code] ?? mark.code} (${
                                mark.source === 'HOMEROOM' ? 'homeroom' : 'subject'
                              })`
                            : column.date
                        }
                      >
                        {mark?.code ?? ''}
                      </td>
                    );
                  })}
                  <td className="border border-hairline px-1.5 py-1.5 text-center tabular-nums">
                    {row.present}
                  </td>
                  <td className="border border-hairline px-1.5 py-1.5 text-center tabular-nums">
                    {row.late}
                  </td>
                  <td className="border border-hairline px-1.5 py-1.5 text-center tabular-nums">
                    {row.absent}
                  </td>
                  <td className="border border-hairline px-1.5 py-1.5 text-center tabular-nums">
                    {row.excused}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-3 text-[11px] text-ink-2">
        Legend: {data.legend.map((row) => `${row.letter} — ${ATTENDANCE_LABELS[row.status] ?? row.status}`).join('   ·   ')}
      </p>

      <footer className="mt-6 grid grid-cols-3 gap-6 text-[11px] text-ink-2">
        <div>
          <p className="border-t border-ink pt-1.5">Prepared by (Class Adviser)</p>
        </div>
        <div>
          <p className="border-t border-ink pt-1.5">Checked by (Registrar)</p>
        </div>
        <div>
          <p className="border-t border-ink pt-1.5">Approved (Principal)</p>
        </div>
      </footer>
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex gap-1.5">
      <dt className="text-ink-3">{label}:</dt>
      <dd className="font-medium text-ink">{value}</dd>
    </div>
  );
}
