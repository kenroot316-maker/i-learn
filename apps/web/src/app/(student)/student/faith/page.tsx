'use client';

import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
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
import { formatDate, formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { M11Off } from '@/components/faith/M11Off';
import {
  eventKindLabel,
  eventKindTone,
  sacramentLabel,
  serviceLogLabel,
  serviceLogTone,
} from '@/components/faith/status';
import type { StudentFaithPayload } from '@/components/student/portal-types';

export default function StudentFaithPage() {
  const { faithEnabled, activeCampus } = useSession();
  const faith = useApi<StudentFaithPayload>(faithEnabled ? '/portal/me/faith' : null);

  return (
    <div>
      <PageHeader
        title="Faith Formation"
        sub={`Sacramental records, retreats and service hours${activeCampus ? ` · ${activeCampus.name}` : ''}`}
      />

      {!faithEnabled ? (
        <M11Off campusName={activeCampus?.name} />
      ) : (
        <>
          {faith.error && (
            <div className="mb-6">
              <ErrorNote>{faith.error}</ErrorNote>
              <div className="mt-3">
                <RetryButton onClick={faith.reload} loading={faith.loading} />
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Service hours approved"
              value={faith.loading ? '—' : (faith.data?.serviceHours.approved ?? 0)}
              icon="clock"
            />
            <StatCard
              label="Pending approval"
              value={faith.loading ? '—' : (faith.data?.serviceHours.pending ?? 0)}
              icon="clock"
            />
            <StatCard
              label="Sacraments recorded"
              value={faith.loading ? '—' : (faith.data?.sacraments.length ?? 0)}
              icon="heart"
            />
            <StatCard
              label="Upcoming events"
              value={
                faith.loading
                  ? '—'
                  : (faith.data?.events.filter((e) => e.upcoming).length ?? 0)
              }
              icon="calendar"
            />
          </div>

          <div className="mt-8 grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="Service hours" sub="Submitted community service" />
              <div className="px-5 pb-5">
                {faith.loading ? (
                  <Skeleton className="h-40 rounded-2xl" />
                ) : faith.data && faith.data.logs.length ? (
                  <div className="space-y-3">
                    {faith.data.logs.map((l) => (
                      <div key={l.id} className="flex items-start justify-between gap-3 border-b border-hairline pb-3 last:border-0 last:pb-0">
                        <div className="min-w-0">
                          <p className="text-[14px] text-ink">{l.description}</p>
                          <p className="mt-0.5 text-[12px] text-ink-3">
                            {formatDate(l.date)} · {l.hours} hours
                            {l.reviewedByName ? ` · reviewed by ${l.reviewedByName}` : ''}
                          </p>
                          {l.reviewNote && (
                            <p className="mt-1 text-[12px] text-ink-2">{l.reviewNote}</p>
                          )}
                        </div>
                        <Badge tone={serviceLogTone(l.status)}>{serviceLogLabel(l.status)}</Badge>
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptyState
                    icon="clock"
                    title="No service hours logged"
                    body="Community service you render will appear here once the FFC office records it."
                  />
                )}
              </div>
            </Card>

            <Card>
              <CardHeader title="Sacramental records" sub="From your parish records" />
              <div className="px-5 pb-5">
                {faith.loading ? (
                  <Skeleton className="h-40 rounded-2xl" />
                ) : faith.data && faith.data.sacraments.length ? (
                  <TableWrap>
                    <Table>
                      <THead>
                        <TR>
                          <TH>Sacrament</TH>
                          <TH>Date</TH>
                          <TH>Church</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {faith.data.sacraments.map((s) => (
                          <TR key={s.id}>
                            <TD>{sacramentLabel(s.type)}</TD>
                            <TD className="whitespace-nowrap tabular-nums">{formatDate(s.date)}</TD>
                            <TD className="text-ink-2">{s.churchName ?? '—'}</TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </TableWrap>
                ) : (
                  <EmptyState
                    icon="heart"
                    title="No sacramental records"
                    body="Baptism, First Communion and Confirmation records will appear here once on file."
                  />
                )}
              </div>
            </Card>
          </div>

          <div className="mt-8">
            <Card>
              <CardHeader title="Formation events" sub="Retreats, recollections and Masses" />
              <div className="px-5 pb-5">
                {faith.loading ? (
                  <Skeleton className="h-40 rounded-2xl" />
                ) : faith.data && faith.data.events.length ? (
                  <div className="divide-y divide-hairline">
                    {faith.data.events.map((e) => (
                      <div key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[15px] font-medium text-ink">{e.title}</span>
                            <Badge tone={eventKindTone(e.kind)}>{eventKindLabel(e.kind)}</Badge>
                          </div>
                          <p className="mt-0.5 text-[12px] text-ink-3">
                            {formatDateTime(e.startsAt)}
                            {e.location ? ` · ${e.location}` : ''}
                          </p>
                        </div>
                        {e.upcoming ? (
                          <Badge tone="blue">Upcoming</Badge>
                        ) : e.attended === true ? (
                          <Badge tone="green">Attended</Badge>
                        ) : e.attended === false ? (
                          <Badge tone="gray">Not attended</Badge>
                        ) : (
                          <Badge tone="gray">No record</Badge>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptyState
                    icon="calendar"
                    title="No formation events"
                    body="Retreats, recollections and Masses scheduled for your campus will appear here."
                  />
                )}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
