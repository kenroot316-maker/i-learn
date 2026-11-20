'use client';

import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Field,
  Select,
  Skeleton,
  StatCard,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { weekdayLabel } from '@/components/faculty/types';
import { StaffAttendanceStatusBadge, TimeCell } from '@/components/attendance/bits';
import { type StaffMonthPayload } from '@/components/attendance/types';

/** The month as `YYYY-MM`, which is what the API takes. */
function monthOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * "My attendance" on `/account` — a staff member's own record.
 *
 * Self-service on purpose: the person who cares most about whether their time-in
 * registered is the person who scanned, and making them ask an administrator to
 * check is how a system acquires a support queue. The endpoint reads only the
 * caller's own rows.
 *
 * The work schedule is shown beside the record because "late" is meaningless
 * without it — a 07:45 arrival is early for a 08:00 shift and 15 minutes late
 * for a 07:30 one.
 */
export function MyAttendance() {
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const [payload, setPayload] = useState<StaffMonthPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setPayload(await api<StaffMonthPayload>(`/attendance/staff/me?month=${month}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    void load();
  }, [load]);

  // Three months back is enough for a payslip query; the select is not a date
  // picker because a staff record is read by month, not by day.
  const months = Array.from({ length: 3 }, (_, index) => {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() - index);
    return { value: monthOf(date), label: date.toLocaleDateString('en-PH', { month: 'long', year: 'numeric' }) };
  });

  if (loading && !payload) return <Skeleton className="h-64 w-full" />;

  return (
    <Card>
      <CardHeader
        title="My attendance"
        sub="Your own time-in and time-out, recorded by a station or by you."
        action={
          <div className="flex items-end gap-2">
            <Field label="Month">
              <Select value={month} onChange={(e) => setMonth(e.target.value)}>
                {months.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Button variant="secondary" onClick={() => void load()} disabled={loading}>
              <Icon name="refresh" className="h-4 w-4" />
            </Button>
          </div>
        }
      />

      <div className="px-5 pb-5">
        {error && <ErrorNote>{error}</ErrorNote>}

        {!error && payload && (
          <>
            <div className="mb-5 flex flex-wrap items-center gap-3">
              {payload.employeeNo ? (
                <Badge tone="blue">
                  <Icon name="idCard" className="mr-1 h-3 w-3" />
                  <span className="font-mono">{payload.employeeNo}</span>
                </Badge>
              ) : (
                <Badge tone="amber">
                  <Icon name="alertCircle" className="mr-1 h-3 w-3" />
                  No employee number — a scanner cannot read you
                </Badge>
              )}
              {payload.workSchedule && payload.workSchedule.length > 0 ? (
                <span className="text-[13px] text-ink-2">
                  Scheduled{' '}
                  {payload.workSchedule
                    .map((entry) => `${entry.day} ${entry.start}–${entry.end}`)
                    .join(' · ')}
                </span>
              ) : (
                <span className="text-[13px] text-ink-3">No work schedule on file</span>
              )}
            </div>

            <div className="mb-5 grid gap-4 sm:grid-cols-4">
              <StatCard label="Recorded" value={payload.summary.recorded} hint={`of ${payload.days} days`} />
              <StatCard label="Present" value={payload.summary.present} />
              <StatCard label="Late" value={payload.summary.late} />
              <StatCard label="Absent" value={payload.summary.absent} />
            </div>

            {payload.rows.length === 0 ? (
              <EmptyState
                icon="clock"
                title="Nothing recorded this month"
                body="Scans at a gate or a class station appear here. If you have been scanning and see nothing, check with the office that your employee number is on file."
              />
            ) : (
              <TableWrap>
                <Table>
                  <THead>
                    <TR>
                      <TH>Day</TH>
                      <TH>Status</TH>
                      <TH>In / out</TH>
                      <TH>Method</TH>
                      <TH>Note</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {payload.rows.map((row) => (
                      <TR key={row.date}>
                        <TD className="whitespace-nowrap text-[14px] text-ink">
                          {weekdayLabel(row.date)}
                          <span className="ml-2 text-[12px] tabular-nums text-ink-3">
                            {formatDate(row.date)}
                          </span>
                        </TD>
                        <TD>
                          <StaffAttendanceStatusBadge status={row.status} timeIn={row.timeIn} timeOut={row.timeOut} />
                        </TD>
                        <TD>
                          <TimeCell
                            timeIn={row.timeIn}
                            timeOut={row.timeOut}
                            minutesLate={row.minutesLate}
                          />
                        </TD>
                        <TD className="text-[13px] text-ink-3">{row.method}</TD>
                        <TD className="text-[13px] text-ink-3">{row.note ?? '—'}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </TableWrap>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
