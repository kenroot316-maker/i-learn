import { AcademicLevelType, TermType } from '@prisma/client';
import { ROLE_KEYS } from '@aass/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * DTOs for the academic-setup module. Global ValidationPipe runs with
 * `whitelist: true`, so EVERY accepted field must carry a decorator — an
 * undecorated field is silently stripped before the handler runs.
 */

export const LEVEL_TYPES = Object.values(AcademicLevelType);
export const TERM_TYPES = Object.values(TermType);
export const AUDIENCE_VALUES = ['ALL', ...ROLE_KEYS] as const;
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Query-string booleans arrive as 'true'/'false' strings. */
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class OverviewQueryDto {
  /** YYYY-MM-DD — defaults to today (falling back to the last recorded day). */
  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'date must be YYYY-MM-DD' })
  date?: string;
}

export class ListSectionsDto {
  @IsOptional()
  @IsString()
  academicYearId?: string;

  @IsOptional()
  @IsIn(LEVEL_TYPES)
  levelType?: AcademicLevelType;

  @IsOptional()
  @IsString()
  gradeLevel?: string;
}

export class ListSubjectsDto {
  @IsOptional()
  @IsIn(LEVEL_TYPES)
  levelType?: AcademicLevelType;

  @IsOptional()
  @IsString()
  gradeLevel?: string;

  /** Matches subject code or name. */
  @IsOptional()
  @IsString()
  q?: string;
}

export class ScheduleEntryDto {
  /** Meeting-day code: M / T / W / TH / F / SA / SU / MWF / MTH … */
  @IsString()
  @IsNotEmpty()
  @MaxLength(8)
  day!: string;

  @Matches(TIME_PATTERN, { message: 'start must be HH:MM (24-hour)' })
  start!: string;

  @Matches(TIME_PATTERN, { message: 'end must be HH:MM (24-hour)' })
  end!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  room?: string;
}

export class ListLoadsDto {
  @IsOptional()
  @IsString()
  termId?: string;

  @IsOptional()
  @IsString()
  sectionId?: string;

  @IsOptional()
  @IsString()
  facultyId?: string;

  @IsOptional()
  @IsIn(LEVEL_TYPES)
  levelType?: AcademicLevelType;

  /** true = only the calling faculty member's own loads. */
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  mine?: boolean;

  /** true = only loads that meet today (derived from the schedule Json). */
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  today?: boolean;
}

export class CreateYearDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  code!: string;

  @Matches(DATE_PATTERN, { message: 'startsAt must be YYYY-MM-DD' })
  startsAt!: string;

  @Matches(DATE_PATTERN, { message: 'endsAt must be YYYY-MM-DD' })
  endsAt!: string;
}

export class CreateTermDto {
  @IsIn(TERM_TYPES)
  type!: TermType;

  @IsString()
  @IsNotEmpty()
  @MaxLength(16)
  code!: string;

  @Matches(DATE_PATTERN, { message: 'startsAt must be YYYY-MM-DD' })
  startsAt!: string;

  @Matches(DATE_PATTERN, { message: 'endsAt must be YYYY-MM-DD' })
  endsAt!: string;
}

export class CreateSectionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name!: string;

  /** e.g. 'G7', 'G11', '1st Year'. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  gradeLevel!: string;

  @IsIn(LEVEL_TYPES)
  levelType!: AcademicLevelType;

  /** SHS strand / College program — null for JHS. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  program?: string | null;

  @IsOptional()
  @IsString()
  adviserId?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  capacity?: number;

  /** Defaults to the active academic year. */
  @IsOptional()
  @IsString()
  academicYearId?: string;
}

export class UpdateSectionDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  gradeLevel?: string;

  @IsOptional()
  @IsIn(LEVEL_TYPES)
  levelType?: AcademicLevelType;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  program?: string | null;

  @IsOptional()
  @IsString()
  adviserId?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  capacity?: number;
}

export class CreateSubjectDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  code!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @IsIn(LEVEL_TYPES)
  levelType!: AcademicLevelType;

  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  gradeLevel!: string;

  /** College units; omit for Basic Ed subjects. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(24)
  units?: number | null;
}

export class CreateLoadDto {
  @IsString()
  @IsNotEmpty()
  sectionId!: string;

  @IsString()
  @IsNotEmpty()
  subjectId!: string;

  @IsString()
  @IsNotEmpty()
  termId!: string;

  /** Null = unassigned load (adviser/substitute not yet named). */
  @IsOptional()
  @IsString()
  facultyId?: string | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScheduleEntryDto)
  schedule?: ScheduleEntryDto[];
}

export class UpdateLoadDto {
  @IsOptional()
  @IsString()
  facultyId?: string | null;

  /** An empty array clears the schedule. */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScheduleEntryDto)
  schedule?: ScheduleEntryDto[];
}

export class CreateAcademicAnnouncementDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  body!: string;

  /** Role keys from @aass/shared, or ['ALL'] (default). */
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(AUDIENCE_VALUES as unknown as string[], { each: true })
  audience?: string[];

  @IsOptional()
  @IsBoolean()
  pinned?: boolean;
}
