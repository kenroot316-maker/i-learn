import { AcademicLevelType, EnrollmentStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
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
