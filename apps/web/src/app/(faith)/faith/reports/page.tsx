'use client';

import { useMemo } from 'react';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Skeleton,
  StatCard,
  TBody,
  TD,
  TH,
  THead,
  Table,
  TR,
  TableWrap,
} from '@/components/ui';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useApi } from '@/components/student/use-api';
import { M11Off } from '@/components/faith/M11Off';
import { LoadError } from '@/components/faith/LoadError';
import { eventKindLabel, eventKindTone, sacramentLabel } from '@/components/faith/status';
import type { FaithReports } from '@/components/faith/types';

function csvCell(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  return `"${s.replace(/"/g, '""')}"`;
}

export default function FaithReportsPage() {
  const { faithEnabled, activeCampus, user } = useSession();
  const canViewSacraments = user?.role === 'FFC';
  const reports = useApi<FaithReports>(faithEnabled ? '/faith/reports' : null);
  const data = reports.data;
  const sacramentsByType = data?.sacramentsByType ?? [];

  const totals = useMemo(() => {
    const list = data?.serviceHours ?? [];
    const sum = (key: 'approved' | 'pending' | 'rejected') =>
      Math.round(list.reduce((s, r) => s + r[key], 0) * 100) / 100;
    return {
      approved: sum('approved'),
      pending: sum('pending'),
      rejected: sum('rejected'),
      sacraments: sacramentsByType.reduce((s, r) => s + r.count, 0),
      attended: (data?.events ?? []).reduce((s, e) => s + e.attended, 0),
    };
  }, [data]);

  const csv = useMemo(() => {
    if (!data) return '';
    const header = ['Student', 'LRN', 'Section', 'Approved hours', 'Pending hours', 'Rejected hours'];
    const lines = data.serviceHours.map((s) =>
      [
        csvCell(s.name),
        csvCell(s.lrn),
        csvCell(s.section),
        csvCell(s.approved),
        csvCell(s.pending),
        csvCell(s.rejected),
      ].join(','),
    );
    return [header.join(','), ...lines].join('\r\n');
  }, [data]);

  function exportCsv() {
    if (!data) return;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `faith-service-hours-${activeCampus?.slug ?? 'campus'}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  if (!faithEnabled) {
    return (
      <div>
        <PageHeader title="Faith reports" sub="Service hours, sacraments and attendance" />
        <M11Off campusName={activeCampus?.name} />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Faith reports"
        sub={activeCampus ? activeCampus.name : undefined}
        actions={
          <>
            <Button variant="secondary" onClick={exportCsv} disabled={!data || !data.serviceHours.length}>
              Export CSV
            </Button>
            <Button variant="secondary" onClick={() => window.print()} disabled={!data}>
              Print
            </Button>
          </>
        }
      />

      <LoadError message={reports.error} onRetry={reports.reload} />

      <div className={canViewSacraments ? "grid gap-4 sm:grid-cols-2 lg:grid-cols-4" : "grid gap-4 sm:grid-cols-2 lg:grid-cols-3"}>
        <StatCard
          label="Approved service hours"
          value={reports.loading ? '—' : totals.approved}
          icon="checkCircle"
        />
        <StatCard
          label="Pending hours"
          value={reports.loading ? '—' : totals.pending}
          icon="clock"
        />
        {canViewSacraments && (
        <StatCard
          label="Sacraments recorded"
          value={reports.loading ? '—' : totals.sacraments}
          icon="cross"
        />
        )}
        <StatCard
          label="Event attendance"
          value={reports.loading ? '—' : totals.attended}
          icon="users"
          hint={data ? `across ${data.events.length} events` : undefined}
        />
      </div>

      <div className="mt-8">
        <Card>
          <CardHeader title="Service hours by student" sub="Approved, pending and rejected" />
          {reports.loading ? (
            <div className="px-5 pb-5">
              <Skeleton className="h-56 rounded-xl" />
            </div>
          ) : data && data.serviceHours.length ? (
            <TableWrap className="rounded-none border-x-0">
              <Table>
                <THead>
                  <TR>
                    <TH>Student</TH>
                    <TH>LRN</TH>
                    <TH>Section</TH>
                    <TH align="right">Approved</TH>
                    <TH align="right">Pending</TH>
                    <TH align="right">Rejected</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.serviceHours.map((s) => (
                    <TR key={s.studentId}>
                      <TD className="font-medium text-ink">{s.name}</TD>
                      <TD className="tabular-nums text-ink-2">{s.lrn ?? '—'}</TD>
                      <TD className="text-ink-2">{s.section ?? '—'}</TD>
                      <TD align="right">{s.approved}</TD>
                      <TD align="right">{s.pending || '—'}</TD>
                      <TD align="right">{s.rejected || '—'}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          ) : (
            <EmptyState
              icon="clipboard"
              title="No service hours logged"
              body="Once students submit community service, their hour totals appear here."
            />
          )}
        </Card>
      </div>

      <div className={canViewSacraments ? "mt-6 grid gap-6 lg:grid-cols-2" : "mt-6 grid gap-6 lg:grid-cols-1"}>
        {canViewSacraments && (
        <Card>
          <CardHeader title="Sacraments by type" />
          {reports.loading ? (
            <div className="px-5 pb-5">
              <Skeleton className="h-40 rounded-xl" />
            </div>
          ) : sacramentsByType.length ? (
            <div className="px-5 pb-5">
              <Table>
                <TBody>
                  {sacramentsByType.map((s) => (
                    <TR key={s.type}>
                      <TD>{sacramentLabel(s.type)}</TD>
                      <TD align="right">{s.count}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          ) : (
            <EmptyState icon="cross" title="No sacraments recorded" />
          )}
        </Card>

        )}

        <Card>
          <CardHeader title="Event attendance" sub="Recorded headcount per event" />
          {reports.loading ? (
            <div className="px-5 pb-5">
              <Skeleton className="h-40 rounded-xl" />
            </div>
          ) : data && data.events.length ? (
            <div className="px-5 pb-5">
              <Table>
                <TBody>
                  {data.events.map((e) => (
                    <TR key={e.id}>
                      <TD>
                        <div className="text-ink">{e.title}</div>
                        <div className="text-[12px] text-ink-3">{formatDate(e.startsAt)}</div>
                      </TD>
                      <TD align="center">
                        <Badge tone={eventKindTone(e.kind)}>{eventKindLabel(e.kind)}</Badge>
                      </TD>
                      <TD align="right">{e.attended}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          ) : (
            <EmptyState icon="calendar" title="No events recorded" />
          )}
        </Card>
      </div>
    </div>
  );
}
