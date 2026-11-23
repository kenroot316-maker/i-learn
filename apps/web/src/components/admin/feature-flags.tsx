'use client';

import { useEffect, useState } from 'react';
import {
  FEATURE_DESCRIPTIONS,
  FEATURE_KEYS,
  FEATURE_LABELS,
  campusHasFeature,
  type FeatureKey,
} from '@aass/shared';
import { Icon } from '@/components/icons';
import { Badge, Select, Toggle, cn } from '@/components/ui';

/**
 * Feature-flag editor for a campus's `Campus.featureFlags` JSON.
 *
 * SHAPE CONTRACT (the reason this component exists): the resolver —
 * `campusHasFeature()`/`hasFeature()` in @aass/shared, mirrored server-side —
 * reads a NESTED object (`{ elections: { enabled: true, tier: 'ADVANCED' } }`),
 * fails closed, and demands a flag's parent before a dotted key (`tasks.analytics`
 * is off unless `tasks` is on). The key/value text editor this replaces wrote the
 * flat shape an admin typed (`elections.enabled = true`), which the resolver
 * silently ignored — flipping a flag did nothing at all. Editing here is typed
 * over the canonical `FEATURE_KEYS` so what you toggle is what the gate reads.
 */

/** `isFlagRecord`-equivalent narrowing happens inside campusHasFeature; here we
    only need per-key truth, so we resolve each key off the raw object directly. */
function resolveAll(flags: Record<string, unknown>): Record<FeatureKey, boolean> {
  const out = {} as Record<FeatureKey, boolean>;
  for (const key of FEATURE_KEYS) out[key] = campusHasFeature({ featureFlags: flags }, key);
  return out;
}

/** Parent of a dotted key, if any — the fail-closed dependency edge. */
const PARENT_OF: Partial<Record<FeatureKey, FeatureKey>> = {
  'elections.advanced': 'elections',
  'tasks.onlineQuizzes': 'tasks',
  'tasks.analytics': 'tasks',
};

const electionTierOf = (flags: Record<string, unknown>): 'STANDARD' | 'ADVANCED' => {
  const elections = flags.elections;
  if (
    typeof elections === 'object' &&
    elections !== null &&
    !Array.isArray(elections) &&
    (elections as Record<string, unknown>).tier === 'ADVANCED'
  ) {
    return 'ADVANCED';
  }
  return 'STANDARD';
};

export function FeatureFlagsEditor({
  flags,
  onChange,
  disabled,
  resetKey = 0,
}: {
  /** The SAVED `Campus.featureFlags` — may be null/undefined (never configured). */
  flags: Record<string, unknown> | null | undefined;
  onChange: (next: Record<string, unknown>) => void;
  disabled?: boolean;
  /** Increment to restore the editor to the last saved campus configuration. */
  resetKey?: number;
}) {
  // State is seeded ONCE from props. The parent remounts this editor per campus
  // (`key={campus.id}`), and re-deriving on every props identity change would
  // wipe the admin's unsaved toggles mid-edit — `?? {}` at the call site
  // allocates a fresh object each render when the saved value is null.
  const [resolved, setResolved] = useState(() => resolveAll(flags ?? {}));
  const [tier, setTier] = useState<'STANDARD' | 'ADVANCED'>(() => electionTierOf(flags ?? {}));

  useEffect(() => {
    setResolved(resolveAll(flags ?? {}));
    setTier(electionTierOf(flags ?? {}));
  }, [resetKey, flags]);

  function emit(nextResolved: Record<FeatureKey, boolean>, nextTier: 'STANDARD' | 'ADVANCED') {
    // Preserve unrelated campus rules stored beside licensed feature flags.
    const next: Record<string, unknown> = { ...(flags ?? {}) };
    if (nextResolved.elections || nextResolved['elections.advanced']) {
      next.elections = {
        enabled: nextResolved.elections,
        tier: nextResolved['elections.advanced'] ? 'ADVANCED' : nextTier,
      };
    } else {
      delete next.elections;
    }
    if (nextResolved.tasks || nextResolved['tasks.onlineQuizzes'] || nextResolved['tasks.analytics']) {
      next.tasks = {
        enabled: nextResolved.tasks,
        onlineQuizzes: nextResolved['tasks.onlineQuizzes'],
        analytics: nextResolved['tasks.analytics'],
      };
    } else {
      delete next.tasks;
    }
    const currentAttendance = next.attendance && typeof next.attendance === 'object' && !Array.isArray(next.attendance)
      ? next.attendance as Record<string, unknown> : {};
    const nextAttendance = { ...currentAttendance };
    if (nextResolved['attendance.idScan']) nextAttendance.idScan = true;
    else delete nextAttendance.idScan;
    if (Object.keys(nextAttendance).length) next.attendance = nextAttendance;
    else delete next.attendance;
    onChange(next);
  }

  function flip(key: FeatureKey, on: boolean) {
    const parent = PARENT_OF[key];
    // Turning a parent off takes its children with it — the resolver would
    // refuse them anyway, and showing them "on" would be a lie.
    let nextResolved: Record<FeatureKey, boolean> = { ...resolved, [key]: on };
    if (!on) {
      for (const child of FEATURE_KEYS) if (PARENT_OF[child] === key) nextResolved[child] = false;
    }
    // Toggling a child on implicitly arms its parent: a checkbox that cannot be
    // ticked without a second, unexplained step reads as broken.
    if (on && parent && !nextResolved[parent]) nextResolved[parent] = true;
    setResolved(nextResolved);
    emit(nextResolved, tier);
  }

  function setElectionTier(next: 'STANDARD' | 'ADVANCED') {
    setTier(next);
    // Choosing ADVANCED without elections on is meaningless — arm the parent so
    // the stored shape always means what the editor shows.
    if (next === 'ADVANCED' && !resolved.elections) {
      const nextResolved = { ...resolved, elections: true };
      setResolved(nextResolved);
      emit(nextResolved, next);
      return;
    }
    emit(resolved, next);
  }

  return (
    <div className="space-y-3">
      {FEATURE_KEYS.map((key) => {
        const parent = PARENT_OF[key];
        const parentOff = parent ? !resolved[parent] : false;
        const on = resolved[key];
        return (
          <div
            key={key}
            className={cn(
              'flex items-center justify-between gap-4 rounded-xl border border-hairline px-4 py-3',
              parentOff && 'opacity-60',
            )}
          >
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 text-[14px] font-medium text-ink">
                {FEATURE_LABELS[key]}
                {key === 'elections.advanced' && (
                  <Badge tone={on ? 'blue' : 'gray'}>{tier === 'ADVANCED' ? 'Advanced tier' : 'Standard tier'}</Badge>
                )}
                {parent && <span className="text-[12px] font-normal text-ink-3">needs {FEATURE_LABELS[parent]}</span>}
              </p>
              <p className="mt-0.5 text-[12px] text-ink-3">{FEATURE_DESCRIPTIONS[key]}</p>
            </div>
            {key === 'elections.advanced' ? (
              <div className="w-[150px] shrink-0">
                <Select
                  value={tier}
                  onChange={(e) => setElectionTier(e.target.value as 'STANDARD' | 'ADVANCED')}
                  disabled={disabled || !resolved.elections}
                  aria-label="Elections tier"
                >
                  <option value="STANDARD">Standard</option>
                  <option value="ADVANCED">Advanced</option>
                </Select>
              </div>
            ) : (
              <Toggle
                checked={on}
                onChange={(next) => flip(key, next)}
                disabled={disabled}
                label={FEATURE_LABELS[key]}
              />
            )}
          </div>
        );
      })}

      {!disabled && (
        <p className="flex items-start gap-2 text-[12px] text-ink-3">
          <Icon name="infoCircle" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Flags fail closed: a feature is on only when its switch is on here AND its parent
            module is on. Turning a parent off turns its sub-features off too. Changes apply when
            the campus is saved.
          </span>
        </p>
      )}
    </div>
  );
}
