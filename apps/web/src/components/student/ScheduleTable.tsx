'use client';

import { Card, EmptyState, TBody, TD, TH, THead, Table, TR, TableWrap } from '@/components/ui';
import { dayName, expandDays, schoolDayKey, WEEK_ORDER } from '@/components/student/status';
import type { SchedulePayload } from '@/components/student/portal-types';

export interface ScheduleEntry {
  key: string;
  code: string;
  subject: string;
  facultyName: string | null;
  room: string;
  start: string;
  end: string;
  day: string;
}

/** Flatten the per-load schedule JSON into one entry per meeting. */
export function flattenSchedule(payload: SchedulePayload | null): ScheduleEntry[] {
  if (!payload) return [];
  const out: ScheduleEntry[] = [];
  for (const row of payload.rows) {
    const slots = Array.isArray(row.schedule) ? row.schedule : [];
    for (const slot of slots) {
      for (const day of expandDays(slot?.day ?? '')) {
        out.push({
          key: `${row.id}:${day}:${slot.start}`,
          code: row.code,
          subject: row.subject,
          facultyName: row.facultyName,
          room: slot.room ?? '—',
          start: slot.start ?? '',
          end: slot.end ?? '',
          day,
        });
      }
    }
  }
  return out.sort(
    (a, b) =>
      WEEK_ORDER.indexOf(a.day as (typeof WEEK_ORDER)[number]) -
        WEEK_ORDER.indexOf(b.day as (typeof WEEK_ORDER)[number]) ||
      a.start.localeCompare(b.start),
  );
}

export function ScheduleTable({
  payload,
  day = null,
}: {
  payload: SchedulePayload | null;
  day?: string | null;
}) {
  const entries = flattenSchedule(payload).filter((e) => (day ? e.day === day : true));
  if (!entries.length) return null;
  return (
    <TableWrap>
      <Table>
        <THead>
          <TR>
            <TH>Day</TH>
            <TH>Time</TH>
            <TH>Subject</TH>
            <TH>Room</TH>
            <TH>Faculty</TH>
          </TR>
        </THead>
        <TBody>
          {entries.map((e) => (
            <TR key={e.key}>
              <TD className="whitespace-nowrap">{dayName(e.day)}</TD>
              <TD className="whitespace-nowrap tabular-nums">
                {e.start}–{e.end}
              </TD>
              <TD>
                <span className="font-medium text-ink">{e.subject}</span>
                <span className="ml-2 text-[12px] text-ink-3">{e.code}</span>
              </TD>
              <TD className="text-ink-2">{e.room}</TD>
              <TD className="text-ink-2">{e.facultyName ?? '—'}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </TableWrap>
  );
}

/** Compact card used on the student overview — today's meetings only. */
export function TodaysClasses({ payload }: { payload: SchedulePayload | null }) {
  const today = schoolDayKey(new Date());
  const entries = flattenSchedule(payload)
    .filter((e) => today !== null && e.day === today)
    .sort((a, b) => a.start.localeCompare(b.start));

  return (
    <Card>
      <div className="flex items-baseline justify-between gap-3 px-5 pt-5 pb-4">
        <div>
          <h2 className="text-[17px] font-semibold tracking-tight text-ink">Today</h2>
          <p className="mt-0.5 text-[13px] text-ink-2">
            {today ? dayName(today) : 'Weekend'} · {payload?.term ? payload.term.code : 'No active term'}
          </p>
        </div>
      </div>
      {entries.length ? (
        <div className="px-5 pb-5">
          <ul className="divide-y divide-hairline">
            {entries.map((e) => (
              <li key={e.key} className="flex items-center gap-3 py-3">
                <span className="w-[92px] shrink-0 text-[13px] tabular-nums text-ink-2">
                  {e.start}–{e.end}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium text-ink">{e.subject}</span>
                  <span className="block text-[12px] text-ink-3">
                    {e.room} · {e.facultyName ?? 'Faculty TBA'}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <EmptyState
          icon="calendar"
          title="No classes scheduled today"
          body={today ? 'There are no meetings on your load for today.' : 'Classes resume on the next school day.'}
        />
      )}
    </Card>
  );
}
