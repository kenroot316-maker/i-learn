'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Icon, type IconName } from '@/components/icons';
import type { FeatureKey } from '@aass/shared';
import {
  Badge, Button, Card, EmptyState, ErrorNote, ProgressBar, Skeleton,
  StatCard, TBody, TD, TH, THead, TR, Table, TableWrap,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import {
  entityTone, LEVEL_LABELS, shortRole,
  type AnnouncementRow, type AuditRow, type LevelType, type UserRow,
} from '@/components/admin/shared';

const quickActions = [
  { href: '/admin/users', icon: 'users', title: 'Manage users', description: 'Accounts, roles and access' },
  { href: '/admin/campuses', icon: 'building', title: 'Manage campuses', description: 'Campus setup and feature configuration' },
  { href: '/admin/announcements', icon: 'megaphone', title: 'Announcements', description: 'Share an update with your community' },
  { href: '/admin/audit', icon: 'shield', title: 'Audit activity', description: 'Review important system changes' },
] as const;

interface SuperAdminModuleAction {
  href: string;
  icon: IconName;
  title: string;
  description: string;
  feature?: FeatureKey;
  faithOnly?: boolean;
}

const superAdminModules: SuperAdminModuleAction[] = [
  { href: '/registrar/admissions', icon: 'clipboard', title: 'Admissions', description: 'Applications, intake and registrar decisions' },
  { href: '/registrar/students', icon: 'users', title: 'Student records', description: 'Learner directory and student profiles' },
  { href: '/registrar/enrollment', icon: 'clipboardCheck', title: 'Enrollment', description: 'School-year enrollment and section placement' },
  { href: '/registrar/academic', icon: 'bookOpen', title: 'Academic setup', description: 'School years, terms, sections, subjects and loads' },
  { href: '/registrar/approvals', icon: 'checkCircle', title: 'Grade approvals', description: 'Review class records and teacher unlock requests' },
  { href: '/registrar/reports', icon: 'docText', title: 'DepEd reports', description: 'Learner and school reporting forms' },
  { href: '/faculty/classes', icon: 'bookOpen', title: 'Faculty classes', description: 'Teaching loads, class rosters and schedules' },
  { href: '/faculty/attendance', icon: 'checkCircle', title: 'Attendance', description: 'Class attendance sheets and summaries' },
  { href: '/faculty/gradebook', icon: 'chartBar', title: 'Gradebook', description: 'Class records, grading and term reviews' },
  { href: '/faculty/tasks', icon: 'clipboardCheck', title: 'Academic tasks', description: 'Assignments, activities, projects and quizzes', feature: 'tasks' },
  { href: '/admin/elections', icon: 'ballot', title: 'Election management', description: 'Configure elections, positions, candidates and voter rolls', feature: 'elections' },
  { href: '/vote', icon: 'userCheck', title: 'Voting portal', description: 'Open the voter-facing campus elections experience', feature: 'elections' },
  { href: '/admin/elections', icon: 'trophy', title: 'Advanced elections', description: 'Branded pages, candidate galleries, live turnout and exports', feature: 'elections.advanced' },
  { href: '/scan', icon: 'scan', title: 'ID scan station', description: 'Kiosk attendance time-in and time-out', feature: 'attendance.idScan' },
  { href: '/admin/attendance', icon: 'clipboard', title: 'Scan oversight', description: 'Review scan activity and attendance station records', feature: 'attendance.idScan' },
  { href: '/finance', icon: 'wallet', title: 'Finance office', description: 'Fee structures, assessments, payments and reports' },
  { href: '/faith', icon: 'sparkle', title: 'Faith Formation', description: 'Sacramental records, events and service hours', faithOnly: true },
];

interface AcademicSetupSnapshot {
  academicYear: { id: string; code: string } | null;
  activeTerm: { id: string; code: string } | null;
  counts: {
    students: number;
    sections: number;
    subjects: number;
    loads: number;
    capacity: number;
    enrolled: number;
  };
}

interface ElectionSetupSnapshot {
  id: string;
}

/** /admin — visual network command center using the existing live API data. */
export default function AdminOverviewPage() {
  const { campuses, user, activeCampus, faithEnabled, hasFeature } = useSession();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [academicSetup, setAcademicSetup] = useState<AcademicSetupSnapshot | null>(null);
  const [electionCount, setElectionCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setAcademicSetup(null);
      setElectionCount(null);
      try {
        const [userRows, announcementRows, auditRows] = await Promise.all([
          api<UserRow[]>('/users'),
          api<AnnouncementRow[]>('/announcements?limit=100'),
          api<AuditRow[]>('/audit?limit=6'),
        ]);
        if (cancelled) return;
        setUsers(userRows);
        setAnnouncements(announcementRows);
        setAudit(auditRows);
        setError(null);

        // The launch checklist is tenant-specific. Refresh it whenever the
        // network administrator switches the active campus; optional reads
        // must not take down the core dashboard if a module is unavailable.
        if (user?.role === 'SUPER_ADMIN' && activeCampus) {
          const [academicResult, electionResult] = await Promise.allSettled([
            api<AcademicSetupSnapshot>('/academic/overview'),
            hasFeature('elections')
              ? api<ElectionSetupSnapshot[]>('/elections/admin')
              : Promise.resolve([] as ElectionSetupSnapshot[]),
          ]);
          if (cancelled) return;
          if (academicResult.status === 'fulfilled') setAcademicSetup(academicResult.value);
          if (electionResult.status === 'fulfilled') setElectionCount(electionResult.value.length);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [nonce, activeCampus?.id, user?.role, hasFeature]);

  const activeAccounts = users.filter((u) => u.active).length;
  const inactiveAccounts = users.length - activeAccounts;
  const faithCampuses = campuses.filter((c) => c.faithFormationEnabled).length;
  const faithCoverage = campuses.length ? (faithCampuses / campuses.length) * 100 : 0;
  const activePercent = users.length ? (activeAccounts / users.length) * 100 : 0;
  const firstName = user?.name?.trim().split(/\s+/)[0] || 'Administrator';
  const visiblePlatformModules = useMemo(
    () =>
      user?.role === 'SUPER_ADMIN'
        ? superAdminModules.map((module) => ({
            ...module,
            available:
              (!module.feature || hasFeature(module.feature)) &&
              (!module.faithOnly || faithEnabled),
          }))
        : [],
    [user?.role, hasFeature, faithEnabled],
  );

  const roleCounts = useMemo(
    () => Object.entries(users.reduce<Record<string, number>>((acc, u) => {
      acc[u.role] = (acc[u.role] ?? 0) + 1;
      return acc;
    }, {}))
      .map(([role, count]) => ({ role, count }))
      .sort((a, b) => b.count - a.count || a.role.localeCompare(b.role)),
    [users],
  );
  const maxRoleCount = Math.max(1, ...roleCounts.map((item) => item.count));

  return (
    <div className="space-y-8">
      <section className="flex min-w-0 flex-col gap-4 border-b border-hairline pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-meta font-semibold tracking-[0.08em] text-ink-3 uppercase">
            <span>Network control center</span>
            <span aria-hidden="true">·</span>
            <span className="font-medium tracking-normal normal-case">{campuses.length} {campuses.length === 1 ? 'campus' : 'campuses'}</span>
          </div>
          <h1>Welcome back, {firstName}</h1>
          <p className="mt-2 max-w-2xl text-body text-ink-2">
            Review campus coverage, account access and the latest network activity.
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">
          <Button variant="secondary" size="md" onClick={() => setNonce((n) => n + 1)}>
            <Icon name="refresh" className="h-4 w-4" /> Refresh overview
          </Button>
          <Link href="/admin/users">
            <Button size="md"><Icon name="plus" className="h-4 w-4" /> Add user</Button>
          </Link>
        </div>
      </section>

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{error}</ErrorNote>
          <Button variant="secondary" size="sm" onClick={() => setNonce((n) => n + 1)}>
            <Icon name="refresh" className="h-4 w-4" /> Retry
          </Button>
        </div>
      )}

      <section aria-label="Network summary">
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2>Network summary</h2>
            <p className="mt-0.5 text-[13px] text-ink-3">The key numbers to orient your day</p>
          </div>
          <span className="text-[11px] font-medium text-ink-3">Live overview</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {loading ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[116px] rounded-2xl" />) : (
            <>
              <StatCard label="Campuses" value={campuses.length} icon="building" hint="Across the network" />
              <StatCard label="Active accounts" value={activeAccounts} icon="users" hint={users.length + ' total accounts'} />
              <StatCard label="Faith Formation" value={faithCampuses + '/' + campuses.length} icon="cross" hint="Campuses with formation enabled" />
              <StatCard label="Announcements" value={announcements.length} icon="megaphone" hint="Visible to your account" />
            </>
          )}
        </div>
      </section>

      <nav aria-label="Common administration actions" className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-2 border-b border-hairline pb-5">
        <span className="mr-1 text-label font-semibold text-ink-2">Common actions</span>
        {quickActions.map((action) => (
          <Link
            href={action.href}
            key={action.href}
            className="inline-flex items-center gap-1.5 py-1 text-body font-semibold text-brand transition-colors hover:text-accent"
          >
            {action.title}
            <Icon name="arrowRight" className="h-3.5 w-3.5" />
          </Link>
        ))}
      </nav>

      {user?.role === 'SUPER_ADMIN' && (
        <section aria-label="All platform modules">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-semibold tracking-tight text-ink">All platform modules</h2>
              <p className="mt-0.5 text-[13px] text-ink-3">
                Direct access to the school operations available to your network administrator account
              </p>
            </div>
            <Link
              href={activeCampus ? `/admin/campuses/${activeCampus.id}` : '/admin/campuses'}
              className="text-[12px] font-semibold text-accent hover:underline"
            >
              Configure campus modules
            </Link>
          </div>
          <div className="overflow-hidden rounded-2xl border border-hairline bg-white divide-y divide-hairline">
            {visiblePlatformModules.map((module) => {
              const href = module.available
                ? module.href
                : activeCampus
                  ? `/admin/campuses/${activeCampus.id}`
                  : '/admin/campuses';
              return (
                <Link
                  href={href}
                  key={module.title}
                  className="flex min-w-0 flex-col gap-2 px-4 py-3.5 transition-colors hover:bg-surface/60 sm:flex-row sm:items-center sm:gap-5 sm:px-5"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-card-title font-semibold text-ink">{module.title}</span>
                    <span className="mt-0.5 block text-body text-ink-2">{module.description}</span>
                  </span>
                  <span className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                    <Badge tone={module.available ? 'green' : 'gray'}>
                      {module.available ? 'Available' : 'Enable in campus settings'}
                    </Badge>
                    <Icon name="chevronRight" className="h-4 w-4 text-ink-3" />
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {user?.role === 'SUPER_ADMIN' && (
        <section aria-label="Campus launch readiness">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-semibold tracking-tight text-ink">Campus launch readiness</h2>
              <p className="mt-0.5 text-[13px] text-ink-3">
                {activeCampus ? `Setup progress for ${activeCampus.name}` : 'Select a campus to review its setup'}
              </p>
            </div>
            <Link href={activeCampus ? `/admin/campuses/${activeCampus.id}` : '/admin/campuses'} className="text-[12px] font-semibold text-accent hover:underline">
              Campus configuration
            </Link>
          </div>
          <Card className="p-4 sm:p-5">
            {!activeCampus ? (
              <EmptyState icon="building" title="No active campus selected" body="Create or select a campus to review its launch checklist." action={<Link href="/admin/campuses"><Button variant="secondary">Manage campuses</Button></Link>} />
            ) : (
              <>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] text-ink-2">Complete the core setup before loading real school records.</p>
                  <Badge tone="gray">
                    {[
                      activeCampus.levelTypes.length > 0,
                      !!academicSetup?.academicYear && !!academicSetup?.activeTerm,
                      !!academicSetup && academicSetup.counts.sections > 0 && academicSetup.counts.subjects > 0,
                      users.some((u) => ['CAMPUS_ADMIN', 'REGISTRAR', 'PRINCIPAL', 'DEAN', 'FACULTY', 'ACCOUNTING', 'FFC', 'HR_OFFICER'].includes(u.role)),
                      !!academicSetup && academicSetup.counts.enrolled > 0,
                      hasFeature('elections') && electionCount !== null && electionCount > 0,
                    ].filter(Boolean).length} core steps ready
                  </Badge>
                </div>
                <div className="divide-y divide-hairline">
                  {[
                    {
                      title: 'Configure academic levels',
                      body: activeCampus.levelTypes.length ? activeCampus.levelTypes.join(' · ') : 'Choose JHS, SHS or College for this campus',
                      ready: activeCampus.levelTypes.length > 0,
                      href: `/admin/campuses/${activeCampus.id}`,
                    },
                    {
                      title: 'Create a school year and active term',
                      body: academicSetup ? (academicSetup.academicYear && academicSetup.activeTerm ? `SY ${academicSetup.academicYear.code} · ${academicSetup.activeTerm.code}` : 'School year or active term is not configured') : 'Academic setup could not be checked yet',
                      ready: academicSetup ? !!academicSetup.academicYear && !!academicSetup.activeTerm : null,
                      href: '/registrar/academic',
                    },
                    {
                      title: 'Build sections and subjects',
                      body: academicSetup ? `${academicSetup.counts.sections} sections · ${academicSetup.counts.subjects} subjects · ${academicSetup.counts.loads} teaching loads` : 'Academic setup could not be checked yet',
                      ready: academicSetup ? academicSetup.counts.sections > 0 && academicSetup.counts.subjects > 0 : null,
                      href: '/registrar/academic',
                    },
                    {
                      title: 'Add staff accounts',
                      body: users.some((u) => ['CAMPUS_ADMIN', 'REGISTRAR', 'PRINCIPAL', 'DEAN', 'FACULTY', 'ACCOUNTING', 'FFC', 'HR_OFFICER'].includes(u.role)) ? 'Staff accounts are available' : 'Create registrar, faculty or other staff accounts',
                      ready: users.some((u) => ['CAMPUS_ADMIN', 'REGISTRAR', 'PRINCIPAL', 'DEAN', 'FACULTY', 'ACCOUNTING', 'FFC', 'HR_OFFICER'].includes(u.role)),
                      href: '/admin/users',
                    },
                    {
                      title: 'Register and enroll learners',
                      body: academicSetup ? `${academicSetup.counts.students} learner records · ${academicSetup.counts.enrolled} enrolled` : 'Student and enrollment totals could not be checked yet',
                      ready: academicSetup ? academicSetup.counts.students > 0 && academicSetup.counts.enrolled > 0 : null,
                      href: '/registrar/students',
                    },
                    ...(hasFeature('elections') ? [{
                      title: 'Create the first campus election',
                      body: electionCount === null ? 'Election module could not be checked yet' : electionCount > 0 ? `${electionCount} election(s) configured` : 'Standard Elections is enabled; create an election and voter roll',
                      ready: electionCount === null ? null : electionCount > 0,
                      href: '/admin/elections',
                    }] : []),
                  ].map((step) => (
                    <Link key={step.title} href={step.href} className="flex min-w-0 items-start justify-between gap-3 py-3 transition-colors hover:bg-surface/60">
                      <span className="min-w-0">
                        <span className="block text-[13px] font-semibold text-ink">{step.title}</span>
                        <span className="mt-1 block text-[12px] leading-5 text-ink-3">{step.body}</span>
                      </span>
                      <Badge tone={step.ready === true ? 'green' : step.ready === false ? 'amber' : 'gray'}>
                        {step.ready === true ? 'Ready' : step.ready === false ? 'Needed' : 'Check'}
                      </Badge>
                    </Link>
                  ))}
                </div>
              </>
            )}
          </Card>
        </section>
      )}

      <section className="grid items-start gap-4 xl:grid-cols-[1.15fr_0.85fr]">
        <Card className="min-w-0 p-5 sm:p-6">
          <div className="mb-5 flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-semibold tracking-tight text-ink">Account access</h2>
              <p className="mt-1 text-[13px] text-ink-3">Active accounts and role distribution</p>
            </div>
            <Link href="/admin/users" className="shrink-0 text-[12px] font-semibold text-accent hover:underline">View users</Link>
          </div>
          {loading ? <div className="space-y-4"><Skeleton className="h-4 w-full" /><Skeleton className="h-24 w-full" /></div> : (
            <>
              <div className="rounded-xl border border-hairline p-4">
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <p className="text-[12px] text-ink-3">Account availability</p>
                    <p className="mt-1 text-kpi font-bold tracking-tight text-ink tabular-nums">
                      {activeAccounts.toLocaleString()}
                      <span className="ml-1.5 text-[13px] font-medium text-ink-3">of {users.length.toLocaleString()} active</span>
                    </p>
                  </div>
                  <span className="text-[13px] font-semibold text-ink tabular-nums">{Math.round(activePercent)}%</span>
                </div>
                <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-surface" aria-label={Math.round(activePercent) + ' percent of accounts active'}>
                  <div className="h-full rounded-full bg-ink" style={{ width: activePercent + '%' }} />
                  {inactiveAccounts > 0 && <div className="h-full bg-[#d7dce4]" style={{ width: (100 - activePercent) + '%' }} />}
                </div>
                <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-[12px]">
                  <span className="flex items-center gap-2 text-ink-2"><span className="h-2 w-2 rounded-full bg-ink" />{activeAccounts} active</span>
                  <span className="flex items-center gap-2 text-ink-3"><span className="h-2 w-2 rounded-full bg-[#d7dce4]" />{inactiveAccounts} inactive</span>
                </div>
              </div>

              <div className="mt-5">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-label font-semibold text-ink">People by role</h3>
                  <span className="text-meta text-ink-3">{roleCounts.length} role types</span>
                </div>
                {roleCounts.length === 0 ? (
                  <EmptyState icon="users" title="No accounts yet" body="Invite a staff member to start building the team." />
                ) : (
                  <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                    {roleCounts.map(({ role, count }) => (
                      <div key={role} className="min-w-0">
                        <div className="mb-1.5 flex items-center justify-between gap-3">
                          <span className="truncate text-label font-medium text-ink-2">{shortRole(role)}</span>
                          <span className="text-label font-semibold text-ink tabular-nums">{count}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-surface">
                          <div className="h-full rounded-full bg-ink" style={{ width: (count / maxRoleCount) * 100 + '%' }} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {inactiveAccounts > 0 && (
                <p className="mt-5 border-t border-hairline pt-4 text-[12px] text-ink-3">
                  {inactiveAccounts} inactive {inactiveAccounts === 1 ? 'account is' : 'accounts are'} excluded from active access.
                </p>
              )}
            </>
          )}
        </Card>

        <Card className="min-w-0 p-5 sm:p-6">
          <div className="mb-5">
            <h2 className="text-[17px] font-semibold tracking-tight text-ink">Campus coverage</h2>
            <p className="mt-1 text-[13px] text-ink-3">Faith Formation configuration across campuses</p>
          </div>
          {loading ? <Skeleton className="h-36 w-full" /> : (
            <>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <p className="text-[12px] text-ink-3">Enabled campuses</p>
                  <p className="mt-1 text-kpi font-bold tracking-tight text-ink tabular-nums">
                    {faithCampuses}<span className="ml-1.5 text-[14px] font-medium text-ink-3">/ {campuses.length}</span>
                  </p>
                </div>
                <span className="text-[13px] font-semibold text-ink tabular-nums">{Math.round(faithCoverage)}%</span>
              </div>
              <ProgressBar value={faithCoverage} className="mt-4 h-2" />
              <div className="mt-4 space-y-3">
                {campuses.map((campus) => (
                  <Link key={campus.id} href={'/admin/campuses/' + campus.id} className="group flex items-center justify-between gap-3 rounded-lg py-1.5 transition-colors hover:bg-surface">
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-semibold text-ink">{campus.name}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-ink-3">
                        {campus.levelTypes.length ? campus.levelTypes.map((level) => LEVEL_LABELS[level as LevelType] ?? level).join(' · ') : 'No level types configured'}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <Badge tone={campus.faithFormationEnabled ? 'green' : 'gray'}>{campus.faithFormationEnabled ? 'Enabled' : 'Off'}</Badge>
                      <Icon name="chevronRight" className="h-4 w-4 text-ink-3 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </Link>
                ))}
                {campuses.length === 0 && <EmptyState icon="building" title="No campuses yet" body="Create a campus to begin configuring the network." />}
              </div>
              <Link href="/admin/campuses" className="mt-4 inline-flex text-[12px] font-semibold text-accent hover:underline">Manage all campuses</Link>
            </>
          )}
        </Card>
      </section>

      <section className="overflow-hidden rounded-2xl border border-hairline bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-5 py-4 sm:px-6">
          <div>
            <h2 className="text-[17px] font-semibold tracking-tight text-ink">Recent system activity</h2>
            <p className="mt-0.5 text-[13px] text-ink-3">A traceable view of the latest network changes</p>
          </div>
          <Link href="/admin/audit" className="text-[12px] font-semibold text-accent hover:underline">Open audit log</Link>
        </div>
        {loading ? (
          <div className="space-y-3 p-5"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /></div>
        ) : audit.length === 0 ? (
          <div className="p-5"><EmptyState icon="shield" title="No activity yet" body="System changes will appear here as they happen." /></div>
        ) : (
          <TableWrap>
            <Table>
              <THead><TR><TH>When</TH><TH>Actor</TH><TH>Action</TH><TH>Entity</TH></TR></THead>
              <TBody>
                {audit.map((row) => (
                  <TR key={row.id}>
                    <TD className="whitespace-nowrap text-ink-2">{formatDateTime(row.createdAt)}</TD>
                    <TD>{row.actorName}</TD>
                    <TD><span className="font-medium text-ink">{row.action}</span></TD>
                    <TD><Badge tone={entityTone(row.entity)}>{row.entity}</Badge></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        )}
      </section>
    </div>
  );
}
