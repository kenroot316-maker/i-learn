'use client';

import { useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { RetryButton } from '@/components/portal/retry';
import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Field,
  Select,
  Skeleton,
  Table,
  TableWrap,
  TBody,
  TD,
  TH,
  THead,
  TR,
} from '@/components/ui';
import { api } from '@/lib/api';
import { type SectionRow, type YearsPayload } from '@/components/registrar/types';
import { gradeDisplay, type HonorsPayload } from '@/components/registrar/reports/types';

/**
 * Honors (DO 36 s. 2016, with the DO 15 s. 2026 single award riding along) —
 * the registrar's Academic Excellence Award sheet for one section and school
 * year. Reads GET /academic/reports/honors: whole-number finals per collapsed
 * learning area, the whole-number GWA and the award — DO 36 bands 90-94 With
 * Honors / 95-97 With High Honors / 98-100 With Highest Honors while the year
 * runs DO 8; the DO 15 single Academic Excellence Award (GA ≥ 90 AND no FG
 * below 80, listed alphabetically) once the year switches. Both rules are
 * computed for every Basic Ed row, so the sheet always shows the comparison.
 */

/* Award badges — neutral by design (de-gradient sweep 2026-10): the DO 36 tiers
   used to be gold/silver/orange tints, exactly the mixed-colour noise the boss
   flagged. One flat ink pill for every award (it inverts with the theme);
   the label text carries the tier. */
const AWARD_BADGES: Record<string, { label: string; className: string }> = {
  HIGHEST_HONORS: { label: 'With Highest Honors', className: 'text-ink' },
  HIGH_HONORS: { label: 'With High Honors', className: 'text-ink' },
  WITH_HONORS: { label: 'With Honors', className: 'text-ink' },
  ACADEMIC_EXCELLENCE: {
    label: 'Academic Excellence Award',
    className: 'text-ink',
  },
};

function AwardBadge({ award, label }: { award: string | null; label?: string }) {
  if (!award) return null;
  const badge = AWARD_BADGES[award] ?? { label: label ?? award, className: 'text-ink-2' };
  return (
    <span
      className={`inline-flex items-center text-[11px] font-medium whitespace-nowrap ${badge.className}`}
    >
      {label ?? badge.label}
    </span>
  );
}

export function HonorsCard() {
  const [sections, setSections] = useState<SectionRow[]>([]);
  const [years, setYears] = useState<YearsPayload['years']>([]);
  const [sectionId, setSectionId] = useState('');
  const [academicYearId, setAcademicYearId] = useState('');
  const [report, setReport] = useState<HonorsPayload | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  // The same two bootstrap reads the forms panel above uses — one roster, one
  // calendar — so both cards always offer the same sections and years.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [sectionRows, yearsPayload] = await Promise.all([
          api<SectionRow[]>('/academic/sections'),
          api<YearsPayload>('/academic/years'),
        ]);
        if (cancelled) return;
        setSections(sectionRows);
        setYears(yearsPayload.years ?? []);
        const first = sectionRows[0];
        setSectionId(first?.id ?? '');
        setAcademicYearId(first?.academicYear.id ?? yearsPayload.activeYearId ?? '');
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setBootstrapping(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Switching sections follows the section's own school year (honors is a
  // year-end sheet); the picker can still point at any other year after that.
  useEffect(() => {
    const section = sections.find((row) => row.id === sectionId);
    if (section) setAcademicYearId(section.academicYear.id);
  }, [sectionId, sections]);

  useEffect(() => {
    if (!sectionId || !academicYearId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const payload = await api<HonorsPayload>(
          `/academic/reports/honors?sectionId=${sectionId}&academicYearId=${academicYearId}`,
        );
        if (!cancelled) setReport(payload);
      } catch (e) {
        if (!cancelled) {
          setError((e as Error).message);
          setReport(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sectionId, academicYearId, nonce]);

  if (bootstrapping) {
    return (
      <Card className="p-6">
        <Skeleton className="h-64 rounded-2xl" />
      </Card>
    );
  }

  const isCollege = report?.section.levelType === 'COLLEGE';

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Icon name="graduationCap" className="h-5 w-5 text-ink-2" />
            Honors (DO 36 s. 2016)
            {report?.scheme === 'DO15' && (
              <Badge tone="purple">DO 15 s. 2026 — single award</Badge>
            )}
          </span>
        }
        sub="Academic Excellence Award — General Average ≥ 90 with a passing final grade in every learning area; DO 36 bands 90–94 With Honors, 95–97 With High Honors, 98–100 With Highest Honors on the whole-number GA. The DO 15 column previews the incoming single-award rule (GA ≥ 90 AND no final grade below 80, listed alphabetically) effective SY 2026-27."
        action={
          error ? (
            <RetryButton onClick={() => setNonce((value) => value + 1)} loading={loading} />
          ) : undefined
        }
      />

      <div className="flex flex-wrap items-end gap-3 px-5 pb-4">
        <Field label="Section" className="w-[280px]">
          <Select value={sectionId} onChange={(event) => setSectionId(event.target.value)}>
            {sections.map((row) => (
              <option key={row.id} value={row.id}>
                {row.gradeLevel} · {row.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="School year" className="w-[200px]">
          <Select
            value={academicYearId}
            onChange={(event) => setAcademicYearId(event.target.value)}
          >
            {years.map((year) => (
              <option key={year.id} value={year.id}>
                {year.code}
                {year.isActive ? ' · current' : ''}
              </option>
            ))}
          </Select>
        </Field>
        {report && (
          <p className="ml-auto text-[12px] text-ink-2">
            {report.summary.eligible} of {report.summary.learners} learners qualify
            {report.summary.highestHonors + report.summary.highHonors + report.summary.withHonors > 0
              ? ` · ${report.summary.highestHonors} highest · ${report.summary.highHonors} high · ${report.summary.withHonors} with honors`
              : ''}
            {report.summary.do15Eligible > 0
              ? ` · ${report.summary.do15Eligible} under the DO 15 single award`
              : ''}
          </p>
        )}
      </div>

      {error && (
        <div className="px-5 pb-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {loading ? (
        <div className="px-5 pb-6">
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      ) : !report ? null : report.rows.length === 0 ? (
        <EmptyState
          icon="users"
          title="Nobody is enrolled in this section for that school year"
          body="Honors are computed per enrolled learner — pick another section or school year."
        />
      ) : isCollege ? (
        <div className="px-5 pb-6">
          <ErrorNote>
            Honors applies to Basic Education sections only (DO 36 s. 2016) — College rows are
            listed without an award.
          </ErrorNote>
          <div className="mt-4">
            <HonorsTable report={report} showAward={false} />
          </div>
        </div>
      ) : (
        <div className="px-5 pb-6">
          <HonorsTable report={report} showAward />
        </div>
      )}
    </Card>
  );
}

function HonorsTable({ report, showAward }: { report: HonorsPayload; showAward: boolean }) {
  return (
    <TableWrap>
      <Table className="text-[13px] [&_td]:px-3 [&_th]:px-3">
        <THead>
          <TR>
            <TH className="w-[44px]">#</TH>
            <TH>Learner</TH>
            {report.subjects.map((subject) => (
              <TH key={subject.subjectId} align="center" className="whitespace-nowrap">
                <span title={subject.name}>{subject.code}</span>
              </TH>
            ))}
            <TH align="center">GWA</TH>
            {showAward && <TH align="center">Award ({report.scheme === 'DO15' ? 'DO 15' : 'DO 36'})</TH>}
            {showAward && <TH align="center">DO 15 preview</TH>}
          </TR>
        </THead>
        <TBody>
          {report.rows.map((row, index) => {
            const muted = !row.eligible;
            return (
              <TR key={row.enrollmentId} className={muted ? 'text-ink-3' : undefined}>
                <TD className="tabular-nums">{index + 1}</TD>
                <TD>
                  <span
                    className={`whitespace-nowrap font-medium ${muted ? 'text-ink-3' : 'text-ink'}`}
                  >
                    {row.name}
                  </span>
                  <span className="mt-0.5 block text-[11px] tabular-nums text-ink-3">
                    {row.lrn ?? 'No LRN on record'}
                    {muted && row.reasons.length > 0 ? ` · ${row.reasons.join(' · ')}` : ''}
                  </span>
                </TD>
                {report.subjects.map((subject) => {
                  const cell = row.finalBySubject.find(
                    (entry) => entry.subjectId === subject.subjectId,
                  );
                  const failed = cell?.final != null && cell.final < 75;
                  return (
                    <TD
                      key={subject.subjectId}
                      align="center"
                      className={`tabular-nums ${failed ? 'font-medium text-danger' : ''}`}
                    >
                      {gradeDisplay(cell?.final ?? null)}
                    </TD>
                  );
                })}
                <TD align="center" className="font-semibold tabular-nums">
                  {gradeDisplay(row.gwa)}
                </TD>
                {showAward && (
                  <TD align="center">
                    {/* The award under the year's active scheme — the print
                        label comes from the API so a DO 15 year reads
                        'Academic Excellence Award', a DO 8 year its band. */}
                    <AwardBadge award={row.award} label={row.awardLabel} />
                    {!row.award && <span className="text-[11px] text-ink-3">—</span>}
                  </TD>
                )}
                {showAward && (
                  <TD align="center">
                    <AwardBadge award={row.do15Award} />
                    {!row.do15Award && <span className="text-[11px] text-ink-3">—</span>}
                  </TD>
                )}
              </TR>
            );
          })}
        </TBody>
      </Table>
    </TableWrap>
  );
}
