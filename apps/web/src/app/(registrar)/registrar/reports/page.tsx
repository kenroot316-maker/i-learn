'use client';

import { ReportsPanel } from '@/components/registrar/ReportsPanel';
import { HonorsCard } from './honors-card';

export default function RegistrarReportsPage() {
  return (
    <>
      <ReportsPanel />
      <div className="mt-6">
        <HonorsCard />
      </div>
    </>
  );
}
