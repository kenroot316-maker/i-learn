'use client';

import { Badge, Card, CardHeader, EmptyState, StatCard, TBody, TD, TH, THead, Table, TR, TableWrap } from '@/components/ui';
import { Icon } from '@/components/icons';
import { formatDate } from '@/lib/format';
import { attendanceLabel, attendanceTone } from '@/components/student/status';
import type { AttendancePayload } from '@/components/student/portal-types';

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map((n) => Number.parseInt(n, 10));
  if (!y || !m) return 'This month';
  return new Intl.DateTimeFormat('en-PH', { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1));
}

export function AttendancePanel({ payload }: { payload: AttendancePayload }) {
  const s = payload.summary;
  return (
    <div className="space-y-8">
      <div>
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 className="text-[17px] font-semibold tracking-tight text-ink">
            {monthLabel(s.month)}
          </h2>
          <p className="text-[13px] text-ink-2">
            {s.total} {s.total === 1 ? 'homeroom mark' : 'homeroom marks'} this month
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Attendance rate"
            value={s.rate === null ? '—' : `${s.rate}%`}
            icon="checkCircle"
            hint={`${s.PRESENT + s.LATE} present or late out of ${s.total} recorded homeroom marks, including excused`}
          />
          <StatCard label="Present" value={s.PRESENT} icon="check" />
          <StatCard label="Late" value={s.LATE} icon="clock" />
          <StatCard label="Absent" value={s.ABSENT} icon="alertCircle" hint={`${s.EXCUSED} excused`} />
        </div>

        {/* Absences lead the follow-up, not the arithmetic: a parent scanning this
            page must not have to subtract the red card from the green one. */}
        {s.ABSENT > 0 && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-danger/15 bg-danger/5 px-4 py-3 text-[13px] text-danger">
            <Icon name="alertCircle" className="mt-px h-4 w-4 shrink-0" />
            <span>
              {s.ABSENT} {s.ABSENT === 1 ? 'absence was' : 'absences were'} recorded this month
              {s.EXCUSED > 0
                ? ` — ${s.EXCUSED} ${s.EXCUSED === 1 ? 'is' : 'are'} excused. An excuse slip should be on file with the class adviser.`
                : '. Get in touch with the class adviser so these can be settled.'}
            </span>
          </div>
        )}
      </div>

      <Card>
        <CardHeader title="Recent records" sub="Most recent attendance marks across your subjects" />
        {payload.recent.length ? (
          <div className="px-5 pb-5">
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Date</TH>
                    <TH>Subject</TH>
                    <TH>Status</TH>
                    <TH>Note</TH>
                  </TR>
                </THead>
                <TBody>
                  {payload.recent.map((r) => (
                    <TR key={r.id}>
                      <TD className="whitespace-nowrap tabular-nums">{formatDate(r.date)}</TD>
                      <TD>
                        {r.subjectName ? (
                          <>
                            <span className="text-ink">{r.subjectName}</span>
                            {r.subjectCode && (
                              <span className="ml-2 text-[12px] text-ink-3">{r.subjectCode}</span>
                            )}
                          </>
                        ) : (
                          <span className="text-ink-2">Homeroom</span>
                        )}
                      </TD>
                      <TD>
                        <Badge tone={attendanceTone(r.status)}>{attendanceLabel(r.status)}</Badge>
                      </TD>
                      <TD className="text-ink-2">{r.note ?? '—'}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          </div>
        ) : (
          <EmptyState
            icon="checkCircle"
            title="No attendance records yet"
            body="Attendance marks appear here once faculty record your daily or subject attendance."
          />
        )}
      </Card>
    </div>
  );
}
