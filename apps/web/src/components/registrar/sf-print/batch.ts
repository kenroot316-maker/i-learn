/**
 * SF print-batch shared bits — form metadata, the batch cap and the tiny
 * helpers the print route + the reports-page entry card both need.
 *
 * Ported from legacy SFC-CSR/AASS (components/registrar/sf-print/batch.ts)
 * verbatim: every import it names already exists on this branch (the reports
 * panel imports the same payload types), so the only question was whether the
 * whole-section batch print route belongs here too — workplan item #3 (C5).
 *
 * Zero new deps: the "PDF export" is Chrome's print-to-PDF. The print dialog
 * is the exporter — the route presets @page size/orientation per form so
 * "Save as PDF" comes out DepEd-shaped with no user configuration.
 */
import type {
  Sf10Payload,
  Sf5Payload,
  Sf6Payload,
  Sf9Payload,
} from '@/components/registrar/reports/types';

/** The four school forms this feature prints as a section batch. */
export type SfPrintForm = 'sf9' | 'sf10' | 'sf5' | 'sf6';

/** Hard cap per batch render — protects the browser tab (60 learners max). */
export const SF_PRINT_BATCH_CAP = 60;

/** SF10 per-learner fetches run in small cohorts so a section batch doesn't open 60 sockets at once. */
export const SF10_FETCH_COHORT = 8;

export interface SfPrintFormMeta {
  code: SfPrintForm;
  /** Official DepEd form name (the print header already carries the full title). */
  label: string;
  /** What "batch" means for this form — shown on the entry card + toolbar. */
  batchNote: string;
  /** @page direction per DepEd convention: card/record portrait, tall sheets landscape. */
  orientation: 'portrait' | 'landscape';
  /** Grading period applies (SF9/SF5/SF6); SF10 is the whole school history. */
  needsTerm: boolean;
}

export const SF_PRINT_FORMS: ReadonlyArray<SfPrintFormMeta> = [
  {
    code: 'sf9',
    label: 'Report card (SF9)',
    batchNote: 'One report card per enrolled learner, page-broken — the class set.',
    orientation: 'portrait',
    needsTerm: true,
  },
  {
    code: 'sf10',
    label: 'Permanent record (SF10)',
    batchNote: 'One permanent record per learner — the whole Basic Ed history, no grading period.',
    orientation: 'portrait',
    needsTerm: false,
  },
  {
    code: 'sf5',
    label: 'Promotion report (SF5)',
    batchNote: 'The whole section on one landscape sheet — every learner, every learning area.',
    orientation: 'landscape',
    needsTerm: true,
  },
  {
    code: 'sf6',
    label: 'Promotion summary (SF6)',
    batchNote: 'All sections of the grade level on one landscape sheet.',
    orientation: 'landscape',
    needsTerm: true,
  },
];

export function sfPrintFormMeta(form: string): SfPrintFormMeta | null {
  return SF_PRINT_FORMS.find((row) => row.code === form) ?? null;
}

/** The print route for a form/section (+ optional grading period). */
export function sfPrintHref(form: SfPrintForm, sectionId: string, termId?: string): string {
  // Query-param route — output:export (Capacitor) cannot prerender
  // unenumerable dynamic segments like /print/[form]/[sectionId].
  const params = new URLSearchParams({ form, sectionId });
  if (termId) params.set('termId', termId);
  return `/registrar/reports/print?${params.toString()}`;
}

/** Split an array into fixed-size cohorts — the SF10 fetch pump uses this. */
export function chunked<T>(items: ReadonlyArray<T>, size: number): Array<Array<T>> {
  const out: Array<Array<T>> = [];
  for (let index = 0; index < items.length; index += size) {
    out.push(items.slice(index, index + size));
  }
  return out;
}

/** One rendered learner of a batch — successes carry the payload, failures carry the reason. */
export type Sf10BatchEntry =
  | { ok: true; studentId: string; payload: Sf10Payload }
  | { ok: false; studentId: string; name: string; error: string };

export type SfBatchPayload =
  | { form: 'sf9'; cards: Sf9Payload[] }
  | { form: 'sf10'; entries: Array<Sf10BatchEntry> }
  | { form: 'sf5'; sheet: Sf5Payload }
  | { form: 'sf6'; sheet: Sf6Payload };
