'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { RetryButton } from '@/components/portal/retry';
import { Button, EmptyState, ErrorNote, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import {
  TERM_TYPE_LABELS,
  type OverviewPayload,
  type SectionRow,
  type TermRef,
} from '@/components/registrar/types';
import {
  Sf9Card,
  Sf10Sheet,
  Sf5Sheet,
  Sf6Sheet,
} from '@/components/registrar/reports/sheets';
import {
  type EnrollmentOption,
  type Sf10Payload,
  type Sf5Payload,
  type Sf6Payload,
  type Sf9Payload,
} from '@/components/registrar/reports/types';
import { useSubjectGroups } from '@/components/grading/useSubjectGroups';
import {
  SF_PRINT_BATCH_CAP,
  SF10_FETCH_COHORT,
  chunked,
  sfPrintFormMeta,
  type Sf10BatchEntry,
  type SfBatchPayload,
} from './batch';

/**
 * SF print batch — the whole-section print view for one school form. Reuses
 * the reports panel's print sheets verbatim (Sf9Card batch mode, Sf10Sheet,
 * Sf5Sheet, Sf6Sheet) and the same data endpoints the CSV exports read,
 * wrapped in one `#sf-print` root with the panel's print conventions: the
 * portal chrome is hidden in print, the root is re-anchored to the page
 * origin, and @page is preset per form (portrait SF9/SF10, landscape SF5/SF6,
 * 12mm margins).
 *
 * The PDF story is Chrome's print dialog — the toolbar says so honestly
 * ("Save as PDF"). Batch cap: 60 learners per render, noted in the toolbar.
 * SF10 has no batch endpoint (it is per learner), so the view pulls the
 * section roster and fetches records in small cohorts, streaming pages in.
 */
export function SfPrintBatchView() {
  const searchParams = useSearchParams();
  const router = useRouter();

  // Query-param route (print?form=sf9&sectionId=…&termId=…) — output:export
  // (Capacitor) cannot prerender unenumerable dynamic segments.
  const form = searchParams.get('form') ?? '';
  const sectionId = searchParams.get('sectionId') ?? '';
  const urlTermId = searchParams.get('termId') ?? '';

  const meta = useMemo(() => sfPrintFormMeta(form), [form]);

  const [sections, setSections] = useState<SectionRow[] | null>(null);
  const [terms, setTerms] = useState<TermRef[]>([]);
  const [defaultTermId, setDefaultTermId] = useState('');
  const [data, setData] = useState<SfBatchPayload | null>(null);
  const [rosterTotal, setRosterTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  // MAPEH grouping map — best-effort, same contract as the panel: a failed
  // fetch prints flat subject rows instead of failing the batch.
  const subjectGroups = useSubjectGroups(Boolean(meta));

  // Bootstrap: the campus section list (finds the routed section + its grade
  // level for SF6) and the term list (defaults the grading period when the
  // entry link carried none — same first-term-of-year rule as ReportsPanel).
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
        const termsInOrder = [...(overview.terms ?? [])].sort((a, b) =>
          a.startsAt.localeCompare(b.startsAt),
        );
        setTerms(termsInOrder);
        setDefaultTermId(termsInOrder[0]?.id ?? overview.activeTerm?.id ?? '');
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  const section = useMemo(
    () => sections?.find((row) => row.id === sectionId) ?? null,
    [sections, sectionId],
  );

  // Grading period: the URL wins; otherwise the bootstrap default. SF10 needs none.
  const effectiveTermId = meta?.needsTerm ? urlTermId || defaultTermId : '';

  // The grading period actually in effect (display code + type), for the toolbar.
  // Kept with the other hooks — above every early return — so hook order is
  // stable even when the route param flips between a valid and invalid form.
  const activeTerm = useMemo(
    () => terms.find((row) => row.id === effectiveTermId) ?? null,
    [terms, effectiveTermId],
  );

  // The batch fetch — one endpoint per form, the exact reads the CSV exports
  // and the panel sheets use (same auth/tenant semantics via api()).
  useEffect(() => {
    if (!meta || !section) return;
    if (meta.needsTerm && !effectiveTermId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        if (meta.code === 'sf9') {
          const cards = await api<Sf9Payload[]>(
            `/academic/reports/sf9-batch/${sectionId}?termId=${effectiveTermId}`,
          );
          if (!cancelled) setData({ form: 'sf9', cards });
        } else if (meta.code === 'sf10') {
          // SF10 is per learner — pull the section roster, cap it, then fetch
          // records in small cohorts so a 60-learner batch streams in instead
          // of hammering the API with 60 parallel requests. Individual
          // failures are collected and reported; they never fail the batch.
          const roster = await api<EnrollmentOption[]>(
            `/enrollment?sectionId=${sectionId}&status=ENROLLED`,
          );
          if (cancelled) return;
          setRosterTotal(roster.length);
          setData({ form: 'sf10', entries: [] });
          for (const cohort of chunked(roster.slice(0, SF_PRINT_BATCH_CAP), SF10_FETCH_COHORT)) {
            const results = await Promise.all(
              cohort.map(async (option): Promise<Sf10BatchEntry> => {
                try {
                  const payload = await api<Sf10Payload>(
                    `/academic/reports/sf10/${option.student.id}`,
                  );
                  return { ok: true, studentId: option.student.id, payload };
                } catch (e) {
                  return {
                    ok: false,
                    studentId: option.student.id,
                    name: option.student.name,
                    error: (e as Error).message,
                  };
                }
              }),
            );
            if (cancelled) return;
            setData((current) =>
              current?.form === 'sf10'
                ? { form: 'sf10', entries: [...current.entries, ...results] }
                : current,
            );
          }
        } else if (meta.code === 'sf5') {
          const sheet = await api<Sf5Payload>(
            `/academic/reports/sf5?sectionId=${sectionId}&termId=${effectiveTermId}`,
          );
          if (!cancelled) setData({ form: 'sf5', sheet });
        } else {
          const sheet = await api<Sf6Payload>(
            `/academic/reports/sf6?gradeLevel=${encodeURIComponent(section.gradeLevel)}&termId=${effectiveTermId}`,
          );
          if (!cancelled) setData({ form: 'sf6', sheet });
        }
      } catch (e) {
        if (!cancelled) {
          setError((e as Error).message);
          setData(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [meta, section, sectionId, effectiveTermId, nonce]);

  if (!meta) {
    return (
      <EmptyState
        icon="docText"
        title={`Unknown form "${form}"`}
        body="This print view serves SF9, SF10, SF5 and SF6 batches — start from the DepEd reports page."
        action={
          <Button variant="secondary" onClick={() => router.push('/registrar/reports')}>
            <Icon name="arrowLeft" className="h-4 w-4" />
            Back to reports
          </Button>
        }
      />
    );
  }

  if (error && !section) {
    return (
      <>
        <PageHeader title={`Print batch — ${meta.label}`} />
        <ErrorNote>{error}</ErrorNote>
        <div className="mt-3">
          <RetryButton onClick={() => setNonce((value) => value + 1)} loading={loading} />
        </div>
      </>
    );
  }

  if (sections !== null && !section) {
    return (
      <EmptyState
        icon="mapPin"
        title="Section not found on this campus"
        body="The print link points at a section your campus does not serve — pick the section again from the DepEd reports page."
        action={
          <Button variant="secondary" onClick={() => router.push('/registrar/reports')}>
            <Icon name="arrowLeft" className="h-4 w-4" />
            Back to reports
          </Button>
        }
      />
    );
  }

  return (
    <>
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          #sf-print, #sf-print * { visibility: visible !important; }
          /* Only the batch ROOT is re-anchored to the page origin. The reused
             Sf10Sheet hardcodes its own id="sf-print" on every learner block —
             those inner duplicates must stay IN FLOW (no absolute positioning)
             so each learner still page-breaks naturally; the id selector above
             only flips visibility, which the root already grants them. */
          .sf-batch-root {
            position: absolute !important;
            left: 0; top: 0; width: 100%;
            padding: 0; margin: 0;
          }
          /* Batch paper is the plain DepEd sheet: no fills, no shadows — black
             ink on white. The sheets' failing-mark text accents stay (signal,
             not decoration); backgrounds and elevation do not print. */
          .sf-batch-root * {
            background: transparent !important;
            box-shadow: none !important;
          }
          .sf-batch-root table { page-break-inside: auto; }
          .sf-batch-root tr { page-break-inside: avoid; }
          @page { size: ${meta.orientation}; margin: 12mm; }
        }
      `}</style>

      <div className="print:hidden">
        <PageHeader
          title={`Print batch — ${meta.label}`}
          sub={
            section
              ? `${section.gradeLevel} · ${section.name} · SY ${section.academicYear.code}` +
                (meta.needsTerm && activeTerm
                  ? ` · ${activeTerm.code} (${TERM_TYPE_LABELS[activeTerm.type] ?? activeTerm.type})`
                  : '')
              : 'Loading section…'
          }
          actions={
            <>
              <Button variant="secondary" onClick={() => router.push('/registrar/reports')}>
                <Icon name="arrowLeft" className="h-4 w-4" />
                Reports
              </Button>
              <Button onClick={() => window.print()} disabled={loading || !data}>
                <Icon name="printer" className="h-4 w-4" />
                Print / Save as PDF
              </Button>
            </>
          }
        />

        {error && (
          // A batch fetch failing AFTER the section loads previously showed the
          // note with no in-place recovery (escape was back to reports) — same
          // RetryButton + nonce bump the bootstrap branch uses.
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <ErrorNote>{error}</ErrorNote>
            <RetryButton onClick={() => setNonce((value) => value + 1)} loading={loading} />
          </div>
        )}

        <BatchStatus
          form={meta.code}
          data={data}
          rosterTotal={rosterTotal}
          loading={loading}
          sectionEnrolled={section?.enrolled ?? 0}
        />
      </div>

      {loading && !(data?.form === 'sf10' && data.entries.length > 0) ? (
        <Skeleton className="h-96 rounded-2xl print:hidden" />
      ) : data && (data.form === 'sf9' || data.form === 'sf10') && batchEmpty(data, loading, rosterTotal) ? (
        <EmptyState
          icon="users"
          title="Nobody is enrolled in this section"
          body={`A ${meta.code.toUpperCase()} batch prints one form per enrolled learner — enrol learners into the section first.`}
        />
      ) : data ? (
        <div id="sf-print" className="sf-batch-root">
          {data.form === 'sf9' &&
            data.cards.slice(0, SF_PRINT_BATCH_CAP).map((card) => (
              // batch mode: no per-card #sf-print id, one page-break after each card
              <Sf9Card key={card.learner.studentId} data={card} batch subjectGroups={subjectGroups} />
            ))}
          {data.form === 'sf10' &&
            data.entries.map((entry, index) =>
              entry.ok ? (
                <section
                  key={entry.studentId}
                  // Every learner starts on a fresh sheet (CSS break-before: page);
                  // Sf10Sheet itself page-breaks between school years inside.
                  style={index > 0 ? { breakBefore: 'page' } : undefined}
                >
                  <Sf10Sheet data={entry.payload} subjectGroups={subjectGroups} />
                </section>
              ) : null,
            )}
          {data.form === 'sf5' && <Sf5Sheet data={data.sheet} />}
          {data.form === 'sf6' && <Sf6Sheet data={data.sheet} />}
        </div>
      ) : null}

      <p className="mt-4 text-[12px] text-ink-3 print:hidden">
        The browser's print dialog is the PDF export — choose <span className="font-medium text-ink-2">Save as PDF</span>{' '}
        as the destination. Layouts reuse the DepEd school-form sheets (DO 58, s. 2017) already printed on this desk;
        page size is preset per form ({meta.orientation} for {meta.label}, 12&nbsp;mm margins). Nothing is uploaded —
        the PDF never leaves this machine until you submit it.
      </p>
    </>
  );
}

/**
 * Per-learner batches (SF9 class set, SF10 roster) with nothing to render get
 * the honest empty state instead of a blank batch root. SF10 counts an empty
 * ROSTER only — a roster that failed to load records still shows its failure
 * list in BatchStatus rather than pretending nobody is enrolled.
 */
function batchEmpty(
  data: SfBatchPayload,
  loading: boolean,
  rosterTotal: number,
): boolean {
  if (data.form === 'sf9') return data.cards.length === 0;
  if (data.form === 'sf10') return !loading && rosterTotal === 0;
  return false;
}

/**
 * Screen-only batch status: learner counts, the 60-learner cap note and the
 * SF10 per-learner failure list. A failed read must never look like data, and
 * a capped batch must say exactly what was left out.
 */
function BatchStatus({
  form,
  data,
  rosterTotal,
  loading,
  sectionEnrolled,
}: {
  form: 'sf9' | 'sf10' | 'sf5' | 'sf6';
  data: SfBatchPayload | null;
  rosterTotal: number;
  loading: boolean;
  sectionEnrolled: number;
}) {
  if (!data) {
    return loading ? (
      <p className="mb-4 text-[12px] text-ink-3">Loading the batch…</p>
    ) : null;
  }

  if (data.form === 'sf9') {
    const rendered = Math.min(data.cards.length, SF_PRINT_BATCH_CAP);
    const overCap = data.cards.length - rendered;
    return (
      <div className="mb-4 text-[12px] text-ink-2">
        <p>
          <span className="font-medium text-ink">{rendered}</span> report card{rendered === 1 ? '' : 's'} in this
          batch{data.cards.length === 0 && sectionEnrolled > 0 ? ` (section roster shows ${sectionEnrolled})` : ''}.
        </p>
        {overCap > 0 && (
          <p className="mt-1 flex items-center gap-1.5">
            <Icon name="alertCircle" className="h-3.5 w-3.5" />
            {overCap} learner{overCap === 1 ? '' : 's'} over the {SF_PRINT_BATCH_CAP}-learner batch cap are not
            rendered — print the rest in a second pass.
          </p>
        )}
      </div>
    );
  }

  if (data.form === 'sf10') {
    const ok = data.entries.filter((entry) => entry.ok);
    const failed = data.entries.filter((entry) => !entry.ok);
    const overCap = Math.max(rosterTotal - SF_PRINT_BATCH_CAP, 0);
    return (
      <div className="mb-4 text-[12px] text-ink-2">
        <p>
          <span className="font-medium text-ink">{ok.length}</span> of {rosterTotal} learner record
          {rosterTotal === 1 ? '' : 's'} loaded{loading ? ' — streaming in…' : ''}.
        </p>
        {overCap > 0 && (
          <p className="mt-1 flex items-center gap-1.5">
            <Icon name="alertCircle" className="h-3.5 w-3.5" />
            {overCap} learner{overCap === 1 ? '' : 's'} over the {SF_PRINT_BATCH_CAP}-learner batch cap are not
            rendered — print the rest in a second pass.
          </p>
        )}
        {failed.length > 0 && (
          <p className="mt-1 flex items-start gap-1.5">
            <Icon name="alertCircle" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {failed.length} record{failed.length === 1 ? '' : 's'} could not be loaded and are skipped
              (reprint after fixing): {failed.map((entry) => entry.name).join(', ')}.
            </span>
          </p>
        )}
      </div>
    );
  }

  if (data.form === 'sf5') {
    return (
      <div className="mb-4 text-[12px] text-ink-2">
        <p>
          One landscape sheet covering{' '}
          <span className="font-medium text-ink">{data.sheet.rows.length}</span> learner
          {data.sheet.rows.length === 1 ? '' : 's'}.
        </p>
      </div>
    );
  }

  return (
    <div className="mb-4 text-[12px] text-ink-2">
      <p>
        One landscape sheet covering{' '}
        <span className="font-medium text-ink">{data.sheet.sections.length}</span> section
        {data.sheet.sections.length === 1 ? '' : 's'} of {data.sheet.gradeLevel}.
      </p>
    </div>
  );
}
