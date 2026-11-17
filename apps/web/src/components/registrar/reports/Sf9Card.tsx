'use client';

import { EmptyState } from '@/components/ui';
import { LEVEL_SHORT } from '@/components/registrar/types';
import {
  groupMapehRows,
  hasMergedGroups,
  mapehComponentSummary,
  plainAverage,
  type SubjectGroupMap,
} from '@/components/grading/mapeh';
import { gradeDisplay, type Sf9Payload } from './types';

/**
 * Report card (SF9, Form 138) — the print-styled learner card.
 *
 * MAPEH prints as ONE learning-area row whose grade is the parent FINAL, with
 * the component grades in small text under the area name — the official form's
 * "MAPEH (Music 90, Arts 88, PE 91, Health 89)" treatment (DO 8 s. 2015
 * aggregates Music/Arts/PE/Health into a single learning area). The grouping
 * map comes from GET /grading/subject-groups via ReportsPanel; without it the
 * card prints the flat subject rows. When rows actually collapse, the GWA is
 * recomputed over the learning areas AS PRINTED (MAPEH once — the plain mean
 * of its four components is already carried by the parent FINAL); otherwise
 * the API's GWA prints unchanged.
 *
 * Single mode owns the panel's `#sf-print` block (portrait @page for this
 * form). Class-set mode (`batch`) drops the id — the batch wrapper in
 * ReportsPanel carries it — and page-breaks after every card so a section
 * prints as one card per sheet.
 *
 * `suggestedRemarks` surfaces the I4 remarks assistant as a small on-screen
 * preview (hidden in print — the official card carries the adviser's own
 * signature, not the template's text).
 */
export function Sf9Card({
  data,
  batch = false,
  suggestedRemarks = null,
  subjectGroups = null,
}: {
  data: Sf9Payload;
  batch?: boolean;
  suggestedRemarks?: string | null;
  subjectGroups?: SubjectGroupMap | null;
}) {
  const rows = groupMapehRows(data.subjects, subjectGroups);
  // DO 8 GWA — the average of the learning areas on the card. Only recomputed
  // when the grouping actually merged something; the API value is otherwise
  // exactly this mean over the flat subject list.
  const gwa = hasMergedGroups(rows)
    ? plainAverage(rows.map((row) => row.subject.quarterly))
    : data.gwa;

  return (
    <div
      {...(batch ? {} : { id: 'sf-print' })}
      style={batch ? { pageBreakAfter: 'always' } : undefined}
      className={
        batch
          ? 'bg-white'
          : 'mx-auto max-w-[760px] rounded-2xl border border-hairline bg-white p-6 print:mx-0 print:max-w-none print:rounded-none print:border-0 print:p-0'
      }
    >
      <header className="mb-4 text-center">
        <p className="text-[12px] text-ink-2">Republic of the Philippines · Department of Education</p>
        <h2 className="mt-1 text-[18px] font-semibold tracking-tight text-ink">
          {data.school.name}
          <span className="ml-2 text-[13px] font-normal text-ink-3">({data.school.code})</span>
        </h2>
        <p className="mt-0.5 text-[14px] font-medium text-ink">
          Report card (SF9) — Form 138 · {data.term.code} · SY {data.academicYear.code}
        </p>
      </header>

      <dl className="mb-4 grid grid-cols-2 gap-x-8 gap-y-1 border-y border-hairline py-3 text-[12px] sm:grid-cols-3">
        <Meta label="Learner" value={data.learner.name} />
        <Meta label="LRN (Learner Reference Number)" value={data.learner.lrn ?? '—'} />
        <Meta
          label="Level"
          value={`${data.section.gradeLevel} · ${LEVEL_SHORT[data.section.levelType] ?? data.section.levelType}`}
        />
        <Meta label="Section" value={data.section.name} />
        <Meta label="School year" value={data.academicYear.code} />
        <Meta label="Term" value={data.term.code} />
      </dl>

      {data.subjects.length === 0 ? (
        <EmptyState
          icon="docText"
          title="No learning areas scheduled this term"
          body="The report card fills in once faculty loads exist for the section in this term."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[12px]">
            <thead>
              <tr className="bg-surface/70">
                <th className="border border-hairline px-2 py-1.5 text-left font-medium text-ink">
                  Learning area
                </th>
                <th className="w-[110px] border border-hairline px-2 py-1.5 text-center font-medium text-ink">
                  Quarterly grade
                </th>
                <th className="w-[110px] border border-hairline px-2 py-1.5 text-center font-medium text-ink">
                  Remarks
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ subject, components }) => (
                <tr key={subject.subjectId}>
                  <td className="border border-hairline px-2 py-1.5">
                    <span className="font-medium text-ink">{subject.name}</span>
                    <span className="ml-2 text-[11px] text-ink-3">{subject.code}</span>
                    {/* Official SF9 style — the components ride under the area:
                        "MAPEH (Music 90, Arts 88, PE 91, Health 89)". */}
                    {components && components.length > 0 && (
                      <span className="mt-0.5 block text-[10px] text-ink-3">
                        ({mapehComponentSummary(
                          components.map((component) => ({
                            name: component.name,
                            grade: component.quarterly,
                          })),
                        )})
                      </span>
                    )}
                  </td>
                  <td
                    className={`border border-hairline px-2 py-1.5 text-center tabular-nums ${
                      subject.quarterly !== null && subject.quarterly < 75 ? 'font-medium text-danger' : 'text-ink'
                    }`}
                  >
                    {gradeDisplay(subject.quarterly)}
                  </td>
                  <td
                    className={`border border-hairline px-2 py-1.5 text-center ${
                      subject.remarks === 'Failed' ? 'font-medium text-danger' : 'text-ink'
                    }`}
                  >
                    {subject.remarks ?? '—'}
                  </td>
                </tr>
              ))}
              <tr>
                <td className="border border-hairline px-2 py-1.5 font-medium text-ink">
                  General weighted average (GWA)
                </td>
                <td className="border border-hairline px-2 py-1.5 text-center font-medium tabular-nums text-ink">
                  {gradeDisplay(gwa)}
                </td>
                <td className="border border-hairline px-2 py-1.5" />
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-4 text-[12px] text-ink-2">
        Attendance this term: Present {data.attendance.present} · Late {data.attendance.late} ·
        Absent {data.attendance.absent} · Excused {data.attendance.excused}
      </p>

      {suggestedRemarks && (
        <p className="mt-2 rounded-xl border border-hairline bg-surface/60 px-3 py-2 text-[11px] text-ink-2 print:hidden">
          <span className="font-medium text-ink">Suggested remarks:</span> {suggestedRemarks}
        </p>
      )}

      <footer className="mt-6 grid grid-cols-2 gap-6 text-[11px] text-ink-2">
        <div>
          <p className="border-t border-ink pt-1.5">Adviser: {data.adviser ?? '—'}</p>
        </div>
        <div>
          <p className="border-t border-ink pt-1.5">Certified correct (Principal)</p>
        </div>
      </footer>
    </div>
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
