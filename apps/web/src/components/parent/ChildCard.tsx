'use client';

import Link from 'next/link';
import { Badge, Card } from '@/components/ui';
import { formatPeso } from '@/lib/format';
import { levelTypeLabel } from '@/components/student/status';
import type { ChildSummary } from '@/components/student/portal-types';

/** One child summary card for the parent overview. */
export function ChildCard({ child }: { child: ChildSummary }) {
  const name = `${child.firstName} ${child.lastName}`;
  return (
    <Card className="transition-shadow duration-apple ease-apple hover:shadow-apple">
      <div className="flex items-start justify-between gap-3 px-5 pt-5">
        <div className="min-w-0">
          <h3 className="text-[17px] font-semibold tracking-tight text-ink">{name}</h3>
          <p className="mt-0.5 text-[13px] text-ink-2">
            {child.section ? `${child.section} · ` : ''}
            {levelTypeLabel(child.levelType)}
            {child.lrn ? ` · LRN ${child.lrn}` : ''}
          </p>
        </div>
        {child.relationship && <Badge tone="gray">{child.relationship}</Badge>}
      </div>

      <dl className="mt-4 grid grid-cols-3 gap-4 px-5">
        <div>
          <dt className="text-[12px] text-ink-2">General weighted average (GWA)</dt>
          <dd className="mt-0.5 text-[18px] font-semibold tracking-tight tabular-nums text-ink">
            {child.gwa != null ? child.gwa.toFixed(2) : '—'}
          </dd>
        </div>
        <div>
          <dt className="text-[12px] text-ink-2">Attendance</dt>
          <dd className="mt-0.5 text-[18px] font-semibold tracking-tight tabular-nums text-ink">
            {child.attendanceRate != null ? `${child.attendanceRate}%` : '—'}
          </dd>
        </div>
        <div>
          <dt className="text-[12px] text-ink-2">Balance</dt>
          <dd className="mt-0.5 text-[18px] font-semibold tracking-tight tabular-nums text-ink">
            {formatPeso(child.balance)}
          </dd>
        </div>
      </dl>

      <div className="mt-4 flex items-center justify-between border-t border-hairline px-5 py-3">
        <span className="text-[12px] text-ink-3">
          {child.academicYearCode ? `SY ${child.academicYearCode}` : 'No active school year'}
        </span>
        <Link
          href={`/parent/children/${child.id}`}
          className="text-[13px] font-medium text-accent hover:opacity-75"
        >
          View details
        </Link>
      </div>
    </Card>
  );
}
