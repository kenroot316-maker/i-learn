'use client';

import { Suspense } from 'react';
import { Skeleton } from '@/components/ui';
import { PageHeader } from '@/components/portal/shell';
import { SfPrintBatchView } from '@/components/registrar/sf-print/SfPrintBatchView';

/**
 * /registrar/reports/print?form=sf9&sectionId=…&termId=… — the whole-section
 * print batch for one DepEd school form (SF9/SF10/SF5/SF6). Ported from
 * legacy SFC-CSR/AASS (workplan item #3, C5). Query-param route by design:
 * output:export (Capacitor) cannot prerender unenumerable dynamic segments.
 * The view is client-side (session auth via the registrar layout,
 * bearer-tokened reads) and reads the params in a Suspense boundary — same
 * pattern as the apply wizard. Print behavior lives in SfPrintBatchView:
 * portal chrome hidden, @page preset per form, one page-break per learner.
 */
export default function SfPrintBatchPage() {
  return (
    <Suspense
      fallback={
        <>
          <PageHeader title="Print batch" sub="Loading the school-form batch…" />
          <Skeleton className="h-96 rounded-2xl" />
        </>
      }
    >
      <SfPrintBatchView />
    </Suspense>
  );
}
