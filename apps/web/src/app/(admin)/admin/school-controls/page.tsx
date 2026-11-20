'use client';

import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Skeleton, Toggle } from '@/components/ui';
import { api } from '@/lib/api';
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
      <p className="mt-5 text-[12px] text-ink-3">
        More school decisions can be added here over time. Each rule will have its own description, permission checks, and audit record.
      </p>
    </>
  );
}
