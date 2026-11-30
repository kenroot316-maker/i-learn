/**
 * Canonical per-campus feature-flag contract — mirrors Campus.featureFlags.
 *
 * One codebase, one set of features. A flag records what a campus has licensed
 * or equipped for ("config over fork"); it never changes how good a feature is.
 * Catholic and non-Catholic campuses get identical implementations — only the
 * optional surfaces differ.
 *
 * Every flag FAILS CLOSED: absent or unparsable means OFF, matching
 * Campus.faithFormationEnabled @default(false). A campus that was never
 * configured does not silently receive a module.
 *
 * Deliberately NOT flags:
 *  - Profile photo upload. Every role may set their own picture; that is a
 *    baseline expectation of the product, not something to be purchased.
 *  - The offline/paper path for attendance and tasks. A campus with three
 *    devices must not have to pay to collect homework.
 */

/** Shape of the `Campus.featureFlags` Json column. */
export interface CampusFeatureFlags {
  /** Does this campus hold elections at all, and at which tier? */
  elections?: { enabled?: boolean; tier?: ElectionTier };
  /** Teacher-authored coursework (assignments, activities, projects, quizzes). */
  tasks?: { enabled?: boolean; onlineQuizzes?: boolean; analytics?: boolean };
  /** Kiosk attendance scanning (USB scanner primary, camera backup). */
  attendance?: { idScan?: boolean };
  /** Emergency campus process overrides. Missing settings preserve current behaviour. */
  operations?: { admissions?: { intakePaused?: boolean; intakePauseMessage?: string } };
}

/**
 * STANDARD is the complete, fair election system. ADVANCED adds the optional
 * surfaces (branded page, candidate galleries, live turnout, analytics, export).
 * Both tiers are built to the same quality.
 */
export type ElectionTier = 'STANDARD' | 'ADVANCED';

/**
 * Addressable feature keys. A dotted key means "the parent must also be on":
 * `tasks.analytics` is off unless `tasks` itself is enabled.
 */
export type FeatureKey =
  | 'elections'
  | 'elections.advanced'
  | 'tasks'
  | 'tasks.onlineQuizzes'
  | 'tasks.analytics'
  | 'attendance.idScan';

export const FEATURE_KEYS: readonly FeatureKey[] = [
  'elections',
  'elections.advanced',
  'tasks',
  'tasks.onlineQuizzes',
  'tasks.analytics',
  'attendance.idScan',
];

/** Human labels for 403 messages and the campus feature editor. */
export const FEATURE_LABELS: Readonly<Record<FeatureKey, string>> = {
  elections: 'Elections',
  'elections.advanced': 'Advanced Elections',
  tasks: 'Academic Tasks',
  'tasks.onlineQuizzes': 'Online Quizzes',
  'tasks.analytics': 'Task Analytics',
  'attendance.idScan': 'ID Scanning',
};

/**
 * Which optional surfaces a flag unlocks, for the admin feature editor and for
 * explaining a paywall in the UI rather than only in a 403.
 */
export const FEATURE_DESCRIPTIONS: Readonly<Record<FeatureKey, string>> = {
  elections: 'Run campus elections with a sealed, tamper-evident ballot.',
  'elections.advanced':
    'Branded election page, candidate photo galleries, live turnout, and CSV export.',
  tasks: 'Assignments, activities, projects, and submission tracking.',
  'tasks.onlineQuizzes': 'Timed, auto-graded online quizzes with a question builder.',
  'tasks.analytics': 'Per-question difficulty and score distributions.',
  'attendance.idScan': 'ID-scan kiosk for time-in and time-out.',
};

/** True when `value` is a plain object (not null, not an array). */
export function isFlagRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True only for the literal boolean `true` — a stray string is not consent. */
function isOn(value: unknown): boolean {
  return value === true;
}

/**
 * Narrows the raw `Campus.featureFlags` Json column. The column is unvalidated
 * (it is written through a generic `@IsObject()` DTO), so this is the single
 * place that decides what a flag means. Unknown keys are ignored.
 */
export function campusFeatures(raw: unknown): CampusFeatureFlags {
  if (!isFlagRecord(raw)) return {};
  const out: CampusFeatureFlags = {};

  const elections = raw.elections;
  if (isFlagRecord(elections)) {
    out.elections = {
      enabled: isOn(elections.enabled),
      tier: elections.tier === 'ADVANCED' ? 'ADVANCED' : 'STANDARD',
    };
  }

  const tasks = raw.tasks;
  if (isFlagRecord(tasks)) {
    out.tasks = {
      enabled: isOn(tasks.enabled),
      onlineQuizzes: isOn(tasks.onlineQuizzes),
      analytics: isOn(tasks.analytics),
    };
  }

  const attendance = raw.attendance;
  if (isFlagRecord(attendance)) {
    out.attendance = { idScan: isOn(attendance.idScan) };
  }

  const operations = raw.operations;
  if (isFlagRecord(operations)) {
    const admissions = operations.admissions;
    if (isFlagRecord(admissions)) {
      const message =
        typeof admissions.intakePauseMessage === 'string'
          ? admissions.intakePauseMessage.trim().slice(0, 240)
          : '';
      out.operations = {
        admissions: {
          intakePaused: isOn(admissions.intakePaused),
          ...(message ? { intakePauseMessage: message } : {}),
        },
      };
    }
  }

  return out;
}

/** Resolves one feature key. Sub-features require their parent to be on. */
export function hasFeature(flags: CampusFeatureFlags, key: FeatureKey): boolean {
  switch (key) {
    case 'elections':
      return flags.elections?.enabled === true;
    case 'elections.advanced':
      return flags.elections?.enabled === true && flags.elections.tier === 'ADVANCED';
    case 'tasks':
      return flags.tasks?.enabled === true;
    case 'tasks.onlineQuizzes':
      return flags.tasks?.enabled === true && flags.tasks.onlineQuizzes === true;
    case 'tasks.analytics':
      return flags.tasks?.enabled === true && flags.tasks.analytics === true;
    case 'attendance.idScan':
      return flags.attendance?.idScan === true;
  }
}

/** Convenience for the client: resolve a key straight off a campus row. */
export function campusHasFeature(
  campus: { featureFlags?: unknown } | null | undefined,
  key: FeatureKey,
): boolean {
  return hasFeature(campusFeatures(campus?.featureFlags), key);
}


/** Resolved state of the campus's public admissions intake override. */
export interface AdmissionsIntakeControl { paused: boolean; message: string | null }

/** Missing settings default to unpaused for backwards compatibility. */
export function campusAdmissionsIntakeControl(raw: unknown): AdmissionsIntakeControl {
  const control = campusFeatures(raw).operations?.admissions;
  return { paused: control?.intakePaused === true, message: control?.intakePauseMessage ?? null };
}
