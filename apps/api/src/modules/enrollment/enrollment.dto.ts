import { AcademicLevelType, EnrollmentStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * DTOs for the enrollment module. `whitelist: true` is on globally, so every
 * accepted field carries a decorator (an undecorated body field is dropped
 * silently and would save as null).
 */

export const LEVEL_TYPES = Object.values(AcademicLevelType);
export const ENROLLMENT_STATUSES = Object.values(EnrollmentStatus);

export class ListEnrollmentsDto {
  @IsOptional()
  @IsString()
  academicYearId?: string;

  @IsOptional()
  @IsString()
  sectionId?: string;

  @IsOptional()
  @IsIn(LEVEL_TYPES)
  levelType?: AcademicLevelType;

  @IsOptional()
  @IsIn(ENROLLMENT_STATUSES)
  status?: EnrollmentStatus;

  /** Matches learner name or LRN. */
  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;
}

export class ListDirectoryDto {
  /** Matches learner name or LRN. */
  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsIn(LEVEL_TYPES)
  levelType?: AcademicLevelType;

  @IsOptional()
  @IsString()
  gradeLevel?: string;

  @IsOptional()
  @IsIn(ENROLLMENT_STATUSES)
  status?: EnrollmentStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;
}

export class CandidatesDto {
  /** Academic year to test enrollment against — defaults to the active year. */
  @IsOptional()
  @IsString()
  academicYearId?: string;

  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class EnrollStudentDto {
  @IsString()
  @IsNotEmpty()
  studentId!: string;

  @IsString()
  @IsNotEmpty()
  sectionId!: string;

  /** Defaults to the section's academic year. */
  @IsOptional()
  @IsString()
  academicYearId?: string;
}

export class BatchEnrollDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  studentIds!: string[];

  @IsString()
  @IsNotEmpty()
  sectionId!: string;

  @IsOptional()
  @IsString()
  academicYearId?: string;

  /** Allow enrolling past the section capacity (registrar override). */
  @IsOptional()
  @IsBoolean()
  overrideCapacity?: boolean;
}

export class UpdateEnrollmentDto {
  /** Status movement: ENROLLED | TRANSFERRED_OUT | DROPPED | GRADUATED. */
  @IsOptional()
  @IsIn(ENROLLMENT_STATUSES)
  status?: EnrollmentStatus;

  /** Re-assign the learner to another section of the same school year. */
  @IsOptional()
  @IsString()
  sectionId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(280)
  note?: string;
}

export class Sf1QueryDto {
  @IsString()
  @IsNotEmpty()
  sectionId!: string;
}

/* ────────────────────────── Wave 6: enrollment seasons ───────────────────── */

export const PERIOD_STATUSES = ['DRAFT', 'OPEN', 'CLOSED'] as const;

export class CreateEnrollmentPeriodDto {
  /** The school year the season enrolls INTO. */
  @IsString()
  @IsNotEmpty()
  academicYearId!: string;

  /** "SY 2027-2028 Enrollment" — shown on the public page and the console. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @IsISO8601()
  opensAt!: string;

  @IsISO8601()
  closesAt!: string;

  /** Empty/absent = all campus levels. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(LEVEL_TYPES, { each: true })
  levelTypes?: AcademicLevelType[];

  /** Empty/absent = all grades within levelTypes. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(24)
  @IsString({ each: true })
  gradeLevels?: string[];

  @IsOptional()
  @IsBoolean()
  acceptingNew?: boolean;

  @IsOptional()
  @IsBoolean()
  acceptingReturning?: boolean;

  /** Per-grade seat caps override ({ "G7": 120 }) — a planning surface only. */
  @IsOptional()
  @IsObject()
  gradeCaps?: Record<string, number>;
}

export class UpdateEnrollmentPeriodDto {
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

  /** DRAFT | OPEN | CLOSED — transitions are free; the console is the gate. */
  @IsOptional()
  @IsIn(PERIOD_STATUSES)
  status?: (typeof PERIOD_STATUSES)[number];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(LEVEL_TYPES, { each: true })
  levelTypes?: AcademicLevelType[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(24)
  @IsString({ each: true })
  gradeLevels?: string[];

  @IsOptional()
  @IsBoolean()
  acceptingNew?: boolean;

  @IsOptional()
  @IsBoolean()
  acceptingReturning?: boolean;

  @IsOptional()
  @IsObject()
  gradeCaps?: Record<string, number>;
}

/** Filters for the school-wide SF1-style masterlist (JSON + CSV share them). */
export class MasterlistQueryDto {
  /** Defaults to the campus's active (or latest) academic year. */
  @IsOptional()
  @IsString()
  academicYearId?: string;

  @IsOptional()
  @IsString()
  gradeLevel?: string;

  @IsOptional()
  @IsIn(LEVEL_TYPES)
  levelType?: AcademicLevelType;
}

/** Optional overrides for the promote flow. */
export class PromoteRulesDto {
  /** { "G7": "G8" } — explicit from→to overrides for the ordinal default. */
  @IsOptional()
  @IsObject()
  gradeMap?: Record<string, string>;

  /** { "<fromSectionId>": "<toSectionId>" } — pin a section's learners. */
  @IsOptional()
  @IsObject()
  sectionIds?: Record<string, string>;
}

export class PromoteDto {
  @IsString()
  @IsNotEmpty()
  fromAcademicYearId!: string;

  @IsString()
  @IsNotEmpty()
  toAcademicYearId!: string;

  @IsBoolean()
  dryRun!: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => PromoteRulesDto)
  rules?: PromoteRulesDto;
}

/* ───────────────────────────── WP-E: bulk import ──────────────────────────── */

/**
 * Bulk student import — pasted CSV, dry-run first. The per-row grammar
 * (last_name, first_name, middle_name?, sex, birthdate, grade_level,
 * section_name?) lives in enrollment.import-parser.ts; this DTO is only the
 * envelope. `defaultSectionId` receives rows whose section_name is blank or
 * matched nothing within the academic year. Ported verbatim from the legacy
 * ImportStudentsDto (item #14, C13).
 */
export class ImportStudentsDto {
  @IsString()
  @IsNotEmpty()
  csv!: string;

  @IsBoolean()
  dryRun!: boolean;

  /** The school year the rows enroll INTO. */
  @IsString()
  @IsNotEmpty()
  academicYearId!: string;

  /** Fallback section (within academicYearId) for rows without a resolvable section_name. */
  @IsOptional()
  @IsString()
  defaultSectionId?: string;
}

/* ─────────────────────── C12: transferee credit evaluation ────────────────── */

/**
 * One subject line of the evaluation sheet (item #14, C12 — NET-NEW: absent on
 * both sides; the shape below is the honest minimum a registrar needs — the
 * subject as the prior school named it, what grade was presented, college
 * units when applicable, and the credited decision with its reason).
 */
export class TransfereeCreditInput {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  subjectName!: string;

  /** Prior grade level the subject was taken at (free text). */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  gradeLevel?: string;

  /** Grade/rating presented (free text — prior schools' scales differ). */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  grade?: string;

  /** College units credited (nullable — Basic Ed credits are unit-less). */
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(12)
  units?: number;

  /** Whether the credit was granted toward this campus's program. */
  @IsOptional()
  @IsBoolean()
  credited?: boolean;

  /** Registrar's reason when NOT credited (e.g. "below the 75 bar"). */
  @IsOptional()
  @IsString()
  @MaxLength(280)
  note?: string;
}

export const TRANSFEREREE_EVALUATION_STATUSES = ['PENDING', 'COMPLETED'] as const;

/**
 * The whole evaluation sheet, submitted as one document (item #14, C12).
 * The service replaces the credit lines wholesale inside one tenant
 * transaction — a partial save can never half-exist.
 */
export class SaveTransfereeEvaluationDto {
  /** The school the credits are presented from. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  previousSchool!: string;

  /** PENDING (being worked on) | COMPLETED (signed off — stamps the signature). */
  @IsIn(TRANSFEREREE_EVALUATION_STATUSES)
  status!: (typeof TRANSFEREREE_EVALUATION_STATUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => TransfereeCreditInput)
  credits!: TransfereeCreditInput[];
}
