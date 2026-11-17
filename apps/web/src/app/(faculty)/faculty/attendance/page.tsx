'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { Button, ErrorNote, Tabs } from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { AttendanceTaker } from '@/components/faculty/AttendanceTaker';
import { AttendanceLive } from '@/components/faculty/AttendanceLive';
import { ExcuseReview } from '@/components/faculty/ExcuseReview';
import { useApi } from '@/components/student/use-api';

type Mode = 'sheet' | 'live' | 'excuses';

/**
 * /faculty/attendance — two ways to do the same job, plus the excuse desk.
 *
 * The **Sheet** is the manual roll: pick a class, tap P/L/A/E, save. It is what
 * a teacher uses on a phone with no station nearby, and it is deliberately the
 * default because it is the path that always works.
 *
 * The **Live session** is the scan-station view: open a window for one class,
 * watch it fill in. It is the same attendance records underneath — a scan and a
 * tap write the same row — so the two tabs can never disagree about a learner.
 *
 * The **Excuse letters** tab (H4) is the review desk for parent-submitted
 * absence explanations; approving one flips that day's attendance to EXCUSED.
 *
 * The header and the "Quick mark" action live here rather than inside a tab, so
 * switching tabs does not move the title or lose the fastest path to marking a
 * single latecomer.
 */
export default function FacultyAttendancePage() {
  const { hasFeature, user } = useSession();
  const [mode, setMode] = useState<Mode>('sheet');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // The excuse tab's badge — a 1-row fetch just to read `total`, so a waiting
  // letter is visible before the tab is ever opened. Refreshed after decisions.
  const pendingExcuses = useApi<{ items: unknown[]; total: number }>(
    '/excuses?status=PENDING&limit=1',
  );
  const pendingExcuseCount = pendingExcuses.data?.total ?? null;

  const scanning = hasFeature('attendance.idScan');

  /**
   * Mark yourself present. A teacher arriving at their own classroom is the
   * commonest staff scan there is, and demanding they walk to a gate station to
   * do it is the kind of friction that gets a system abandoned.
   */
  async function markSelfHere() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const reply = await api<{ message: string; scannedAt: string }>('/attendance/staff/scan', {
        method: 'POST',
        body: JSON.stringify({ kind: 'IN', deviceLabel: 'Faculty portal' }),
      });
      setNotice(
        `${reply.message} — ${new Date(reply.scannedAt).toLocaleTimeString('en-PH', {
          hour: 'numeric',
          minute: '2-digit',
        })}`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Attendance"
        sub="Manual sheet and ID-scan sessions write the same record"
        actions={
          // `flex-wrap`: a non-wrapping flex container's min-content width is the SUM
          // of its children, so this group could not shrink below 394px and pushed the
          // page 4px sideways at a 400px viewport (measured 2026-10-14). PageHeader
          // wraps the row and lets this group shrink; wrapping *inside* it is what
          // actually breaks the line.
          <div className="flex flex-wrap items-center gap-2">
            {scanning && user && (
              <Button variant="ghost" loading={busy} onClick={() => void markSelfHere()}>
                <Icon name="idCard" className="h-4 w-4" />
                Time me in
              </Button>
            )}
            {scanning && (
              <Link href="/scan" className="inline-flex">
                <Button variant="secondary">
                  <Icon name="scan" className="h-4 w-4" />
                  Scan station
                </Button>
              </Link>
            )}
          </div>
        }
      />

      <div className="mb-5 space-y-3">
        {error && <ErrorNote>{error}</ErrorNote>}
        {notice && (
          <div className="flex items-start gap-2.5 rounded-xl border border-success/15 bg-success/5 px-4 py-3 text-[13px] text-success">
            <Icon name="checkCircle" className="mt-px h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
      </div>

      <div className="mb-5">
        <Tabs<Mode>
          value={mode}
          onChange={setMode}
          tabs={[
            { value: 'sheet', label: 'Sheet' },
            ...(scanning ? [{ value: 'live' as const, label: 'Live session' }] : []),
            // Count lives in the label itself: the segmented control is the
            // badge — no extra chrome, and it reads the same on mobile.
            {
              value: 'excuses',
              label:
                pendingExcuseCount && pendingExcuseCount > 0
                  ? `Excuse letters (${pendingExcuseCount})`
                  : 'Excuse letters',
            },
          ]}
        />
      </div>

      {mode === 'live' && scanning ? (
        <AttendanceLive />
      ) : mode === 'excuses' ? (
        <ExcuseReview onDecided={() => pendingExcuses.reload()} />
      ) : (
        <AttendanceTaker />
      )}
    </div>
  );
}
