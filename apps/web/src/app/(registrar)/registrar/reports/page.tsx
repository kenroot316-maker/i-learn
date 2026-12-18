'use client';

import { ReportsPanel } from '@/components/registrar/ReportsPanel';
import { AtRiskCard } from '@/components/registrar/AtRiskCard';
import { SfPrintBatchCard } from '@/components/registrar/sf-print/SfPrintBatchCard';
import { HonorsCard } from './honors-card';

export default function RegistrarReportsPage() {
  return (
    <>
      <ReportsPanel />
      {/* Whole-section batch print runs (SF9/SF10/SF5/SF6) — the print route's
          front door, ported from legacy as part of the C5 parity item. Sits
          under the panel because it prints the same sheets from the same data. */}
      <div className="mt-6">
        <SfPrintBatchCard />
      </div>
      <div className="mt-6">
        <HonorsCard />
      </div>
      {/* Track C C-b early-warning watchlist (item #13) — the registrar's
          at-risk card with its CSV twin, beside the honors sheet it sits
          beside in legacy. */}
      <div className="mt-6">
        <AtRiskCard />
      </div>
    </>
  );
}
