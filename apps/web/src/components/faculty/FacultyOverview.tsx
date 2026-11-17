'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Skeleton,
  StatCard,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { formatDateLong } from '@/lib/format';
import type { LoadsPayload, OverviewPayload } from '@/components/registrar/types';
import { minutesOf, nextToday } from '@/components/faculty/types';
import { RetryButton } from '@/components/portal/retry';
import { WorkloadStrip } from '@/components/faculty/WorkloadStrip';

/** /faculty — the day's classes for the signed-in teacher. */
export function FacultyOverview() {
  const { user, hasFeature } = useSession();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const [data, setData] = useState<LoadsPayload | null>(null);
  const [adminData, setAdminData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (isSuperAdmin) {
        const payload = await api<OverviewPayload>('/academic/overview');
        setAdminData(payload);
        setData(null);
      } else {
        const payload = await api<LoadsPayload>('/academic/loads?mine=true');
        setData(payload);
        setAdminData(null);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  if (isSuperAdmin && loading) {
    return (
      <>
        <PageHeader title="Academic oversight" sub="Loading the active campus picture…" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} className="h-[104px] rounded-2xl" />
          ))}
        </div>
        <Skeleton className="mt-5 h-64 rounded-2xl" />
      </>
    );
  }

  if (isSuperAdmin && (error || !adminData)) {
    return (
      <>
        <PageHeader title="Academic oversight" />
        <ErrorNote>{error ?? 'The campus academic summary could not be loaded.'}</ErrorNote>
        <div className="mt-3">
          <RetryButton onClick={() => void load()} loading={loading} />
        </div>
      </>
    );
  }

  if (isSuperAdmin && adminData) {
    const { counts, academicYear, activeTerm, attendance } = adminData;
    return (
      <>
        <PageHeader
          title="Academic oversight"
          sub={`${adminData.campus?.name ?? 'Active campus'} · ${academicYear ? `SY ${academicYear.code}` : 'No school year configured'}${activeTerm ? ` · ${activeTerm.code}` : ''}`}
          actions={
            <>
              <Link href="/registrar/academic">
                <Button variant="secondary"><Icon name="bookOpen" className="h-4 w-4" /> Academic setup</Button>
              </Link>
              <Link href="/registrar/students">
                <Button><Icon name="users" className="h-4 w-4" /> Student register</Button>
              </Link>
            </>
          }
        />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Learners on register" value={counts.students} icon="users" hint={`${counts.enrolled} currently enrolled`} />
          <StatCard label="Sections" value={counts.sections} icon="bookOpen" hint={`${counts.capacity} available seats`} />
          <StatCard label="Subject loads" value={counts.loads} icon="chartBar" hint={`${counts.subjects} subjects configured`} />
          <StatCard label="Attendance" value={attendance.rate === null ? '—' : `${Math.round(attendance.rate)}%`} icon="checkCircle" hint={attendance.marked ? `${attendance.marked} marks · ${attendance.isToday ? 'today' : 'latest recorded day'}` : 'No attendance recorded yet'} />
        </div>

        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="Academic setup" sub="Network administrators can review the active campus configuration here." />
            <div className="space-y-3 px-5 pb-5">
              <AdminRow label="School year" value={academicYear?.code ?? 'Not configured'} ready={!!academicYear} />
              <AdminRow label="Active term" value={activeTerm?.code ?? 'Not configured'} ready={!!activeTerm} />
              <AdminRow label="Sections and subjects" value={`${counts.sections} sections · ${counts.subjects} subjects`} ready={counts.sections > 0 && counts.subjects > 0} />
              <Link href="/registrar/academic" className="inline-flex pt-1 text-[13px] font-semibold text-accent hover:underline">Open academic setup</Link>
            </div>
          </Card>
          <Card>
            <CardHeader title="Oversight workspaces" sub="Open the existing operational tools without using a teacher-only dashboard." />
            <div className="grid gap-2 px-5 pb-5 sm:grid-cols-2">
              <AdminWorkspaceLink href="/faculty/classes" title="Teaching loads" body="Review classes and assignments" />
              <AdminWorkspaceLink href="/faculty/gradebook" title="Class records" body="Review grades and term status" />
              <AdminWorkspaceLink href="/faculty/attendance" title="Attendance" body="Review campus attendance records" />
              {hasFeature('elections') && <AdminWorkspaceLink href="/admin/elections" title="Elections" body="Manage campus voting" />}
            </div>
          </Card>
        </div>
      </>
    );
  }

  if (loading) {
    return (
      <>
        <PageHeader title="Today" sub="Loading your teaching load…" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} className="h-[104px] rounded-2xl" />
          ))}
        </div>
        <Skeleton className="mt-5 h-72 rounded-2xl" />
      </>
    );
  }

  if (error || !data) {
    return (
      <>
        <PageHeader title="Today" />
        <ErrorNote>{error ?? 'Your teaching load could not be loaded.'}</ErrorNote>
        <div className="mt-3">
          <RetryButton onClick={() => void load()} loading={loading} />
        </div>
      </>
    );
  }

  const todays = data.loads.filter((load) => load.today.length > 0);
  const activeTerm = data.terms.find((term) => term.id === data.activeTermId) ?? null;
  const learners = [...new Set(todays.map((load) => load.section.id))].reduce(
    (sum, sectionId) =>
      sum + (todays.find((load) => load.section.id === sectionId)?.enrolled ?? 0),
    0,
  );
  const upcoming = nextToday(todays);

  return (
    <>
      <PageHeader
        title="Today"
        sub={
          <>
            {formatDateLong(new Date())}
            {activeTerm ? ` · ${activeTerm.code} (${activeTerm.type.toLowerCase()})` : ''}
          </>
        }
        actions={
          <>
            <Link href="/faculty/attendance">
              <Button variant="secondary">
                <Icon name="checkCircle" className="h-4 w-4" />
                Take attendance
              </Button>
            </Link>
            <Link href="/faculty/gradebook">
              <Button>
                <Icon name="chartBar" className="h-4 w-4" />
                Class record
              </Button>
            </Link>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Classes today"
          value={todays.length}
          icon="bookOpen"
          hint={`${data.loads.length} in your teaching load this school year`}
        />
        <StatCard
          label="Learners today"
          value={learners}
          icon="users"
          hint={`${new Set(todays.map((load) => load.section.id)).size} sections`}
        />
        <StatCard
          label="Next class"
          value={<span className="text-[20px]">{upcoming ? upcoming.start : 'Done'}</span>}
          icon="clock"
          hint={upcoming ? 'Starts at this time' : 'No more classes today'}
        />
        <StatCard
          label="Teacher"
          value={<span className="text-[18px]">{user?.name ?? '—'}</span>}
          icon="idCard"
          hint="Signed in"
        />
      </div>

      {/* Above the timetable on purpose: "who hasn't handed in, and what still
          needs marking" is the question a teacher opens this page to answer,
          and it should be answered before the day's schedule. */}
      <WorkloadStrip />

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader
            title="Today's classes"
            sub={`${todays.length} meeting${todays.length === 1 ? '' : 's'} on the timetable`}
          />
          {todays.length === 0 ? (
            <EmptyState
              icon="calendar"
              title="No classes on your timetable today"
              body="Nothing is scheduled for today. Your full teaching load is on My classes."
              action={
                <Link href="/faculty/classes">
                  <Button variant="secondary">
                    <Icon name="bookOpen" className="h-4 w-4" />
                    My classes
                  </Button>
                </Link>
              }
            />
          ) : (
            <ul className="divide-y divide-hairline border-t border-hairline">
              {todays
                .flatMap((load) =>
                  load.today.map((entry) => ({ load, entry })),
                )
                .sort((a, b) => minutesOf(a.entry.start) - minutesOf(b.entry.start))
                .map(({ load, entry }) => (
                  <li
                    key={`${load.id}:${entry.start}`}
                    className="flex flex-wrap items-center gap-3 px-5 py-4"
                  >
                    <div className="w-[92px] shrink-0">
                      <p className="text-[15px] font-semibold tracking-tight tabular-nums text-ink">
                        {entry.start}
                      </p>
                      <p className="text-[12px] text-ink-3 tabular-nums">{entry.end}</p>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-medium text-ink">
                        {load.subject.code} — {load.subject.name}
                      </p>
                      <p className="mt-0.5 text-[12px] text-ink-2">
                        {load.section.gradeLevel} · {load.section.name}
                        {entry.room ? ` · ${entry.room}` : ''} · {load.enrolled} learners
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Link href={`/faculty/attendance?load=${load.id}`}>
                        <Button variant="secondary" size="sm">
                          <Icon name="checkCircle" className="h-3.5 w-3.5" />
                          Attendance
                        </Button>
                      </Link>
                      <Link href={`/faculty/gradebook?load=${load.id}`}>
                        <Button size="sm">
                          <Icon name="chartBar" className="h-3.5 w-3.5" />
                          Class record
                        </Button>
                      </Link>
                    </div>
                  </li>
                ))}
            </ul>
          )}
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader title="This term" sub={activeTerm ? activeTerm.code : 'No active term'} />
            <div className="space-y-2.5 px-5 pb-5">
              <Row label="Teaching load" value={String(data.loads.length)} />
              <Row
                label="Sections"
                value={String(new Set(data.loads.map((load) => load.section.id)).size)}
              />
              <Row
                label="Subjects"
                value={String(new Set(data.loads.map((load) => load.subject.id)).size)}
              />
              {activeTerm && (
                <>
                  <div className="mt-3 border-t border-hairline pt-3">
                    <p className="text-[12px] text-ink-3">Term runs</p>
                    <p className="mt-1 text-[13px] text-ink">
                      {activeTerm.code} · {formatDateLong(new Date(activeTerm.startsAt))} –{' '}
                      {formatDateLong(new Date(activeTerm.endsAt))}
                    </p>
                  </div>
                  <div className="pt-1">
                    <Badge tone="green">Active</Badge>
                  </div>
                </>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="Quick links" />
            <div className="flex flex-col gap-2 px-5 pb-5">
              <Link href="/faculty/classes" className="w-full">
                <Button variant="secondary" className="w-full justify-start">
                  <Icon name="bookOpen" className="h-4 w-4" />
                  All my classes
                </Button>
              </Link>
              <Link href="/faculty/students" className="w-full">
                <Button variant="secondary" className="w-full justify-start">
                  <Icon name="users" className="h-4 w-4" />
                  Class lists
                </Button>
              </Link>
              <Link href="/faculty/announcements" className="w-full">
                <Button variant="secondary" className="w-full justify-start">
                  <Icon name="megaphone" className="h-4 w-4" />
                  Announcements
                </Button>
              </Link>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

function AdminRow({ label, value, ready }: { label: string; value: string; ready: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-hairline px-3 py-2.5">
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-ink">{label}</p>
        <p className="mt-0.5 text-[12px] text-ink-3">{value}</p>
      </div>
      <Badge tone={ready ? 'green' : 'amber'}>{ready ? 'Ready' : 'Needed'}</Badge>
    </div>
  );
}

function AdminWorkspaceLink({ href, title, body }: { href: string; title: string; body: string }) {
  return (
    <Link href={href} className="rounded-xl border border-hairline px-3.5 py-3 transition-colors hover:bg-surface">
      <p className="text-[13px] font-semibold text-ink">{title}</p>
      <p className="mt-0.5 text-[12px] text-ink-3">{body}</p>
    </Link>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[13px] text-ink-2">{label}</span>
      <span className="text-[14px] tabular-nums text-ink">{value}</span>
    </div>
  );
}
