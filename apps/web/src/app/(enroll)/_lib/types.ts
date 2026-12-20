/**
 * Shapes of the two PUBLIC enrollment endpoints (Wave 6, work plan #4):
 *
 *   GET /v1/enrollment/public/campuses        → PublicCampusSummary[]
 *   GET /v1/enrollment/public/campuses/:slug  → PublicCampusDetail
 *
 * No auth, no tenant header — the API resolves the campus from the slug. The
 * payload is marketing information only: campus facts, the OPEN enrollment
 * period / admission windows, requirement LABELS (never a family's documents)
 * and fee AMOUNTS. Nothing here is allowed to carry applicant PII.
 *
 * Everything is read through the `to*` normalisers at the bottom: a field the
 * API has not published stays absent — it must never become a placeholder row
 * or a crash.
 */

export interface PublicOpenPeriod {
  name: string;
  closesAt: string | null;
  acceptingNew: boolean | null;
  acceptingReturning: boolean | null;
}

export interface PublicOpenWindow {
  name: string;
  closesAt: string | null;
  levelTypes: string[];
}

export interface PublicCampusSummary {
  slug: string;
  name: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  levelTypes: string[];
  openPeriod: PublicOpenPeriod | null;
  openWindows: PublicOpenWindow[];
  heroUrl: string | null;
}

export interface PublicRequirement {
  code: string;
  label: string;
  mode: string;
  applicantTypes: string[];
}

export interface PublicFee {
  name: string;
  amount: number | null;
  category: string | null;
  gradeLevel: string | null;
}

export interface PublicCampusDetail extends PublicCampusSummary {
  admissionCode: string | null;
  windowBlurb: string | null;
  requirements: PublicRequirement[];
  fees: PublicFee[];
  stats: { sections: number | null; seats: number | null; filled: number | null };
}

/* --------------------------------- readers --------------------------------- */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}
function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}
function strArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function toOpenPeriod(raw: unknown): PublicOpenPeriod | null {
  const record = asRecord(raw);
  if (!record) return null;
  return {
    name: str(record.name) ?? 'Enrollment period',
    closesAt: str(record.closesAt),
    acceptingNew: bool(record.acceptingNew),
    acceptingReturning: bool(record.acceptingReturning),
  };
}

function toOpenWindow(raw: unknown): PublicOpenWindow | null {
  const record = asRecord(raw);
  if (!record) return null;
  const name = str(record.name);
  if (!name) return null;
  return {
    name,
    closesAt: str(record.closesAt),
    levelTypes: strArray(record.levelTypes),
  };
}

/** The shared campus half. Returns null when the row cannot carry a name — the one field every render needs. */
export function toCampusSummary(raw: unknown): PublicCampusSummary | null {
  const record = asRecord(raw);
  if (!record) return null;
  const slug = str(record.slug);
  const name = str(record.name);
  if (!slug || !name) return null;
  return {
    slug,
    name,
    address: str(record.address),
    city: str(record.city),
    phone: str(record.phone),
    email: str(record.email),
    levelTypes: strArray(record.levelTypes),
    openPeriod: toOpenPeriod(record.openPeriod),
    openWindows: Array.isArray(record.openWindows)
      ? record.openWindows.map(toOpenWindow).filter((w): w is PublicOpenWindow => w !== null)
      : [],
    heroUrl: str(record.heroUrl),
  };
}

/** The detail payload. Null ⇒ the page renders "Campus not found" — one shared 404 semantics on the client too. */
export function toCampusDetail(raw: unknown): PublicCampusDetail | null {
  const base = toCampusSummary(raw);
  if (!base) return null;
  const record = asRecord(raw) as Record<string, unknown>;

  const requirements: PublicRequirement[] = Array.isArray(record.requirements)
    ? record.requirements
        .map((item): PublicRequirement | null => {
          const row = asRecord(item);
          if (!row) return null;
          const code = str(row.code);
          const label = str(row.label);
          if (!code || !label) return null;
          return {
            code,
            label,
            mode: str(row.mode) ?? 'UPLOAD',
            applicantTypes: strArray(row.applicantTypes),
          };
        })
        .filter((item): item is PublicRequirement => item !== null)
    : [];

  const fees: PublicFee[] = Array.isArray(record.fees)
    ? record.fees
        .map((item): PublicFee | null => {
          const row = asRecord(item);
          if (!row) return null;
          const name = str(row.name);
          if (!name) return null;
          return {
            name,
            amount: num(row.amount),
            category: str(row.category),
            gradeLevel: str(row.gradeLevel),
          };
        })
        .filter((item): item is PublicFee => item !== null)
    : [];

  const statsRecord = asRecord(record.stats);
  const stats = {
    sections: statsRecord ? num(statsRecord.sections) : null,
    seats: statsRecord ? num(statsRecord.seats) : null,
    filled: statsRecord ? num(statsRecord.filled) : null,
  };

  return {
    ...base,
    admissionCode: str(record.admissionCode),
    windowBlurb: str(record.windowBlurb),
    requirements,
    fees,
    stats,
  };
}
