'use client';

import { EmptyState, Table, TableWrap, TBody, TD, TH, THead, TR } from '@/components/ui';
import { LEVEL_SHORT } from '@/components/registrar/types';
import { gradeDisplay, type Sf5Payload } from './types';

const DECISION_TONE: Record<Sf5Payload['rows'][number]['decision'], string> = {
  Promoted: 'text-ink',
  Retained: 'text-danger font-medium',
  Incomplete: 'text-ink-2',
};

/**
 * Promotion report (SF5) — the section sheet: one row per learner, one column
 * per learning area, the promotion decision per learner and the section counts.
 * Prints landscape like the other tabular school forms.
 */
export function Sf5Sheet({ data }: { data: Sf5Payload }) {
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
          Promotion report (SF5) — {data.section.gradeLevel} · {data.section.name} ·{' '}
          {data.term.code} · SY {data.academicYear.code}
        </p>
      </header>

      <dl className="mb-4 grid grid-cols-2 gap-x-8 gap-y-1 text-[12px] sm:grid-cols-4">
        <Meta label="Level" value={LEVEL_SHORT[data.section.levelType] ?? data.section.levelType} />
        <Meta label="Adviser" value={data.section.adviserName ?? '—'} />
        <Meta label="Enrolled" value={data.summary.enrolled} />
        <Meta
          label="Promoted / Retained / Incomplete"
          value={`${data.summary.promoted} / ${data.summary.retained} / ${data.summary.incomplete}`}
        />
      </dl>

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Count label="Enrolled" value={data.summary.enrolled} />
        <Count label="Promoted" value={data.summary.promoted} />
        <Count label="Retained" value={data.summary.retained} />
        <Count label="Incomplete" value={data.summary.incomplete} />
      </div>

      {data.rows.length === 0 ? (
        <EmptyState
          icon="users"
          title="Nobody is enrolled in this section"
          body="Promotion can only be reported once learners are enrolled."
        />
      ) : (
        <TableWrap>
          <Table className="text-[12px] [&_td]:px-2.5 [&_th]:px-2.5 sm:[&_td]:px-4 sm:[&_th]:px-4">
            <THead>
              <TR>
                <TH>No.</TH>
                <TH>Learner</TH>
                {data.subjects.map((subject) => (
                  <TH key={subject.subjectId} align="center" className="whitespace-nowrap">
                    {subject.name}
                  </TH>
                ))}
                <TH align="center">GWA</TH>
                <TH align="center">Remarks</TH>
              </TR>
            </THead>
            <TBody>
              {data.rows.map((row) => (
                <TR key={row.enrollmentId} className="hover:bg-transparent">
                  <TD className="tabular-nums">{row.no}</TD>
                  <TD>
                    <span className="whitespace-nowrap font-medium text-ink">{row.name}</span>
                    <span className="mt-0.5 block text-[11px] tabular-nums text-ink-3">
                      {row.lrn ?? 'No LRN on record'}
                    </span>
                  </TD>
                  {row.grades.map((cell) => (
                    <TD
                      key={cell.subjectId}
                      align="center"
                      className={`tabular-nums ${
                        cell.quarterly !== null && cell.quarterly < 75 ? 'font-medium text-danger' : ''
                      }`}
                    >
                      {gradeDisplay(cell.quarterly)}
                    </TD>
                  ))}
                  <TD align="center" className="tabular-nums">
                    {gradeDisplay(row.gwa)}
                  </TD>
                  <TD align="center" className={`whitespace-nowrap ${DECISION_TONE[row.decision]}`}>
                    {row.decision}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      )}

      <p className="mt-3 text-[11px] text-ink-2">
        Grades are the DepEd-transmuted quarterly marks; a learner whose record has any learning
        area without a grade is reported as Incomplete, and more than two failed learning areas is
        Retained (DepEd DO 8, s. 2015).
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

function Count({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-hairline bg-surface/60 px-4 py-2 print:bg-white">
      <p className="text-[11px] tracking-[0.06em] text-ink-3 uppercase">{label}</p>
      <p className="text-[18px] font-semibold tabular-nums text-ink">{value}</p>
    </div>
  );
}
