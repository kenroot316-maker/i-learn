'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { campusAdmissionsIntakeControl, isFlagRecord } from '@aass/shared';
import { FormEvent, useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorNote,
  Field,
  Input,
  Skeleton,
  StatCard,
  Toggle,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { FeatureFlagsEditor } from '@/components/admin/feature-flags';
import {
  LEVEL_LABELS,
  LEVEL_TYPES,
  type CampusDetail,
  type LevelType,
} from '@/components/admin/shared';

/** /admin/campuses/[id] — campus detail + feature-flag editor (M11 toggle). */
export default function CampusDetailPage() {
  const params = useParams<{ id: string }>();
  const campusId = params.id;
  const { user } = useSession();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';

  const [campus, setCampus] = useState<CampusDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [levelTypes, setLevelTypes] = useState<LevelType[]>([]);
  const [faithFormationEnabled, setFaithFormationEnabled] = useState(false);
  const [featureFlags, setFeatureFlags] = useState<Record<string, unknown>>({});
  const intakeControl = campusAdmissionsIntakeControl(featureFlags);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    (async () => {
      try {
        const detail = await api<CampusDetail>(`/tenancy/campuses/${campusId}`);
        if (cancelled) return;
        setCampus(detail);
        setName(detail.name);
        setLevelTypes((detail.levelTypes ?? []) as LevelType[]);
        setFaithFormationEnabled(detail.faithFormationEnabled);
        setFeatureFlags(detail.featureFlags ?? {});
      } catch (e) {
        if (!cancelled) setLoadError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [campusId]);

  function toggleLevel(level: LevelType) {
    setLevelTypes((prev) =>
      prev.includes(level) ? prev.filter((l) => l !== level) : [...prev, level],
    );
  }

  function updateAdmissionsControl(patch: {
    intakePaused?: boolean;
    intakePauseMessage?: string;
  }) {
    setFeatureFlags((previous) => {
      const operations = isFlagRecord(previous.operations) ? previous.operations : {};
      const admissions = isFlagRecord(operations.admissions) ? operations.admissions : {};
      return {
        ...previous,
        operations: { ...operations, admissions: { ...admissions, ...patch } },
      };
    });
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaveError(null);
    try {
      const updated = await api<CampusDetail>(`/tenancy/campuses/${campusId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name, levelTypes, faithFormationEnabled, featureFlags }),
      });
      setCampus((prev) => (prev ? { ...prev, ...updated } : updated));
      setName(updated.name);
      setSavedAt(Date.now());
    } catch (err) {
      setSaveError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <>
        <PageHeader title="Campus" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[104px] rounded-2xl" />
          ))}
        </div>
        <Skeleton className="mt-8 h-72 rounded-2xl" />
      </>
    );
  }

  if (loadError || !campus) {
    return (
      <>
        <PageHeader title="Campus" />
        <ErrorNote>{loadError ?? 'Campus not found.'}</ErrorNote>
        <div className="mt-5">
          <Link href="/admin/campuses">
            <Button variant="secondary">
              <Icon name="arrowLeft" className="h-4 w-4" />
              Back to campuses
            </Button>
          </Link>
        </div>
      </>
    );
  }

  return (
    <form onSubmit={onSubmit}>
      <PageHeader
        title={campus.name}
        sub={
          <span className="inline-flex items-center gap-2">
            <span>{campus.slug}</span>
            <Badge tone={campus.faithFormationEnabled ? 'green' : 'gray'}>
              {campus.faithFormationEnabled ? 'Faith Formation on' : 'Faith Formation off'}
            </Badge>
          </span>
        }
        actions={
          <>
            <Link href="/admin/campuses">
              <Button type="button" variant="ghost">
                <Icon name="arrowLeft" className="h-4 w-4" />
                Campuses
              </Button>
            </Link>
            {isSuperAdmin && (
              <Button type="submit" loading={saving}>
                Save changes
              </Button>
            )}
          </>
        }
      />

      {!isSuperAdmin && (
        <div className="mb-6">
          <ErrorNote>
            Read-only — only a network administrator can change campus settings.
          </ErrorNote>
        </div>
      )}
      {saveError && (
        <div className="mb-6">
          <ErrorNote>{saveError}</ErrorNote>
        </div>
      )}
      {savedAt && !saving && !saveError && (
        <p className="mb-6 flex items-center gap-1.5 text-[13px] text-ink-2">
          <Icon name="checkCircle" className="h-4 w-4 text-success" />
          Changes saved.
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Students" value={campus.counts.students} icon="users" />
        <StatCard label="Academic years" value={campus.counts.academicYears} icon="calendar" />
        <StatCard label="Sections" value={campus.counts.sections} icon="bookOpen" />
        <StatCard label="Accounts" value={campus.counts.users} icon="idCard" />
      </div>

      <div className="mt-8 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Campus details" sub={`Created ${formatDate(campus.createdAt)}`} />
          <div className="space-y-4 px-5 pb-5">
            <Field label="Campus name" required>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!isSuperAdmin}
                required
              />
            </Field>
            <Field label="Level types" hint="Any mix — drives the level-type engine.">
              <div className="space-y-2">
                {LEVEL_TYPES.map((level) => (
                  <label
                    key={level}
                    className="flex items-center gap-2.5 text-[14px] text-ink"
                  >
                    <input
                      type="checkbox"
                      checked={levelTypes.includes(level)}
                      onChange={() => toggleLevel(level)}
                      disabled={!isSuperAdmin}
                      className="h-4 w-4 rounded border-hairline text-accent focus:ring-accent disabled:opacity-40"
                    />
                    {LEVEL_LABELS[level]}
                  </label>
                ))}
              </div>
            </Field>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Faith Formation"
            sub="Enables the Faith portal, sacramental records, and formation events."
          />
          <div className="px-5 pb-5">
            <div className="flex items-center justify-between rounded-xl border border-hairline px-4 py-3">
              <div className="pr-4">
                <p className="text-[14px] font-medium text-ink">Faith Formation module</p>
                <p className="mt-0.5 text-[12px] text-ink-3">
                  Catholic campuses run this on; non-Catholic campuses run it off. The Faith
                  portal and its API calls are gated by this flag.
                </p>
              </div>
              <Toggle
                checked={faithFormationEnabled}
                onChange={setFaithFormationEnabled}
                disabled={!isSuperAdmin}
                label="Faith Formation"
              />
            </div>
          </div>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader
          title="Operational controls"
          sub="Pause a campus process without disabling registrar tools or existing records."
        />
        <div className="space-y-4 px-5 pb-5">
          <div className="flex items-center justify-between gap-4 rounded-xl border border-hairline px-4 py-3">
            <div className="min-w-0 pr-3">
              <p className="text-[14px] font-medium text-ink">Pause new public admissions</p>
              <p className="mt-0.5 text-[12px] leading-5 text-ink-3">
                Stops new draft creation and final submission for this campus. Existing applications,
                status checks and the registrar review desk remain available.
              </p>
            </div>
            <Toggle
              checked={intakeControl.paused}
              onChange={(paused) => updateAdmissionsControl({ intakePaused: paused })}
              disabled={!isSuperAdmin}
              label="Pause new public admissions"
            />
          </div>
          {intakeControl.paused && (
            <Field label="Message shown to applicants" hint="Optional, up to 240 characters.">
              <Input
                value={intakeControl.message ?? ''}
                onChange={(event) => updateAdmissionsControl({ intakePauseMessage: event.target.value.slice(0, 240) })}
                disabled={!isSuperAdmin}
                maxLength={240}
                placeholder="New applications are temporarily paused. Please check back later."
              />
            </Field>
          )}
        </div>
      </Card>

      <Card className="mt-4">
        <CardHeader
          title="Feature flags"
          sub="Runtime configuration resolved per campus (config-over-fork)."
        />
        <div className="px-5 pb-5">
          <FeatureFlagsEditor
            key={campus.id}
            flags={featureFlags}
            onChange={setFeatureFlags}
            disabled={!isSuperAdmin}
          />
        </div>
      </Card>
    </form>
  );
}
