'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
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
  Select,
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

/** The copy-picker candidates come off the plain campus rows. */
type CampusListRow = {
  id: string;
  name: string;
  slug: string;
};

/** /admin/campuses/[id] — campus detail + feature-flag editor (M11 toggle) + the N5 flags copy. */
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
  // Wave 6 — the public /enroll marketing profile.
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  // N5 — copy feature flags from another campus (item #10).
  const [otherCampuses, setOtherCampuses] = useState<CampusListRow[]>([]);
  const [copyFrom, setCopyFrom] = useState('');
  const [copying, setCopying] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  /** Bumped after a copy/save lands so the editor re-seeds from the saved JSON. */
  const [flagsVersion, setFlagsVersion] = useState(0);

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
        setAddress(detail.address ?? '');
        setCity(detail.city ?? '');
        setPhone(detail.phone ?? '');
        setEmail(detail.email ?? '');
        if (isSuperAdmin) {
          // Copy-picker candidates — the plain campus list, self excluded.
          // A cross-org source is refused by the API (assertFlagsCopySource);
          // same-org-only here would need the org on each row, and the
          // refusals stay honest either way.
          const rows = await api<CampusListRow[]>('/tenancy/campuses');
          if (cancelled) return;
          setOtherCampuses(rows.filter((c) => c.id !== campusId));
        }
      } catch (e) {
        if (!cancelled) setLoadError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [campusId, isSuperAdmin]);

  function toggleLevel(level: LevelType) {
    setLevelTypes((prev) =>
      prev.includes(level) ? prev.filter((l) => l !== level) : [...prev, level],
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaveError(null);
    try {
      const updated = await api<CampusDetail>(`/tenancy/campuses/${campusId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          levelTypes,
          faithFormationEnabled,
          featureFlags,
          address,
          city,
          phone,
          email,
        }),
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

  async function onCopyFlags() {
    if (!copyFrom) return;
    setCopying(true);
    setCopyError(null);
    try {
      const res = await api<{ featureFlags: Record<string, unknown> | null }>(
        `/tenancy/campuses/${campusId}/flags/copy`,
        { method: 'POST', body: JSON.stringify({ fromCampusId: copyFrom }) },
      );
      const flags = res.featureFlags ?? {};
      setCampus((prev) => (prev ? { ...prev, featureFlags: res.featureFlags } : prev));
      setFeatureFlags(flags);
      setFlagsVersion((v) => v + 1); // remount the editor so it re-seeds from the copied JSON
      setSavedAt(Date.now());
    } catch (err) {
      setCopyError((err as Error).message);
    } finally {
      setCopying(false);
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
      {copyError && (
        <div className="mb-6">
          <ErrorNote>{copyError}</ErrorNote>
        </div>
      )}
      {savedAt && !saving && !saveError && !copying && !copyError && (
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
            title="Public enrollment profile"
            sub="Published on the /enroll pages — how families find and reach this campus."
          />
          <div className="space-y-4 px-5 pb-5">
            <Field label="Address" hint="Street address shown on the campus page and landing card.">
              <Input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                disabled={!isSuperAdmin}
                placeholder="e.g. 123 Rizal Street"
              />
            </Field>
            <Field label="City / municipality">
              <Input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                disabled={!isSuperAdmin}
                placeholder="e.g. Quezon City"
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Office phone" hint="Tap-to-call on the public page.">
                <Input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  disabled={!isSuperAdmin}
                  placeholder="e.g. (02) 8123 4567"
                />
              </Field>
              <Field label="Office email">
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={!isSuperAdmin}
                  placeholder="e.g. registrar@campus.example"
                />
              </Field>
            </div>
            <p className="text-[12px] text-ink-3">
              Leave a line empty to omit it. These are published facts about the
              school office — never a private person&apos;s contact details.
            </p>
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
          title="Feature flags"
          sub="Runtime configuration resolved per campus (config-over-fork)."
        />
        <div className="px-5 pb-5">
          {isSuperAdmin && otherCampuses.length > 0 && (
            <div className="mb-4 flex flex-wrap items-end gap-2 rounded-xl border border-hairline px-4 py-3">
              <div className="min-w-0 flex-1">
                <Field
                  label="Copy feature flags from…"
                  hint="Replaces this campus's flags with the chosen campus's set immediately — edit and save if you want to tweak it after."
                >
                  <Select
                    value={copyFrom}
                    onChange={(e) => setCopyFrom(e.target.value)}
                    aria-label="Copy feature flags from campus"
                  >
                    <option value="">Choose a campus…</option>
                    {otherCampuses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Button
                type="button"
                variant="secondary"
                disabled={!copyFrom}
                loading={copying}
                onClick={onCopyFlags}
              >
                <Icon name="clipboard" className="h-4 w-4" />
                Copy flags
              </Button>
            </div>
          )}
          <FeatureFlagsEditor
            key={`${campus.id}:${flagsVersion}`}
            flags={campus.featureFlags}
            onChange={setFeatureFlags}
            disabled={!isSuperAdmin}
          />
        </div>
      </Card>
    </form>
  );
}
