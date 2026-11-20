'use client';

import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Skeleton, Toggle } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import type { CampusRow } from '@/components/admin/shared';

function requiresTimeInFirst(campus: CampusRow): boolean {
  const attendance = campus.featureFlags?.attendance;
  return typeof attendance === 'object' && attendance !== null && !Array.isArray(attendance)
    ? (attendance as Record<string, unknown>).outWithoutIn === 'BLOCK'
    : false;
}

/**
 * Network-wide School Controls hub. The campus list API is already tenant-scoped:
 * Superadmins see their managed campuses; campus admins see only their own campus.
 */
interface AcademicDecisionSnapshot {
  campus: { id: string; name: string } | null;
  academicYear: { id: string; code: string; startsAt: string; endsAt: string } | null;
  activeTerm: { id: string; code: string; type: string; startsAt: string; endsAt: string } | null;
  terms: Array<{ id: string; code: string; type: string; startsAt: string; endsAt: string; active: boolean; containsToday: boolean }>;
  counts: { students: number; sections: number; subjects: number; loads: number; capacity: number; enrolled: number };
  levels: Array<{ levelType: string; gradeLevel: string; sections: number; capacity: number; enrolled: number }>;
}

interface SchoolControlAuditRow {
  id: string;
  campusId: string | null;
  actorName: string;
  action: string;
  meta: Record<string, unknown> | null;
  createdAt: string;
}

interface GradingQueueResponse {
  items: Array<unknown>;
  total: number;
  page: number;
  pageSize: number;
}

interface GradingDecisionSnapshot {
  awaitingReview: number;
  reviewed: number;
  pendingUnlock: number;
}

interface FinanceDecisionSnapshot {
  day: {
    date: string;
    collected: number;
    refunded: number;
    netCollected: number;
    count: number;
    refundCount: number;
  };
  month: {
    label: string;
    collected: number;
    refunded: number;
    netCollected: number;
  };
  receivables: number;
  pendingConfirmations: number;
}

const peso = (amount: number) => new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP',
  maximumFractionDigits: 2,
}).format(amount);

export default function SchoolControlsPage() {
  const { user } = useSession();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const canManage = isSuperAdmin || user?.role === 'CAMPUS_ADMIN';
  const [campuses, setCampuses] = useState<CampusRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [auditRows, setAuditRows] = useState<SchoolControlAuditRow[]>([]);
  const [auditLoading, setAuditLoading] = useState(true);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditReload, setAuditReload] = useState(0);
  const [snapshot, setSnapshot] = useState<AcademicDecisionSnapshot | null>(null);
  const [snapshotLoading, setSnapshotLoading] = useState(true);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [grading, setGrading] = useState<GradingDecisionSnapshot | null>(null);
  const [gradingLoading, setGradingLoading] = useState(true);
  const [gradingError, setGradingError] = useState<string | null>(null);
  const [gradingReload, setGradingReload] = useState(0);
  const [finance, setFinance] = useState<FinanceDecisionSnapshot | null>(null);
  const [financeLoading, setFinanceLoading] = useState(true);
  const [financeError, setFinanceError] = useState<string | null>(null);
  const [financeReload, setFinanceReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const rows = await api<CampusRow[]>('/tenancy/campuses');
        if (cancelled) return;
        setCampuses(rows);
        setDrafts(Object.fromEntries(rows.map((campus) => [campus.id, requiresTimeInFirst(campus)])));
      } catch (error) {
        if (!cancelled) setLoadError((error as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setSnapshotLoading(true);
      setSnapshotError(null);
      try {
        const data = await api<AcademicDecisionSnapshot>('/academic/overview');
        if (!cancelled) setSnapshot(data);
      } catch (error) {
        if (!cancelled) setSnapshotError((error as Error).message);
      } finally {
        if (!cancelled) setSnapshotLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setFinanceLoading(true);
      setFinanceError(null);
      try {
        const data = await api<FinanceDecisionSnapshot>('/finance/overview');
        if (!cancelled) setFinance(data);
      } catch (error) {
        if (!cancelled) setFinanceError((error as Error).message);
      } finally {
        if (!cancelled) setFinanceLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [financeReload]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setGradingLoading(true);
      setGradingError(null);
      try {
        const [awaitingReview, reviewed, pendingUnlock] = await Promise.all([
          api<GradingQueueResponse>('/grading/reviews?status=FINALIZED&page=1&pageSize=1'),
          api<GradingQueueResponse>('/grading/reviews?status=REVIEWED&page=1&pageSize=1'),
          api<GradingQueueResponse>('/grading/unlock-requests?status=PENDING&page=1&pageSize=1'),
        ]);
        if (!cancelled) {
          setGrading({
            awaitingReview: awaitingReview.total,
            reviewed: reviewed.total,
            pendingUnlock: pendingUnlock.total,
          });
        }
      } catch (error) {
        if (!cancelled) setGradingError((error as Error).message);
      } finally {
        if (!cancelled) setGradingLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [gradingReload]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setAuditLoading(true);
      setAuditError(null);
      try {
        const rows = await api<SchoolControlAuditRow[]>(
          '/audit?action=campus.school_controls.updated&limit=100',
        );
        if (!cancelled) setAuditRows(rows);
      } catch (error) {
        if (!cancelled) setAuditError((error as Error).message);
      } finally {
        if (!cancelled) setAuditLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [auditReload]);

  const changedCount = useMemo(
    () => campuses.filter((campus) => drafts[campus.id] !== requiresTimeInFirst(campus)).length,
    [campuses, drafts],
  );

  function setRule(campusId: string, value: boolean) {
    setDrafts((current) => ({ ...current, [campusId]: value }));
    setSavedIds((current) => current.filter((id) => id !== campusId));
  }

  async function saveRule(campus: CampusRow) {
    if (!canManage || savingId) return;
    const value = drafts[campus.id] ?? false;
    setSavingId(campus.id);
    setSaveError(null);
    setSavedIds((current) => current.filter((id) => id !== campus.id));
    try {
      const updated = await api<{ featureFlags: Record<string, unknown> }>(
        `/tenancy/campuses/${campus.id}/school-controls`,
        {
          method: 'PATCH',
          body: JSON.stringify({ outWithoutIn: value ? 'BLOCK' : 'ALLOW_FLAG' }),
        },
      );
      setCampuses((current) => current.map((row) => row.id === campus.id
        ? { ...row, featureFlags: updated.featureFlags }
        : row));
      setDrafts((current) => ({
        ...current,
        [campus.id]: requiresTimeInFirst({ ...campus, featureFlags: updated.featureFlags }),
      }));
      setSavedIds((current) => [...current, campus.id]);
    } catch (error) {
      setSaveError(`${campus.name}: ${(error as Error).message}`);
    } finally {
      setSavingId(null);
    }
  }

  return (
    <>
      <PageHeader
        title="School Controls"
        sub={isSuperAdmin
          ? 'Set operating rules for each campus in your network.'
          : 'Manage operating rules for your campus.'}
      />

      <Card className="mb-5">
        <CardHeader title="Enrollment and academic calendar" sub="Live, read-only view of the selected campus academic year, term dates, and section capacity." />
        <div className="px-5 pb-5">
          {snapshotLoading ? (
            <div className="grid gap-3 sm:grid-cols-3"><Skeleton className="h-20 rounded-xl" /><Skeleton className="h-20 rounded-xl" /><Skeleton className="h-20 rounded-xl" /></div>
          ) : snapshotError ? (
            <ErrorNote>{snapshotError}</ErrorNote>
          ) : !snapshot?.academicYear ? (
            <EmptyState icon="calendar" title="No academic year configured" body="Create an academic year in the Registrar workspace to see enrollment and term deadlines here." />
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-[11px] text-ink-3">Academic year</p>
                  <p className="mt-1 text-[15px] font-semibold text-ink">{snapshot.academicYear.code}</p>
                  <p className="mt-1 text-[11px] text-ink-3">{formatDateTime(snapshot.academicYear.startsAt)} – {formatDateTime(snapshot.academicYear.endsAt)}</p>
                </div>
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-[11px] text-ink-3">Active term</p>
                  <p className="mt-1 text-[15px] font-semibold text-ink">{snapshot.activeTerm?.code ?? 'No active term'}</p>
                  <p className="mt-1 text-[11px] text-ink-3">{snapshot.activeTerm ? formatDateTime(snapshot.activeTerm.startsAt) + ' – ' + formatDateTime(snapshot.activeTerm.endsAt) : 'Check term dates in Registrar setup.'}</p>
                </div>
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-[11px] text-ink-3">Enrolled learners</p>
                  <p className="mt-1 text-[15px] font-semibold tabular-nums text-ink">{snapshot.counts.enrolled.toLocaleString()} <span className="text-[12px] font-normal text-ink-3">/ {snapshot.counts.capacity.toLocaleString()} seats</span></p>
                  <p className="mt-1 text-[11px] text-ink-3">{snapshot.counts.sections} sections · {snapshot.counts.students} learner records</p>
                </div>
              </div>
              {snapshot.terms.length > 0 && (
                <div className="mt-4">
                  <p className="mb-2 text-[12px] font-semibold text-ink">Term schedule</p>
                  <div className="divide-y divide-hairline rounded-xl border border-hairline px-3">
                    {snapshot.terms.map((term) => (
                      <div key={term.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                        <div>
                          <p className="text-[13px] font-medium text-ink">{term.code} <span className="text-[11px] font-normal text-ink-3">· {term.type}</span></p>
                          <p className="mt-0.5 text-[11px] text-ink-3">{formatDateTime(term.startsAt)} – {formatDateTime(term.endsAt)}</p>
                        </div>
                        {term.active ? <Badge tone="green">Active term</Badge> : term.containsToday ? <Badge tone="amber">Current dates</Badge> : <Badge tone="gray">Scheduled</Badge>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {snapshot.levels.length > 0 && (
                <div className="mt-4 overflow-x-auto">
                  <p className="mb-2 text-[12px] font-semibold text-ink">Enrollment by level</p>
                  <table className="w-full min-w-[420px] text-left text-[12px]">
                    <thead><tr className="text-ink-3"><th className="py-2 font-medium">Level</th><th className="py-2 text-right font-medium">Sections</th><th className="py-2 text-right font-medium">Enrolled</th><th className="py-2 text-right font-medium">Capacity</th></tr></thead>
                    <tbody>{snapshot.levels.map((level) => <tr key={level.levelType + level.gradeLevel} className="border-t border-hairline"><td className="py-2 text-ink">{level.levelType} · {level.gradeLevel}</td><td className="py-2 text-right tabular-nums text-ink-2">{level.sections}</td><td className="py-2 text-right tabular-nums text-ink-2">{level.enrolled}</td><td className="py-2 text-right tabular-nums text-ink-2">{level.capacity}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </Card>

      <Card className="mb-5">
        <CardHeader title="Finance oversight" sub="Read-only campus cash collection, refunds, outstanding receivables, and payment confirmation queue." />
        <div className="px-5 pb-5">
          {financeLoading ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <Skeleton className="h-20 rounded-xl" />
              <Skeleton className="h-20 rounded-xl" />
              <Skeleton className="h-20 rounded-xl" />
            </div>
          ) : financeError ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <ErrorNote>{financeError}</ErrorNote>
              <Button size="sm" variant="secondary" onClick={() => setFinanceReload((n) => n + 1)}>
                <Icon name="refresh" className="h-4 w-4" /> Retry
              </Button>
            </div>
          ) : finance ? (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-[11px] text-ink-3">Collected this month</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums text-ink">{peso(finance.month.collected)}</p>
                  <p className="mt-1 text-[11px] text-ink-3">{finance.month.label} · gross receipts</p>
                </div>
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-[11px] text-ink-3">Net collected this month</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums text-ink">{peso(finance.month.netCollected)}</p>
                  <p className="mt-1 text-[11px] text-ink-3">{peso(finance.month.refunded)} refunded</p>
                </div>
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-[11px] text-ink-3">Outstanding receivables</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums text-ink">{peso(finance.receivables)}</p>
                  <p className="mt-1 text-[11px] text-ink-3">Remaining assessed fees</p>
                </div>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-hairline p-3">
                  <p className="text-[12px] font-semibold text-ink">Today's cash activity</p>
                  <p className="mt-1 text-[13px] text-ink-2">{peso(finance.day.collected)} collected · {peso(finance.day.refunded)} refunded</p>
                  <p className="mt-1 text-[11px] text-ink-3">{finance.day.count} receipts · {finance.day.refundCount} refunds · net {peso(finance.day.netCollected)}</p>
                </div>
                <div className="rounded-xl border border-hairline p-3">
                  <p className="text-[12px] font-semibold text-ink">Pending confirmations</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{finance.pendingConfirmations.toLocaleString()}</p>
                  <p className="mt-1 text-[11px] text-ink-3">Payments awaiting confirmation</p>
                </div>
              </div>
              <p className="mt-3 text-[11px] text-ink-3">
                Figures use the existing finance ledger and Manila calendar reporting. This panel cannot record payments, issue refunds, or change fee assessments.
              </p>
            </>
          ) : null}
        </div>
      </Card>

      <Card className="mb-5">
        <CardHeader title="Grading decisions" sub="Live oversight of class-record reviews and requests to reopen locked grades across recorded terms." />
        <div className="px-5 pb-5">
          {gradingLoading ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <Skeleton className="h-20 rounded-xl" />
              <Skeleton className="h-20 rounded-xl" />
              <Skeleton className="h-20 rounded-xl" />
            </div>
          ) : gradingError ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <ErrorNote>{gradingError}</ErrorNote>
              <Button size="sm" variant="secondary" onClick={() => setGradingReload((n) => n + 1)}>
                <Icon name="refresh" className="h-4 w-4" /> Retry
              </Button>
            </div>
          ) : grading ? (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-[11px] text-ink-3">Awaiting review</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{grading.awaitingReview.toLocaleString()}</p>
                  <p className="mt-1 text-[11px] text-ink-3">Finalized class records</p>
                </div>
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-[11px] text-ink-3">Reviewed</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{grading.reviewed.toLocaleString()}</p>
                  <p className="mt-1 text-[11px] text-ink-3">Records with leadership sign-off</p>
                </div>
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-[11px] text-ink-3">Unlock requests pending</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{grading.pendingUnlock.toLocaleString()}</p>
                  <p className="mt-1 text-[11px] text-ink-3">Teacher requests awaiting a decision</p>
                </div>
              </div>
              <p className="mt-3 text-[11px] text-ink-3">
                These totals come from the existing grading approval queues. This panel does not change grades, approve reviews, or unlock records.
              </p>
            </>
          ) : null}
        </div>
      </Card>

      <Card className="mb-5">
        <CardHeader title="Attendance rules" sub="These decisions affect how staff attendance scans are handled." />
        <div className="px-5 pb-5">
          <div className="rounded-xl border border-hairline p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface text-ink-2">
                <Icon name="scan" className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-ink">Staff time-out requires time-in</p>
                <p className="mt-1 text-[12px] leading-5 text-ink-3">
                  Choose whether staff can scan OUT when there is no earlier IN record for that day.
                  The rule is saved separately for each campus.
                </p>
              </div>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg bg-surface p-3">
                <p className="text-[12px] font-semibold text-ink">Allow and flag</p>
                <p className="mt-1 text-[12px] text-ink-3">Accept the OUT scan and show an “OUT only · review” warning.</p>
              </div>
              <div className="rounded-lg bg-surface p-3">
                <p className="text-[12px] font-semibold text-ink">Require time-in first</p>
                <p className="mt-1 text-[12px] text-ink-3">Refuse the OUT scan and record the reason in the scan log.</p>
              </div>
            </div>
          </div>
        </div>
      </Card>

      {loadError && <div className="mb-5"><ErrorNote>{loadError}</ErrorNote></div>}
      {saveError && <div className="mb-5"><ErrorNote>{saveError}</ErrorNote></div>}
      {!loading && !loadError && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] text-ink-2">
            {campuses.length} {campuses.length === 1 ? 'campus' : 'campuses'} · {changedCount} unsaved {changedCount === 1 ? 'change' : 'changes'}
          </p>
          {savedIds.length > 0 && (
            <p className="inline-flex items-center gap-1.5 text-[12px] text-success" role="status">
              <Icon name="checkCircle" className="h-4 w-4" /> Saved successfully
            </p>
          )}
        </div>
      )}

      {loading ? (
        <div className="space-y-3"><Skeleton className="h-36 rounded-2xl" /><Skeleton className="h-36 rounded-2xl" /></div>
      ) : campuses.length === 0 ? (
        <Card><EmptyState icon="building" title="No campus available" body="There is no campus available under your account." /></Card>
      ) : (
        <div className="space-y-3">
          {campuses.map((campus) => {
            const current = requiresTimeInFirst(campus);
            const value = drafts[campus.id] ?? current;
            const dirty = value !== current;
            const busy = savingId === campus.id;
            return (
              <Card key={campus.id}>
                <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[15px] font-semibold text-ink">{campus.name}</h2>
                      <Badge tone={value ? 'amber' : 'green'}>{value ? 'Time-in required' : 'Allow and flag'}</Badge>
                    </div>
                    <p className="mt-1 text-[12px] text-ink-3">{campus.slug}</p>
                    <p className="mt-2 text-[13px] text-ink-2">
                      {value
                        ? 'Staff OUT scans without a recorded IN will be refused.'
                        : 'Staff OUT scans without a recorded IN will be accepted and flagged for review.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 sm:justify-end">
                    <Toggle
                      checked={value}
                      onChange={(next) => setRule(campus.id, next)}
                      disabled={!canManage || busy}
                      label="Require time-in first"
                    />
                    {canManage && (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => saveRule(campus)}
                        loading={busy}
                        disabled={!dirty || Boolean(savingId)}
                      >
                        Save rule
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      <Card className="mt-6">
        <CardHeader title="Decision history" sub="A record of who changed a school control and when. The newest 100 matching entries are shown." />
        <div className="px-5 pb-5">
          {auditError && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <ErrorNote>{auditError}</ErrorNote>
              <Button size="sm" variant="secondary" onClick={() => setAuditReload((n) => n + 1)}>
                <Icon name="refresh" className="h-4 w-4" /> Retry
              </Button>
            </div>
          )}
          {auditLoading ? (
            <Skeleton className="h-24 rounded-xl" />
          ) : auditError ? null : auditRows.length === 0 ? (
            <EmptyState icon="clock" title="No decisions recorded yet" body="Saved school-control changes will appear here." />
          ) : (
            <div className="divide-y divide-hairline">
              {auditRows.map((row) => {
                const attendance = row.meta?.attendance;
                const rule = attendance && typeof attendance === 'object'
                  ? (attendance as Record<string, unknown>).outWithoutIn
                  : null;
                const campus = campuses.find((item) => item.id === row.campusId);
                return (
                  <div key={row.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-ink">{campus?.name ?? 'Campus'} · Staff time-out rule</p>
                      <p className="text-[12px] text-ink-3">Changed by {row.actorName}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-2">
                      <Badge tone={rule === 'BLOCK' ? 'amber' : 'green'}>
                        {rule === 'BLOCK' ? 'Time-in required' : rule === 'ALLOW_FLAG' ? 'Allow and flag' : 'Rule updated'}
                      </Badge>
                      <span>{formatDateTime(row.createdAt)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Card>
      <p className="mt-5 text-[12px] text-ink-3">
        Attendance rules are editable here. Enrollment, academic calendar, grading approval queues, and finance figures are read-only oversight. Finance figures use existing finance-role permissions. Discipline controls will be added only when their settings are connected to real application behavior and permission checks.
      </p>
    </>
  );
}
