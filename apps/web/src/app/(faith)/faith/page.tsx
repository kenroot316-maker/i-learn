'use client';

import Link from 'next/link';
import { PageHeader } from '@/components/portal/shell';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  Skeleton,
  StatCard,
  TBody,
  TD,
  TR,
  Table,
} from '@/components/ui';
import { useSession } from '@/lib/session';
import { useApi } from '@/components/student/use-api';
import { M11Off } from '@/components/faith/M11Off';
import { LoadError } from '@/components/faith/LoadError';
import { sacramentLabel } from '@/components/faith/status';
import type { FaithOverview } from '@/components/faith/types';

export default function FaithOverviewPage() {
  const { faithEnabled, activeCampus } = useSession();
  const overview = useApi<FaithOverview>(faithEnabled ? '/faith/overview' : null);
  const data = overview.data;

  if (!faithEnabled) {
    return (
      <div>
        <PageHeader
          title="Faith Formation"
          sub="Sacramental records, retreats and service hours"
        />
        <M11Off campusName={activeCampus?.name} />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Faith Formation"
        sub={activeCampus ? activeCampus.name : undefined}
      />

      <LoadError message={overview.error} onRetry={overview.reload} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Sacraments recorded"
          value={overview.loading || overview.error ? '—' : (data?.sacraments ?? 0)}
          icon="cross"
          hint="All types, all time"
        />
        <StatCard
          label="Upcoming events"
          value={overview.loading || overview.error ? '—' : (data?.upcomingEvents ?? 0)}
          icon="calendar"
          hint={data ? `${data.totalEvents} total` : undefined}
        />
        <StatCard
          label="Pending service logs"
          value={overview.loading || overview.error ? '—' : (data?.pendingServiceLogs ?? 0)}
          icon="clock"
          hint="Awaiting review"
        />
        <StatCard
          label="Approved service hours"
          value={overview.loading || overview.error ? '—' : (data?.approvedHours ?? 0)}
          icon="checkCircle"
          hint="Community service"
        />
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Sacraments by type"
            sub={activeCampus?.name}
            action={
              <Link href="/faith/sacraments" className="text-[13px] font-medium text-accent">
                View all
              </Link>
            }
          />
          {overview.loading ? (
            <div className="px-5 pb-5">
              <Skeleton className="h-40 rounded-xl" />
            </div>
          ) : overview.error ? null : data && data.sacramentsByType.length ? (
            <div className="px-5 pb-5">
              <Table>
                <TBody>
                  {data.sacramentsByType.map((s) => (
                    <TR key={s.type}>
                      <TD>{sacramentLabel(s.type)}</TD>
                      <TD align="right">{s.count}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          ) : (
            <EmptyState
              icon="cross"
              title="No sacraments recorded"
              body="Record a baptism, confirmation or first communion to see the breakdown here."
              action={
                <Link href="/faith/sacraments">
                  <Button variant="secondary">Go to sacraments</Button>
                </Link>
              }
            />
          )}
        </Card>

        <Card>
          <CardHeader title="Module areas" sub="Where to go next" />
          <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2">
            <QuickLink
              href="/faith/sacraments"
              title="Sacraments"
              body="Record and edit sacramental milestones"
            />
            <QuickLink
              href="/faith/retreats"
              title="Retreats & events"
              body="Schedule formation events, take attendance"
            />
            <QuickLink
              href="/faith/service"
              title="Service hours"
              body="Approve or reject community service logs"
            />
            <QuickLink
              href="/faith/reports"
              title="Reports"
              body="Service totals, sacraments, attendance"
            />
          </div>
        </Card>
      </div>
    </div>
  );
}

function QuickLink({ href, title, body }: { href: string; title: string; body: string }) {
  return (
    <Link
      href={href}
      className="rounded-xl border border-hairline px-4 py-3 transition-colors duration-apple ease-apple hover:bg-surface"
    >
      <p className="text-[14px] font-medium text-ink">{title}</p>
      <p className="mt-1 text-[13px] text-ink-2">{body}</p>
    </Link>
  );
}
