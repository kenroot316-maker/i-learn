import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  APPLICATION_STATUSES,
  APPLICANT_TYPES,
  LEVEL_TYPES,
  REQUIREMENT_MODES,
} from './admissions.levels';

/**
 * Request shapes for the admissions surface.
 *
 * The global ValidationPipe runs with `whitelist: true`, so any property not
 * declared here is stripped before the handler sees it — which is the reason
 * `campusId` cannot be smuggled into a body: it is simply not a field on any
 * DTO below, and the campus is resolved from the code instead.
 */

const WINDOW_STATUSES = ['DRAFT', 'OPEN', 'CLOSED'];

/** A campus code is short and human-typed. Bounded so it cannot be a payload. */
const CODE_MAX = 64;
const TRACKING_TOKEN_MAX = 200;

/* ─────────────────────────────── Public: intake ──────────────────────────── */

export class ResolveDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(CODE_MAX)
  code!: string;
}

export class CreateDraftDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(CODE_MAX)
  code!: string;

  /** Present when resuming a draft the browser already holds. */
  @IsOptional()
  @IsString()
  @MaxLength(TRACKING_TOKEN_MAX)
  draftToken?: string;
}

/**
 * The applicant-supplied half of an application. Every field is optional: the
 * public form saves as it goes, so a PATCH carries only what changed. The
 * level-shape check runs on the MERGED record, not on this patch alone.
 *
 * The empty string is the web form's "not answered yet" — the wizard PATCHes
 * the whole DraftInput object whole (types.ts: "the empty string means 'not
 * answered yet'"), so an untouched field arrives as `''`, not as an absent
 * key. Every field therefore transforms `''` to `undefined` before validation:
 * a blank answer skips the validators it would otherwise fail (a blank email
 * is not an invalid email) and writes nothing rather than blanking what is
 * already stored.
 */
const notAnswered = ({ value }: { value: unknown }) => (value === '' ? undefined : value);

export class ApplicationDataDto {
  @IsOptional()
  @Transform(notAnswered)
  @IsIn(APPLICANT_TYPES)
  applicantType?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsIn(LEVEL_TYPES)
  levelType?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(40)
  gradeLevel?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(120)
  program?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(120)
  track?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(120)
  alternateProgram?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(120)
  department?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(120)
  priorStrand?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(80)
  firstName?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(80)
  lastName?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(80)
  middleName?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(16)
  sex?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsISO8601()
  birthDate?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(160)
  birthPlace?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(64)
  nationality?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(120)
  religion?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(20)
  lrn?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(160)
  addressStreet?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(120)
  addressBarangay?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(120)
  addressCity?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(120)
  addressProvince?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(160)
  guardianName?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(80)
  guardianRelation?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(40)
  guardianPhone?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsEmail()
  @MaxLength(160)
  guardianEmail?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(200)
  previousSchool?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(240)
  previousSchoolAddress?: string;

  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(60)
  lastGradeCompleted?: string;

  /** Recorded on the draft so the consent text shown can be reproduced. */
  @IsOptional()
  @Transform(notAnswered)
  @IsString()
  @MaxLength(160)
  consentName?: string;
}

export class PatchDraftDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(CODE_MAX)
  code!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(TRACKING_TOKEN_MAX)
  draftToken!: string;

  @ValidateNested()
  @Type(() => ApplicationDataDto)
  data!: ApplicationDataDto;
}

export class DraftCredentialsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(CODE_MAX)
  code!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(TRACKING_TOKEN_MAX)
  draftToken!: string;
}

export class SubmitDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(CODE_MAX)
  code!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(TRACKING_TOKEN_MAX)
  draftToken!: string;

  /** Client-generated; a retry after a dropped response must not double-submit. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  idempotencyKey!: string;

  /**
   * The name typed by the person giving consent. REQUIRED, and required to be
   * the parent or guardian for a minor — RA 10173's IRR requires a lawful
   * representative, and the NPC holds that a minor cannot give the consent the
   * Act requires. This is why the field is on the submit body and not on the
   * optional patch: it is the acknowledgement, not a preference.
   */
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  consentName!: string;
}

export class StatusDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(TRACKING_TOKEN_MAX)
  reference!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(CODE_MAX)
  code!: string;
}

/* ─────────────────── Public: the web half's body shapes ──────────────────── */

/**
 * The wizard starts a draft with `{ campusCode }` (public-api.ts, `createDraft`).
 * The service speaks `code`, so the controller translates — this DTO names the
 * field the way the browser actually sends it, and the whitelist keeps
 * everything else out.
 */
export class CampusCodeBodyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(CODE_MAX)
  campusCode!: string;
}

/** The wizard PATCHes the whole form as `{ values }` on a 1.5s debounce. */
export class PatchDraftValuesDto {
  @ValidateNested()
  @Type(() => ApplicationDataDto)
  values!: ApplicationDataDto;
}

/**
 * The wizard's submit body: the acknowledgement and the notice version it was
 * shown. The draft token rides the `x-draft-token` header; the idempotency key
 * is minted server-side per request, because a retry that LOST its response is
 * exactly the retry the key exists to absorb — a client-supplied key would be
 * regenerated by the same retry loop the key is meant to protect against.
 */
export class SubmitPublicDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  consentName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  consentVersion?: string;
}

/** The status form's claim pair: reference number + the one-time tracking code. */
export class LookupPublicDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(TRACKING_TOKEN_MAX)
  reference!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(TRACKING_TOKEN_MAX)
  code!: string;
}

/** Upload form field. The file itself arrives via multer, not this DTO. */
export class DocumentUploadDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(CODE_MAX)
  code!: string;

  /** Present only when the applicant uploads before submitting the draft. */
  @IsOptional()
  @IsString()
  @MaxLength(TRACKING_TOKEN_MAX)
  draftToken?: string;
}

export class DocumentDecisionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(CODE_MAX)
  code!: string;

  @IsOptional()
  @IsString()
  @MaxLength(TRACKING_TOKEN_MAX)
  draftToken?: string;

  @IsIn(['DEFER', 'UNDEFER'])
  action!: 'DEFER' | 'UNDEFER';

  @IsOptional()
  @IsISO8601()
  deferredUntil?: string;
}

/* ────────────────────────────── Registrar: windows ───────────────────────── */

export class CreateWindowDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @IsISO8601()
  opensAt!: string;

  @IsISO8601()
  closesAt!: string;

  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(LEVEL_TYPES, { each: true })
  levelTypes!: string[];

  @IsOptional()
  @IsString()
  academicYearId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  blurb?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  submissionCap?: number;

  @IsOptional()
  @IsString()
  bannerAssetId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  privacyNoticeVersion?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  documentsDeleteAfterDays?: number;

  /**
   * A window is created OPEN so a registrar who has just filled in the form can
   * immediately send the code to families — the alternative is a window that
   * silently accepts nothing until someone finds a second button. DRAFT is still
   * available for a window being prepared.
   */
  @IsOptional()
  @IsIn(WINDOW_STATUSES)
  status?: string;
}

export class UpdateWindowDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @IsISO8601()
  opensAt?: string;

  @IsOptional()
  @IsISO8601()
  closesAt?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(LEVEL_TYPES, { each: true })
  levelTypes?: string[];

  @IsOptional()
  @IsString()
  academicYearId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  blurb?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  submissionCap?: number;

  @IsOptional()
  @IsString()
  bannerAssetId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  privacyNoticeVersion?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  documentsDeleteAfterDays?: number;

  @IsOptional()
  @IsIn(WINDOW_STATUSES)
  status?: string;
}

/* ──────────────────────────── Registrar: requirements ────────────────────── */

/**
 * Body of POST /admissions/windows/:windowId/requirements — the window rides
 * the route, so unlike the first draft of this DTO there is no `windowId`
 * field to spoof: the campus + window are resolved server-side.
 *
 * Two aliases are accepted for the same fields the rebuild brief names:
 *   `kind` → `mode` and `isSubmitBlocker` → `required`. The canonical fields
 * win when both arrive; the aliases exist so the desk's form can speak its own
 * vocabulary without a client-side rename.
 */
export class CreateRequirementDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  code!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  label!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsIn(REQUIREMENT_MODES)
  mode?: string;

  @IsOptional()
  @IsIn(REQUIREMENT_MODES)
  kind?: string;

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsBoolean()
  isSubmitBlocker?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(LEVEL_TYPES, { each: true })
  levelTypes?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(APPLICANT_TYPES, { each: true })
  applicantTypes?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  guidance?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  order?: number;
}

export class UpdateRequirementDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  label?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsIn(REQUIREMENT_MODES)
  mode?: string;

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(LEVEL_TYPES, { each: true })
  levelTypes?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(APPLICANT_TYPES, { each: true })
  applicantTypes?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  guidance?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  order?: number;
}

/**
 * The registrar's per-document verdict (Grok H7 — the statuses a family can
 * never set). `note` is REQUIRED for REJECTED and shown to the family verbatim
 * on the status page — a rejection without words is a door closed without a
 * word, the same rule the application-level REJECT already enforces.
 */
export class DocumentStatusDto {
  @IsIn(['UPLOADED', 'REJECTED', 'WAIVED', 'EXPECTED'])
  status!: 'UPLOADED' | 'REJECTED' | 'WAIVED' | 'EXPECTED';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

/* ─────────────────────────── Registrar: applications ─────────────────────── */

export class ListApplicationsDto {
  @IsOptional()
  @IsIn(APPLICATION_STATUSES)
  status?: string;

  @IsOptional()
  @IsIn(LEVEL_TYPES)
  levelType?: string;

  @IsOptional()
  @IsIn(APPLICANT_TYPES)
  applicantType?: string;

  /** `pending` = has at least one required UPLOAD neither uploaded nor deferred. */
  @IsOptional()
  @IsIn(['pending', 'complete'])
  documents?: 'pending' | 'complete';

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  take?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip?: number;
}

export class DecisionDto {
  @IsIn(['ACCEPT', 'WAITLIST', 'REJECT', 'REQUEST_DOCS'])
  action!: 'ACCEPT' | 'WAITLIST' | 'REJECT' | 'REQUEST_DOCS';

  /** Required for REJECT; shown to the family verbatim. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  requirementCodes?: string[];

  @IsOptional()
  @IsISO8601()
  dueAt?: string;

  /**
   * Wave 6 — ACCEPT only: the registrar's explicit section for this learner.
   * An explicit choice IS the placement decision, so accept enrolls the
   * provisioned learner (Enrollment source=ADMISSION) after validating the
   * section against the campus, the applicant's grade and the window's school
   * year, and capacity-checking it — a full section trips SECTION_FULL (409),
   * which the desk surfaces as "waitlist instead". Omitted ⇒ the current
   * behavior stands: acceptance creates identities only, and the Enrollment
   * console places the learner (the legacy auto-pick of the first section
   * with room is deliberately NOT ported — silently placing a learner in an
   * arbitrary section is what this repo's acceptance contract refuses).
   */
  @IsOptional()
  @IsString()
  sectionId?: string;

  /**
   * Wave 6 — ACCEPT only: also build the enrollment-fee assessment from the
   * campus's active fee items for the grade (default true, matching the
   * legacy contract). No items, no assessment — a campus that has not priced
   * its fees yet must not block an approval. The Payment is never created
   * here: orNumber is a finance-owned series.
   */
  @IsOptional()
  @IsBoolean()
  createAssessment?: boolean;
}

export class ReopenDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}
