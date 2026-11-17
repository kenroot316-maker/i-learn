'use client';

import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { Card, EmptyState, Spinner } from '@/components/ui';
import { useSession } from '@/lib/session';
import { ScanStation } from '@/components/attendance/ScanStation';

/**
 * /scan — the kiosk.
 *
 * Left ungated by role here because the layout already holds the same list the
 * API enforces; this only decides whether the campus has the module at all.
 * A campus without `attendance.idScan` gets a sentence explaining that, rather
 * than a card that answers 403 to every read.
 */
export default function ScanPage() {
  const { hasFeature, loading } = useSession();

  const scanning = hasFeature('attendance.idScan');

  return (
    <div>
      <PageHeader
        title="Scan station"
        sub="USB reader or camera — both write the same attendance record"
      />

      {loading ? (
        <div className="flex min-h-[240px] items-center justify-center text-ink-3">
          <Spinner className="h-6 w-6" />
        </div>
      ) : scanning ? (
        <ScanStation />
      ) : (
        <Card>
          <EmptyState
            icon="lock"
            title="ID scanning is not enabled for this campus"
            body="Attendance can still be taken on the manual sheet under Faculty → Attendance. Ask the campus administrator to enable ID Scanning."
          />
        </Card>
      )}

      <p className="mt-6 flex items-start gap-2 text-[12px] leading-relaxed text-ink-3">
        <Icon name="infoCircle" className="mt-px h-3.5 w-3.5 shrink-0" />
        <span>
          Leave this page open on the station device. It re-reads the day&rsquo;s
          sessions every five minutes, so it survives an overnight shift.
        </span>
      </p>
    </div>
  );
}
