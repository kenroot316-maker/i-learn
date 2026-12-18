'use client';

import { useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { RetryButton } from '@/components/portal/retry';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Select,
  SkeletonLines,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
} from '@/components/ui';
import { api, apiText, downloadText } from '@/lib/api';
import { percent, type SectionRow } from '@/components/registrar/types';

/**
 * The registrar's at-risk card (Track C C-b, item #13) — ported from legacy
 * AtRiskCard.tsx onto this repo's primitives.
 *
 * Consumes the FROZEN response of GET /academic/at-risk?sectionId= —
 * {sectionId, termId, basis, rows:[…]} — exactly as the API pins it, sorted
 * most-severe first BY THE API (this component deliberately does not re-sort).
 * Rows carry red chips for each failing subject, the attendance rate with its
 * absence count, and the reason badges (Grades / Attendance).
 *
 * Honesty rules this component keeps:
 *  · basis:'current' renders "unlocked grades — figures may still change" —
 *    the figures are mid-term and will move.
 *  · "Refer to guidance" is PLAIN NOTE TEXT: the guidance module (M15) does
 *    not exist, so there is deliberately no referral button to click.
 *  · The CSV download hits the API's own at-risk.csv — the same rows the
 *    on-screen table shows, rendered server-side, so the printed list and the
 *    screen can never disagree (the SF1-export wiring).
 *
 * PORT ADAPTATIONS (named):
 *  · Sections are self-managed (the /academic/sections pool, unfiltered) —
 *    the HonorsCard pattern on this page — instead of receiving an
 *    academicYearId prop; the API's watchlist takes only the section id.
 *  · Legacy's toast feedback has no counterpart in this repo's primitives —
 *    CSV failures render in the card's own ErrorNote instead.
 */

export interface AtRiskRow {
  studentId: string;
  name: string;
  lrn: string | null;
  gradeLevel: string;
  gradeFlags: Array<{ subjectCode: string; subjectName: string; final: number }>;
  attendance: { rate: number; absences: number } | null;
  reasons: Array<'GRADES' | 'ATTENDANCE'>;
}

export interface AtRiskPayload {
  sectionId: string;
  termId: string | null;
  basis: 'locked' | 'current';
  rows: AtRiskRow[];
}

function fileSafe(value: string): string {
  return (
    value
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'section'
  );
}

/** Compact figure for a chip: 74 → "74", 74.555 → "74.56" (the CSV carries the exact grade). */
function finalLabel(final: number): string {
  return String(Math.round(final * 100) / 100);
}

/** The API ships the rate on the percent scale; the ≤1 tolerance is legacy-verbatim belt-and-braces. */
function attendanceRate(rate: number): number {
  return rate <= 1 ? rate * 100 : rate;
}

export function AtRiskCard() {
  const [sections, setSections] = useState<SectionRow[]>([]);
  const [sectionsLoading, setSectionsLoading] = useState(true);
  const [sectionId, setSectionId] = useState('');
  const [payload, setPayload] = useState<AtRiskPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [csvBusy, setCsvBusy] = useState(false);

  // The sections the registrar API already exposes — the picker's pool.
  useEffect(() => {
    let cancelled = false;
    setSectionsLoading(true);
    setError(null);
    (async () => {
      try {
        const rows = await api<SectionRow[]>('/academic/sections');
        if (cancelled) return;
        setSections(rows);
        setSectionId((current) =>
          rows.some((row) => row.id === current) ? current : (rows[0]?.id ?? ''),
        );
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setSectionsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  // The at-risk rows themselves, refetched per section (and on Retry).
  useEffect(() => {
    if (!sectionId) {
      setPayload(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const data = await api<AtRiskPayload>(`/academic/at-risk?sectionId=${sectionId}`);
        if (!cancelled) setPayload(data);
      } catch (e) {
        if (!cancelled) {
          setPayload(null);
          setError((e as Error).message);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sectionId, nonce]);

  /** The API's own CSV — same rows as the table above, one builder (SF1-export wiring). */
  async function downloadCsv() {
    const section = sections.find((row) => row.id === sectionId) ?? null;
    if (!section) return;
    setCsvBusy(true);
    setCsvError(null);
    try {
      const csv = await apiText(`/academic/at-risk.csv?sectionId=${sectionId}`);
      downloadText(
        `at-risk_${fileSafe(section.name)}_${new Date().toISOString().slice(0, 10)}.csv`,
        csv,
      );
    } catch (e) {
      setCsvError(`At-risk export failed — ${(e as Error).message}`);
    } finally {
      setCsvBusy(false);
    }
  }

  const basisLine =
    payload?.basis === 'current'
      ? 'Based on unlocked grades — figures may still change.'
      : payload?.basis === 'locked'
        ? "Based on the section's latest locked term."
        : null;

  return (
    <Card>
      <CardHeader
        title="At-risk learners"
        sub={basisLine ?? 'Failing grades or attendance below 85%, whichever the records show.'}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={sectionId}
              onChange={(e) => setSectionId(e.target.value)}
              className="w-[240px]"
              aria-label="Section"
            >
              {sections.length === 0 && <option value="">No sections yet</option>}
              {sections.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.gradeLevel} · {section.name}
                </option>
              ))}
            </Select>
            <Button
              variant="secondary"
              onClick={() => void downloadCsv()}
              disabled={!sectionId || csvBusy || loading}
              loading={csvBusy}
            >
              <Icon name="download" className="h-4 w-4" />
              CSV
            </Button>
          </div>
        }
      />

      <div className="px-5 pb-5">
        {csvError && (
          <div className="mb-3">
            <ErrorNote>{csvError}</ErrorNote>
          </div>
        )}
        {error ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <ErrorNote>{error}</ErrorNote>
            <RetryButton onClick={() => setNonce((n) => n + 1)} />
          </div>
        ) : sectionsLoading || (loading && !payload) ? (
          <SkeletonLines lines={4} />
        ) : !payload || payload.rows.length === 0 ? (
          <EmptyState
            icon="checkCircle"
            title="No at-risk learners in this section."
            body="Everyone here is passing and attending so far. The list fills in as grades are published and attendance is recorded."
          />
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Learner</TH>
                  <TH>LRN</TH>
                  <TH>Failing subjects</TH>
                  <TH>Attendance</TH>
                  <TH>Flags</TH>
                </TR>
              </THead>
              <TBody>
                {payload.rows.map((row) => {
                  const rate = row.attendance ? attendanceRate(row.attendance.rate) : null;
                  return (
                    <TR key={row.studentId}>
                      <TD>
                        <span className="font-medium text-ink">{row.name}</span>
                        <span className="mt-0.5 block text-[12px] text-ink-3">
                          {row.gradeLevel}
                        </span>
                      </TD>
                      <TD className="tabular-nums text-ink-2">{row.lrn ?? '—'}</TD>
                      <TD>
                        {row.gradeFlags.length === 0 ? (
                          <span className="text-ink-3">—</span>
                        ) : (
                          <span className="flex flex-wrap gap-1.5">
                            {row.gradeFlags.map((flag) => (
                              <span
                                key={flag.subjectCode}
                                title={`${flag.subjectName} · final ${finalLabel(flag.final)}`}
                              >
                                <Badge tone="red">
                                  {flag.subjectCode} {finalLabel(flag.final)}
                                </Badge>
                              </span>
                            ))}
                          </span>
                        )}
                      </TD>
                      <TD className="tabular-nums">
                        {rate === null ? (
                          <span className="text-ink-3">No attendance data</span>
                        ) : (
                          <span className={rate < 85 ? 'font-medium text-warning' : 'text-ink-2'}>
                            {percent(rate)}
                            <span className="text-ink-3">
                              {' '}
                              · {row.attendance?.absences} absences
                            </span>
                          </span>
                        )}
                      </TD>
                      <TD>
                        <span className="flex flex-wrap gap-1.5">
                          {row.reasons.map((reason) => (
                            <Badge key={reason} tone={reason === 'GRADES' ? 'red' : 'amber'}>
                              {reason === 'GRADES' ? 'Grades' : 'Attendance'}
                            </Badge>
                          ))}
                        </span>
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </TableWrap>
        )}
      </div>

      {payload && payload.rows.length > 0 && (
        <p className="border-t border-hairline px-5 py-3.5 text-[12px] text-ink-3">
          Refer to guidance — there is no referral workflow wired up yet, so share the CSV with the
          guidance office directly. Rows are sorted most-severe first.
        </p>
      )}
    </Card>
  );
}
