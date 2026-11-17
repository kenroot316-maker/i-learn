'use client';

import { EmptyState, Table, TableWrap, TBody, TD, TH, THead, TR } from '@/components/ui';
import { LEVEL_SHORT } from '@/components/registrar/types';
import { gradeDisplay, type Sf6Payload } from './types';

/**
 * Promotion summary (SF6) — every section of one grade level for one term,
 * with promotion counts and the repetition rate per section.
 */
export function Sf6Sheet({ data }: { data: Sf6Payload }) {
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
          Promotion summary (SF6) — {data.gradeLevel} · {data.term.code} · SY{' '}
          {data.academicYear.code}
        </p>
      </header>

      {data.sections.length === 0 ? (
        <EmptyState
          icon="users"
          title={`No sections found for ${data.gradeLevel}`}
          body="Set up a section for this grade level first — the summary rolls the promotion report up per section."
        />
      ) : (
        <TableWrap>
          <Table className="text-[12px] [&_td]:px-2.5 [&_th]:px-2.5 sm:[&_td]:px-4 sm:[&_th]:px-4">
            <THead>
              <TR>
                <TH>Section</TH>
                <TH>Level</TH>
                <TH align="center">Enrolled</TH>
                <TH align="center">Promoted</TH>
                <TH align="center">Retained</TH>
                <TH align="center">Incomplete</TH>
                <TH align="center">Repetition rate</TH>
              </TR>
            </THead>
            <TBody>
              {data.sections.map((row) => (
                <TR key={row.sectionId} className="hover:bg-transparent">
                  <TD>
                    <span className="font-medium text-ink">{row.name}</span>
                    {row.program && (
                      <span className="mt-0.5 block text-[11px] text-ink-3">{row.program}</span>
                    )}
                  </TD>
                  <TD className="text-ink-2">
                    {LEVEL_SHORT[row.levelType] ?? row.levelType}
                  </TD>
                  <TD align="center" className="tabular-nums">{row.enrolled}</TD>
                  <TD align="center" className="tabular-nums">{row.promoted}</TD>
                  <TD align="center" className={`tabular-nums ${row.retained > 0 ? 'text-danger' : ''}`}>
                    {row.retained}
                  </TD>
                  <TD align="center" className="tabular-nums">{row.incomplete}</TD>
                  <TD align="center" className="tabular-nums">
                    {row.repetitionRate === null ? '—' : `${gradeDisplay(row.repetitionRate)}%`}
                  </TD>
                </TR>
              ))}
              <TR className="bg-surface/70 hover:bg-surface/70">
                <TD className="font-medium text-ink">All sections</TD>
                <TD />
                <TD align="center" className="font-medium tabular-nums text-ink">{data.totals.enrolled}</TD>
                <TD align="center" className="font-medium tabular-nums text-ink">{data.totals.promoted}</TD>
                <TD align="center" className="font-medium tabular-nums text-ink">{data.totals.retained}</TD>
                <TD align="center" className="font-medium tabular-nums text-ink">{data.totals.incomplete}</TD>
                <TD align="center" className="font-medium tabular-nums text-ink">
                  {data.totals.repetitionRate === null
                    ? '—'
                    : `${gradeDisplay(data.totals.repetitionRate)}%`}
                </TD>
              </TR>
            </TBody>
          </Table>
        </TableWrap>
      )}

      <p className="mt-3 text-[11px] text-ink-2">
        The repetition rate is the share of enrolled learners not promoted (DepEd DO 8, s. 2015).
        Learners with any learning area still ungraded are counted as Incomplete.
      </p>

      <footer className="mt-6 grid grid-cols-3 gap-6 text-[11px] text-ink-2">
        <div>
          <p className="border-t border-ink pt-1.5">Prepared by (Registrar)</p>
        </div>
        <div>
          <p className="border-t border-ink pt-1.5">Certified correct (Principal)</p>
        </div>
        <div>
          <p className="border-t border-ink pt-1.5">Approved (School head)</p>
        </div>
      </footer>
    </div>
  );
}
