import { ClassRecordReviewStatus, GradeComponent, GradeUnlockStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * DTOs for the grading module. `whitelist: true` is on globally, so every
 * accepted field carries a decorator (an undecorated body field is dropped
 * silently and would save as null).
 */

export const GRADE_COMPONENTS = Object.values(GradeComponent);

export class SheetQueryDto {
  /** The teaching load — its own term defines the grading period. */
  @IsString()
  @IsNotEmpty()
  loadId!: string;
}

/**
 * Query for GET /grading/subject-groups — the DO 8 weight-family + MAPEH
 * grouping map. `subjectIds` is an optional comma-separated filter; without it
 * the caller gets the campus's whole subject catalog (a small list).
 */
export class SubjectGroupsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  subjectIds?: string;
}

export class LoadRefDto {
  @IsString()
  @IsNotEmpty()
  loadId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  note?: string;
}

export class ScoreEntryDto {
  @IsString()
  @IsNotEmpty()
  enrollmentId!: string;

  @IsIn(GRADE_COMPONENTS)
  component!: GradeComponent;

  /** Raw score; send null to clear a previously entered score. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000)
  rawScore?: number | null;

  /** Total points the activity is worth; defaults to 100 for a new row. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(1000)
  baseScore?: number | null;
}

export class SaveScoresDto {
  @IsString()
  @IsNotEmpty()
  loadId!: string;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => ScoreEntryDto)
  entries!: ScoreEntryDto[];
}

/* ------------------------- review + unlock requests ----------------------- */

/** A teaching load pinned to its term — the review row's unique pair. */
export class MarkReviewedDto {
  @IsString()
  @IsNotEmpty()
  sectionSubjectId!: string;

  @IsString()
  @IsNotEmpty()
  termId!: string;

  /** Optional reviewer note recorded on the audit row. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ListReviewsQueryDto {
  /** Defaults to the campus-wide list; the approvals page asks for FINALIZED. */
  @IsOptional()
  @IsIn(Object.values(ClassRecordReviewStatus))
  status?: ClassRecordReviewStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  /** Capped at 50 — the approvals page is a work queue, not an export. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;
}

export class CreateUnlockRequestDto {
  @IsString()
  @IsNotEmpty()
  sectionSubjectId!: string;

  @IsString()
  @IsNotEmpty()
  termId!: string;

  /** Why the lock must open — typed by the requester, shown to the decider. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class ListUnlockRequestsQueryDto {
  @IsOptional()
  @IsIn(Object.values(GradeUnlockStatus))
  status?: GradeUnlockStatus;

  @IsOptional()
  @IsString()
  sectionSubjectId?: string;

  @IsOptional()
  @IsString()
  termId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;
}

export class DecideUnlockRequestDto {
  @IsIn(['APPROVED', 'DISMISSED'])
  decision!: 'APPROVED' | 'DISMISSED';

  /** Required in spirit for a dismissal — the UI asks for it before sending. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  decisionNote?: string;
}
