'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icons';
import { Button, Card, CardHeader, EmptyState, ErrorNote, Field, Select, Skeleton } from '@/components/ui';
import { RetryButton } from '@/components/portal/retry';
import { api } from '@/lib/api';
import {
  TERM_TYPE_LABELS,
  type OverviewPayload,
  type SectionRow,
  type TermRef,
} from '@/components/registrar/types';
import type { EnrollmentOption } from '@/components/registrar/reports/types';
import {
  SF_PRINT_BATCH_CAP,
  SF_PRINT_FORMS,
  sfPrintHref,
  type SfPrintForm,
} from './batch';

/**
 * "Print batch (PDF)" entry card on the DepEd reports page — the front door of
 * the whole-section print views at /registrar/reports/print?form=…&sectionId=…
 * (query-param route). Ported from legacy SFC-CSR/AASS with the same contract:
 * one entry button per school form (SF9/SF10/SF5/SF6), fed by the shared
 * section + grading-period pickers; each button opens the print route, which
 * reuses the panel's print sheets and presets @page orientation per form. The
 * PDF itself is produced by the browser's print dialog (Save as PDF) — zero
 * new dependencies.
 *
 * The bootstrap reads the same endpoints the SF1 card runs
 * (GET /academic/sections + overview), plus the enrollment roster for the
 * SF9/SF10 learner count so the 60-learner batch cap can warn before the
 * registrar commits to a print run.
 */
export function SfPrintBatchCard() {
  const router = useRouter();
  const [sections, setSections] = useState<SectionRow[] | null>(null);
  const [terms, setTerms] = useState<TermRef[]>([]);
  const [sectionId, setSectionId] = useState('');
  const [termId, setTermId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  // Learner count for the selected section (SF9/SF10 batches) — best-effort:
  // a failed roster read only hides the count, never blocks the buttons.
  const [learnerCount, setLearnerCount] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setError(null);
      try {
        const [rows, overview] = await Promise.all([
          api<SectionRow[]>('/academic/sections'),
          api<OverviewPayload>('/academic/overview'),
        ]);
        if (cancelled) return;
        setSections(rows);
        setSectionId(rows[0]?.id ?? '');
        const termsInOrder = [...(overview.terms ?? [])].sort((a, b) =>
          a.startsAt.localeCompare(b.startsAt),
        );
        setTerms(termsInOrder);
        // Same default as ReportsPanel: the FIRST term of the year, not the
        // active one — grades accrue from Q1.
        setTermId(termsInOrder[0]?.id ?? overview.activeTerm?.id ?? '');
      } catch (e) {
        if (!cancelled) {
          setError((e as Error).message);
          setSections([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  useEffect(() => {
    if (!sectionId) return;
    let cancelled = false;
    // Drop the previous section's count while the new roster read is in
    // flight — the line falls back to section.enrolled instead of briefly
    // showing a number that belongs to the section just switched away from.
    setLearnerCount(null);
    (async () => {
      try {
        const roster = await api<EnrollmentOption[]>(
          `/enrollment?sectionId=${sectionId}&status=ENROLLED`,
        );
        if (!cancelled) setLearnerCount(roster.length);
      } catch {
        if (!cancelled) setLearnerCount(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sectionId]);

  const section = sections?.find((row) => row.id === sectionId) ?? null;

  function open(form: SfPrintForm) {
    if (!section) return;
    const meta = SF_PRINT_FORMS.find((row) => row.code === form);
    router.push(sfPrintHref(form, section.id, meta?.needsTerm ? termId || undefined : undefined));
  }

  return (
    <Card>
      <CardHeader
        title="Print batch (PDF)"
        sub="Whole-section print runs for DepEd submissions — the browser's print dialog produces the PDF (choose Save as PDF). Layouts reuse the official school-form sheets; page size is preset per form."
      />
      <div className="px-5 pb-5">
        {error && (
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <ErrorNote>{error}</ErrorNote>
            <RetryButton onClick={() => setNonce((value) => value + 1)} />
          </div>
        )}
        {sections === null ? (
          <Skeleton className="h-24 w-full rounded-2xl" />
        ) : sections.length === 0 && !error ? (
          <EmptyState
            icon="printer"
            title="No sections to print"
            body="School-form batches are per section — create a section and enrol its learners first."
          />
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Section" className="w-full sm:w-[300px]">
                <Select value={sectionId} onChange={(event) => setSectionId(event.target.value)}>
                  {sections.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.gradeLevel} · {row.name} — SY {row.academicYear.code}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Grading period" className="w-full sm:w-[240px]">
                <Select value={termId} onChange={(event) => setTermId(event.target.value)}>
                  {terms.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.code} · {TERM_TYPE_LABELS[row.type] ?? row.type}
                    </option>
                  ))}
                </Select>
              </Field>
              <p className="text-[13px] text-ink-2">
                {section
                  ? learnerCount !== null
                    ? `${learnerCount} enrolled learner${learnerCount === 1 ? '' : 's'}`
                    : `${section.enrolled} enrollment record${section.enrolled === 1 ? '' : 's'}`
                  : 'Pick a section.'}
                {learnerCount !== null && learnerCount > SF_PRINT_BATCH_CAP
                  ? ` — over the ${SF_PRINT_BATCH_CAP}-learner batch cap, print in two passes`
                  : ''}
              </p>
            </div>

            <ul className="mt-4 divide-y divide-hairline border-y border-hairline">
              {SF_PRINT_FORMS.map((meta) => (
                <li key={meta.code} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium text-ink">
                      {meta.label}
                      <span className="ml-2 text-[12px] font-normal text-ink-3">{meta.orientation}</span>
                    </p>
                    <p className="mt-0.5 text-[12px] text-ink-2">{meta.batchNote}</p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!section}
                    onClick={() => open(meta.code)}
                  >
                    <Icon name="printer" className="h-4 w-4" />
                    Print batch (PDF)
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Card>
  );
}
