import { OfficerScope } from '@prisma/client';
import { Type } from 'class-transformer';
import {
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
  ValidateNested,
} from 'class-validator';

/**
 * DTOs for the college structure (P39) — departments, courses and class
 * officers. Ported from the legacy SFC-CSR DTOs unchanged: the wire contract
 * is the feature. Global ValidationPipe runs with `whitelist: true`, so
 * EVERY accepted field must carry a decorator.
 */

const SCOPES = Object.values(OfficerScope);

export class CreateDepartmentDto {
  /** Short code — 'CCS', 'COEd', 'CBA' (uppercased on save). */
  @IsString()
  @IsNotEmpty()
  @MaxLength(12)
  code!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  description?: string | null;

  /** The department head (a staff user id). */
  @IsOptional()
  @IsString()
  headUserId?: string | null;
}

export class UpdateDepartmentDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  description?: string | null;

  @IsOptional()
  @IsString()
  headUserId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateCourseDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(12)
  code!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @IsString()
  @IsNotEmpty()
  departmentId!: string;

  /** Year levels the program runs (college default 4). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(6)
  years?: number;
}

export class UpdateCourseDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(6)
  years?: number;

  @IsOptional()
  @IsString()
  departmentId?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ListOfficersQueryDto {
  @IsIn(SCOPES)
  scope!: OfficerScope;

  @IsOptional()
  @IsString()
  sectionId?: string;

  @IsOptional()
  @IsString()
  courseId?: string;

  @IsOptional()
  @IsString()
  gradeLevel?: string;

  @IsOptional()
  @IsString()
  departmentId?: string;

  /** Defaults to the campus's active academic year. */
  @IsOptional()
  @IsString()
  academicYearId?: string;
}

export class OfficerEntryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  position!: string;

  @IsString()
  @IsNotEmpty()
  studentId!: string;
}

export class SaveOfficersDto {
  @IsIn(SCOPES)
  scope!: OfficerScope;

  @IsOptional()
  @IsString()
  sectionId?: string;

  @IsOptional()
  @IsString()
  courseId?: string;

  @IsOptional()
  @IsString()
  gradeLevel?: string;

  @IsOptional()
  @IsString()
  departmentId?: string;

  @IsOptional()
  @IsString()
  academicYearId?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OfficerEntryDto)
  officers!: OfficerEntryDto[];
}
