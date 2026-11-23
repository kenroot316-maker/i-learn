'use client';

import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  IconButton,
  Menu,
  Skeleton,
  TBody,
  TD,
  TH,
  THead,
  Table,
  TR,
  TableWrap,
  Tabs,
} from '@/components/ui';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useApi } from '@/components/student/use-api';
import { M11Off } from '@/components/faith/M11Off';
import { LoadError } from '@/components/faith/LoadError';
import { EventModal } from '@/components/faith/EventModal';
import { AttendanceSheet } from '@/components/faith/AttendanceSheet';
import { eventKindLabel, eventKindTone } from '@/components/faith/status';
import type { FormationEvent } from '@/components/faith/types';

type Scope = 'upcoming' | 'past';

export default function FaithRetreatsPage() {
  const { faithEnabled, activeCampus } = useSession();
  const events = useApi<FormationEvent[]>(faithEnabled ? '/faith/events' : null);

  const [scope, setScope] = useState<Scope>('upcoming');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<FormationEvent | null>(null);
  const [attendanceFor, setAttendanceFor] = useState<FormationEvent | null>(null);

  const rows = useMemo(() => {
    const list = events.data ?? [];
    return scope === 'upcoming' ? list.filter((e) => e.upcoming) : list.filter((e) => !e.upcoming);
  }, [events.data, scope]);

  const upcomingCount = useMemo(
    () => (events.data ?? []).filter((e) => e.upcoming).length,
    [events.data],
  );
  const pastCount = useMemo(
    () => (events.data ?? []).filter((e) => !e.upcoming).length,
    [events.data],
  );

  if (!faithEnabled) {
    return (
      <div>
        <PageHeader title="Retreats & events" sub="Formation events and attendance" />
        <M11Off campusName={activeCampus?.name} />
      </div>
    );
  }

  function openCreate() {
    setEditing(null);
    setModalOpen(true);
  }

  return (
    <div>
      <PageHeader
        title="Retreats & events"
        sub="Retreats, recollections, masses and formation talks"
        actions={<Button onClick={openCreate}>New event</Button>}
      />

      <LoadError message={events.error} onRetry={events.reload} />

      <div className="mb-4">
        <Tabs<Scope>
          tabs={[
            { value: 'upcoming', label: `Upcoming (${upcomingCount})` },
            { value: 'past', label: `Past (${pastCount})` },
          ]}
          value={scope}
          onChange={setScope}
        />
      </div>

      {events.loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : events.error ? null : rows.length ? (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Event</TH>
                <TH>Kind</TH>
                <TH>Starts</TH>
                <TH>Location</TH>
                <TH align="right">Attended</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {rows.map((e) => (
                <TR key={e.id}>
                  <TD className="font-medium text-ink">{e.title}</TD>
                  <TD>
                    <Badge tone={eventKindTone(e.kind)}>{eventKindLabel(e.kind)}</Badge>
                  </TD>
                  <TD className="whitespace-nowrap tabular-nums text-ink-2">
                    {formatDateTime(e.startsAt)}
                  </TD>
                  <TD className="text-ink-2">{e.location ?? '—'}</TD>
                  <TD align="right">{e.attendanceCount || '—'}</TD>
                  <TD align="right" className="w-12">
                    <Menu
                      items={[
                        {
                          label: 'Take attendance',
                          icon: 'clipboardCheck',
                          onSelect: () => setAttendanceFor(e),
                        },
                        {
                          label: 'Edit',
                          icon: 'pencil',
                          onSelect: () => {
                            setEditing(e);
                            setModalOpen(true);
                          },
                        },
                      ]}
                    >
                      <IconButton icon="ellipsis" label="Event actions" />
                    </Menu>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      ) : (
        <Card>
          <EmptyState
            icon="calendar"
            title={scope === 'upcoming' ? 'No upcoming events' : 'No past events'}
            body={
              scope === 'upcoming'
                ? 'Schedule a retreat, recollection or mass to plan formation activities.'
                : 'Events move here once their start date has passed.'
            }
            action={scope === 'upcoming' ? <Button onClick={openCreate}>New event</Button> : undefined}
          />
        </Card>
      )}

      <EventModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        event={editing}
        onSaved={events.reload}
      />

      <AttendanceSheet
        open={!!attendanceFor}
        onClose={() => setAttendanceFor(null)}
        event={attendanceFor}
        onSaved={events.reload}
      />
    </div>
  );
}
