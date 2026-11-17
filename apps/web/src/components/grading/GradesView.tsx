'use client';

import { useState } from 'react';
import { Card, CardHeader, EmptyState, Tabs, TBody, TD, TH, THead, Table, TR, TableWrap } from '@/components/ui';
import { formatDate } from '@/lib/format';
import { termLabel } from '@/components/student/status';
import {
  groupMapehRows,
  hasMergedGroups,
  mapehComponentSummary,
  plainAverage,
  type SubjectGroupMap,
} from '@/components/grading/mapeh';
import type { GradeComponentRow, GradeSubject, GradeTerm, GradesPayload } from '@/components/student/portal-types';

/**
 * Learner/parent-facing grade report (student + parent portals), with the DO 8
 * MAPEH treatment: MAPEH prints as ONE learning-area row whose grade is the
 * parent FINAL, with the four component grades on a small line underneath
 * ("Music 92 · Arts 88 · PE 90 · Health 85"). The grouping map comes from
 * GET /grading/subject-groups and is best-effort — without it the term renders
 * as flat subject rows exactly like before.
 *
 * The API's Grade row is (rawScore, baseScore, transmuted) per component, and
 * the finalized FINAL row carries rawScore = the weighted initial grade on a
 * base of 100 with transmuted = the report-card grade. So the learner sees the
 * two numbers DepEd actually cares about — the initial grade and the transmuted
 * quarterly grade — instead of a single "final" that hides how it was earned.
 * 75 is the passing mark; colour is data (DESIGN-SYSTEM §9.3).
 */

const BASIC_COMPONENTS = ['WW', 'PT', 'QA'] as const;

/** Column headers for the DepEd component codes (user-visible; the codes stay in data/API). */
const COMPONENT_HEADERS: Record<string, string> = {
  WW: 'Written work',
  PT: 'Performance task',
  QA: 'Quarterly assessment',
};

/** DepEd component score: raw ÷ HPS × 100, rounded to 2 decimals. */
function percentOf(component: GradeComponentRow | null): number | null {
  if (!component || component.rawScore === null || component.baseScore === null) return null;
  if (component.baseScore <= 0) return null;
  return Math.round((component.rawScore / component.baseScore) * 100 * 100) / 100;
}

function score(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : String(Math.round(value * 100) / 100);
}

/** Tone by the 75 passing mark — null (no grade yet) stays neutral. */
function passTone(value: number | null): 'green' | 'red' | 'gray' {
  if (value === null) return 'gray';
  return value >= 75 ? 'green' : 'red';
}

function componentOf(subject: GradeSubject, name: string): GradeComponentRow | null {
  return subject.components.find((c) => c.component === name) ?? null;
}

/** The grade a learner-facing row shows for one subject: stored FINAL, else the component fallback. */
function quarterlyOf(subject: GradeSubject): number | null {
  return subject.final ?? componentOf(subject, 'FINAL')?.transmuted ?? null;
}

/** The component grades listed under a MAPEH learning-area row. */
function componentGradeOf(subject: GradeSubject): number | null {
  return quarterlyOf(subject);
}

function MapehLine({ components }: { components: GradeSubject[] }) {
  return (
    <span className="mt-0.5 block whitespace-nowrap text-[12px] text-ink-3 sm:whitespace-normal">
      {mapehComponentSummary(
        components.map((component) => ({ name: component.name, grade: componentGradeOf(component) })),
      )}
    </span>
  );
}

export function SubjectGradesView({
  term,
  groups,
}: {
  term: GradeTerm;
  groups: SubjectGroupMap | null;
}) {
  if (!term.subjects.length) {
    return (
      <EmptyState
        icon="chartBar"
        title="No grades recorded for this term"
        body="Grades appear here once your teacher posts written work, performance task and quarterly assessment scores and finalizes the quarter."
      />
    );
  }

  // MAPEH folds into one learning-area row (parent FINAL + components line);
  // every other subject — and every row before the map loads — stays flat.
  const rows = groupMapehRows(term.subjects, groups);

  // College subjects carry only a FINAL row; Basic Ed carries WW/PT/QA. The
  // columns follow the data, so a mixed term renders both honestly.
  const hasBasicComponents = term.subjects.some((s) =>
    s.components.some((c) => (BASIC_COMPONENTS as readonly string[]).includes(c.component)),
  );
  const basicEd = term.subjects.some((s) => s.levelType !== 'COLLEGE');

  return (
    <div>
      <TableWrap>
        {/* 360px fit: cell padding tightens below sm (descendant selectors outrank
            the primitive's px-4 without touching the frozen primitive), and the
            subject code/units stack under the name on phones. */}
        <Table className="[&_td]:px-2.5 [&_th]:px-2.5 sm:[&_td]:px-4 sm:[&_th]:px-4">
          <THead>
            <TR>
              <TH>Subject</TH>
              {/* The three component columns are the input detail — they read
                  better on a wider screen, and dropping them below sm keeps the
                  DepEd essentials (subject, initial, transmuted) inside 360px
                  without a sideways scroll. */}
              {hasBasicComponents &&
                BASIC_COMPONENTS.map((name) => (
                  <TH key={name} align="right" className="hidden sm:table-cell">
                    {COMPONENT_HEADERS[name] ?? name}
                  </TH>
                ))}
              <TH align="right">Initial grade</TH>
              <TH align="right">{basicEd ? 'Quarterly grade' : 'Final grade'}</TH>
              <TH>Remarks</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map(({ subject, components }) => {
              const finalComp = componentOf(subject, 'FINAL');
              const isMapehArea = components !== null;
              // finalize() writes the weighted initial on a base of 100; fall
              // back to the component percent for a not-yet-finalized row.
              // A MAPEH area has no WW/PT/QA of its own — its only number IS
              // the parent average, so the initial column stays empty there.
              const initial =
                !isMapehArea &&
                finalComp?.rawScore !== null &&
                finalComp?.rawScore !== undefined
                  ? finalComp.rawScore
                  : isMapehArea
                    ? null
                    : percentOf(finalComp);
              const quarterly = quarterlyOf(subject);
              return (
                <TR key={subject.subjectId}>
                  <TD>
                    <span className="font-medium text-ink">{subject.name}</span>
                    {/* Meta under the name on phones (long code + units inline is
                        what pushed the DO 8 table ~30px past 360px). */}
                    <span className="block whitespace-nowrap text-[12px] text-ink-3 sm:ml-2 sm:inline">
                      {subject.code}
                      {subject.units ? ` · ${subject.units} u` : ''}
                    </span>
                    {/* DO 8: the MAPEH components ride under the learning area —
                        one grade on the report card, four in the classroom. */}
                    {components && components.length > 0 && <MapehLine components={components} />}
                  </TD>
                  {hasBasicComponents &&
                    BASIC_COMPONENTS.map((name) => {
                      const pct = percentOf(componentOf(subject, name));
                      return (
                        <TD key={name} align="right" className="hidden text-ink-2 sm:table-cell">
                          {pct === null ? (
                            <span className="text-ink-3">—</span>
                          ) : (
                            <span title="Component score — raw over highest possible score">
                              {score(pct)}
                            </span>
                          )}
                        </TD>
                      );
                    })}
                  <TD align="right" className="text-ink-2">
                    {score(initial)}
                  </TD>
                  <TD align="right" className="font-medium">
                    {quarterly === null ? (
                      <span className="text-ink-3">—</span>
                    ) : (
                      <span
                        title={isMapehArea ? 'Average of the MAPEH component grades' : undefined}
                        className={
                          'tabular-nums ' + (passTone(quarterly) === 'red' ? 'text-danger' : '')
                        }
                      >
                        {score(quarterly)}
                      </span>
                    )}
                  </TD>
                  <TD className="text-ink-2">{finalComp?.remarks ?? '—'}</TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </TableWrap>
      {hasBasicComponents && (
        <p className="mt-3 text-[12px] text-ink-3">
          Written work (WW) · Performance task (PT) · Quarterly assessment (QA) are component
          scores out of 100 per DepEd DO 8, s. 2015. The initial grade is the weighted average; the
          quarterly grade is its transmuted value on the DepEd scale, as shown on the report card.
          75 is passing. MAPEH shows the average of its Music, Arts, PE and Health grades.
        </p>
      )}
    </div>
  );
}

/** Term-tabbed grade report with the term GWA (MAPEH counted once, as printed). */
export function GradesView({
  payload,
  groups = null,
}: {
  payload: GradesPayload;
  groups?: SubjectGroupMap | null;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const terms = payload.terms;
  if (!terms.length) {
    return (
      <Card>
        <EmptyState
          icon="chartBar"
          title="No grades posted yet"
          body="Grades appear here once your teacher posts and finalizes them for the quarter — nothing to chase in the meantime."
        />
      </Card>
    );
  }
  const active = terms.find((t) => t.id === activeId) ?? terms[terms.length - 1];
  const grouped = groupMapehRows(active.subjects, groups);
  // The GWA averages the learning areas AS PRINTED — when MAPEH collapses into
  // one row it is counted once (the plain mean of its four components is
  // already carried by the parent FINAL). Without the grouping map the
  // payload's GWA prints unchanged.
  const gwa = hasMergedGroups(grouped)
    ? plainAverage(grouped.map((row) => quarterlyOf(row.subject)))
    : active.gwa;
  const honorsRange = gwa !== null && gwa >= 90 && gwa <= 100;

  return (
    <div className="space-y-4">
      {terms.length > 1 && (
        <Tabs
          value={active.id}
          onChange={(v) => setActiveId(v)}
          tabs={terms.map((t) => ({ value: t.id, label: t.code }))}
        />
      )}
      <Card>
        <CardHeader
          title={`${termLabel(active.code, active.type)} · ${active.academicYearCode}`}
          sub={`${formatDate(active.startsAt)} – ${formatDate(active.endsAt)}`}
          action={
            <div className="text-right">
              <p className="text-[12px] text-ink-2">General weighted average (GWA)</p>
              <p className="text-[22px] leading-none font-semibold tracking-tight tabular-nums text-ink">
                {gwa === null ? '—' : gwa.toFixed(2)}
              </p>
              {/* Honors context — with honors starts at a 90 GWA (DO 8, s. 2015 §8). */}
              {honorsRange && (
                <p className="mt-1 text-[12px] font-medium text-success">Within honors range</p>
              )}
            </div>
          }
        />
        <div className="px-5 pb-5">
          <SubjectGradesView term={active} groups={groups} />
        </div>
      </Card>
    </div>
  );
}
