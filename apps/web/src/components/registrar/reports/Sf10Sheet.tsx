'use client';

import { EmptyState } from '@/components/ui';
import { dayLabel, LEVEL_SHORT } from '@/components/registrar/types';
import {
  groupMapehRows,
  hasMergedGroups,
  mapehComponentSummary,
  plainAverage,
  type SubjectGroupMap,
} from '@/components/grading/mapeh';
import { gradeDisplay, type Sf10Payload, type Sf10YearEntry } from './types';

const DECISION_TONE: Record<string, string> = {
  Promoted: 'text-ink',
  Retained: 'text-danger font-medium',
  Incomplete: 'text-ink-2',
};

/**
 * Permanent record (SF10, Form 137) — the DepEd-style Basic Ed permanent
 * record: a learner info block, then one school-year table per enrollment
 * (rows = learning areas, columns = the year's terms + Final + Remarks) with
 * the attendance summary and the derivable eligibility per year, closing with
 * the Registrar/Principal signature block. Rendered inside the panel's
 * `#sf-print` (portrait @page); each year page-breaks after itself in print.
 *
 * MAPEH prints as ONE learning-area row per school year whose grade is the
 * parent FINAL, with the component finals in small text (the official
 * "MAPEH (Music 90, Arts 88, PE 91, Health 89)" style). When rows actually
 * collapse, the general average and the per-term averages are recomputed over
 * the learning areas AS PRINTED (MAPEH once); otherwise the API values print
 * unchanged. The eligibility line stays the API's promotion decision over the
 * year's stored finals.
 */
export function Sf10Sheet({
  data,
  subjectGroups = null,
}: {
  data: Sf10Payload;
  subjectGroups?: SubjectGroupMap | null;
}) {
  return (
    <div
      id="sf-print"
      className="rounded-2xl border border-hairline bg-white p-6 print:rounded-none print:border-0 print:p-0"
    >
      <header className="mb-4 text-center">
        <p className="text-[12px] text-ink-2">Republic of the Philippines · Department of Education</p>
        <h2 className="mt-1 text-[18px] font-semibold tracking-tight text-ink">
          {data.school.name}
          <span className="ml-2 text-[13px] font-normal text-ink-3">({data.school.code})</span>
        </h2>
        <p className="mt-0.5 text-[14px] font-medium text-ink">
          Permanent record (SF10) — Form 137 · Basic Education
        </p>
      </header>

      <dl className="mb-5 grid grid-cols-2 gap-x-8 gap-y-1 border-y border-hairline py-3 text-[12px] sm:grid-cols-4">
        <Meta label="Learner" value={data.learner.name} />
        <Meta label="LRN" value={data.learner.lrn ?? '—'} />
        <Meta label="Sex" value={data.learner.sex ?? '—'} />
        <Meta label="Date of birth" value={data.learner.birthDate ? dayLabel(data.learner.birthDate) : '—'} />
      </dl>

      {data.years.length === 0 ? (
        <EmptyState
          icon="docText"
          title="No Basic Education enrollments on record"
          body="The permanent record fills in as the learner completes JHS/SHS school years."
        />
      ) : (
        data.years.map((year, index) => (
          <YearBlock
            key={year.enrollmentId}
            year={year}
            breakAfter={index < data.years.length - 1}
            subjectGroups={subjectGroups}
          />
        ))
      )}

      <footer className="mt-8 grid grid-cols-2 gap-6 text-[11px] text-ink-2">
        <div>
          <p className="border-t border-ink pt-1.5">Prepared by (Registrar)</p>
        </div>
        <div>
          <p className="border-t border-ink pt-1.5">Certified correct (Principal)</p>
        </div>
      </footer>
    </div>
  );
}

/** One school year of the permanent record — its own print page. */
function YearBlock({
  year,
  breakAfter,
  subjectGroups,
}: {
  year: Sf10YearEntry;
  breakAfter: boolean;
  subjectGroups: SubjectGroupMap | null;
}) {
  // MAPEH folds into one learning-area row per year (parent Final + the four
  // component finals in small text); everything else stays flat.
  const rows = groupMapehRows(year.finals, subjectGroups);
  const merged = hasMergedGroups(rows);
  const finalOf = (subjectId: string) =>
    year.finals.find((row) => row.subjectId === subjectId)?.final ?? null;
  const cellOf = (termId: string, subjectId: string) =>
    year.terms.find((term) => term.termId === termId)?.subjects.find((c) => c.subjectId === subjectId)?.quarterly ?? null;

  return (
    <section
      className="mb-6 print:mb-0"
      // Page-break between school years — each year is its own SF10 page,
      // exactly how the paper Form 137 is filed.
      style={breakAfter ? { pageBreakAfter: 'always' } : undefined}
    >
      <h3 className="mb-2 text-[13px] font-semibold tracking-tight text-ink">
        School year {year.academicYear.code} · {year.section.gradeLevel}
        {year.section.name ? ` · ${year.section.name}` : ''}
        <span className="ml-2 text-[12px] font-normal text-ink-3">
          {LEVEL_SHORT[year.section.levelType] ?? year.section.levelType}
          {year.section.program ? ` · ${year.section.program}` : ''}
        </span>
      </h3>

      {year.subjects.length === 0 || year.terms.length === 0 ? (
        <EmptyState
          icon="docText"
          title={`No learning areas recorded for SY ${year.academicYear.code}`}
          body="Faculty loads and grades for this school year fill the table in."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="bg-surface/70">
                <th className="border border-hairline px-2 py-1.5 text-left font-medium text-ink">
                  Learning area
                </th>
                {year.terms.map((term) => (
                  <th
                    key={term.termId}
                    className="w-[64px] border border-hairline px-1.5 py-1.5 text-center font-medium text-ink"
                    title={term.type}
                  >
                    {term.code}
                  </th>
                ))}
                <th className="w-[64px] border border-hairline px-1.5 py-1.5 text-center font-medium text-ink">
                  Final
                </th>
                <th className="w-[80px] border border-hairline px-1.5 py-1.5 text-center font-medium text-ink">
                  Remarks
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ subject, components }) => (
                <tr key={subject.subjectId}>
                  <td className="border border-hairline px-2 py-1.5">
                    <span className="font-medium text-ink">{subject.name}</span>
                    <span className="ml-2 text-[10px] text-ink-3">{subject.code}</span>
                    {components && components.length > 0 && (
                      <span className="mt-0.5 block text-[9px] text-ink-3">
                        ({mapehComponentSummary(
                          components.map((component) => ({
                            name: component.name,
                            grade: component.final,
                          })),
                        )})
                      </span>
                    )}
                  </td>
                  {year.terms.map((term) => {
                    const cell = term.subjects.find((c) => c.subjectId === subject.subjectId);
                    return (
                      <td
                        key={term.termId}
                        className="border border-hairline px-1.5 py-1.5 text-center tabular-nums text-ink"
                      >
                        {gradeDisplay(cell?.quarterly ?? null)}
                      </td>
                    );
                  })}
                  <td
                    className={`border border-hairline px-1.5 py-1.5 text-center font-medium tabular-nums ${
                      subject.final !== null && subject.final < 75 ? 'text-danger' : 'text-ink'
                    }`}
                  >
                    {gradeDisplay(subject.final)}
                  </td>
                  <td
                    className={`border border-hairline px-1.5 py-1.5 text-center ${
                      subject.remark === 'Failed' ? 'font-medium text-danger' : 'text-ink'
                    }`}
                  >
                    {subject.remark ?? '—'}
                  </td>
                </tr>
              ))}
              <tr className="bg-surface/70">
                <td className="border border-hairline px-2 py-1.5 font-medium text-ink">
                  General average
                </td>
                {year.terms.map((term) => {
                  // MAPEH counts once per printed learning area — recompute the
                  // term average only when the grouping actually merged rows.
                  const termAverage = merged
                    ? plainAverage(rows.map((row) => cellOf(term.termId, row.subject.subjectId)))
                    : term.gwa;
                  return (
                    <td
                      key={term.termId}
                      className="border border-hairline px-1.5 py-1.5 text-center tabular-nums text-ink"
                    >
                      {gradeDisplay(termAverage)}
                    </td>
                  );
                })}
                <td className="border border-hairline px-1.5 py-1.5 text-center font-medium tabular-nums text-ink">
                  {gradeDisplay(
                    merged ? plainAverage(rows.map((row) => finalOf(row.subject.subjectId))) : year.generalAverage,
                  )}
                </td>
                <td className="border border-hairline px-1.5 py-1.5" />
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-[11px] text-ink-2">
        <span>
          Attendance: Present {year.attendance.present} · Late {year.attendance.late} · Absent{' '}
          {year.attendance.absent} · Excused {year.attendance.excused}
        </span>
        <span>
          Eligibility:{' '}
          {year.eligibility ? (
            <span className={DECISION_TONE[year.eligibility] ?? 'text-ink'}>{year.eligibility}</span>
          ) : (
            '—'
          )}
        </span>
        <span>Adviser: {year.section.adviserName ?? '—'}</span>
      </div>
    </section>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-1.5">
      <dt className="shrink-0 text-ink-3">{label}:</dt>
      <dd className="font-medium text-ink">{value}</dd>
    </div>
  );
}
