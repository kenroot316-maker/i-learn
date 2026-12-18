import { AcademicLevelType } from '@prisma/client';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { LEVEL_TYPES } from './academic.dto';

/**
 * Query DTOs for the DepEd report forms (Report card SF9 single + class set,
 * Permanent record SF10, Promotion report SF5, Promotion summary SF6) and the
 * I4 remarks suggestion. Global ValidationPipe runs with `whitelist: true`, so
 * EVERY accepted field must carry a decorator — an undecorated field is
 * silently stripped before the handler runs.
 */

export class Sf9QueryDto {
  /** Term (quarter/semester) the card reports on. */
  @IsString()
  @IsNotEmpty()
  termId!: string;
}

/** The `.csv` sibling of sf9 — ids ride as query params (see ReportsController). */
export class Sf9CsvQueryDto {
  @IsString()
  @IsNotEmpty()
  enrollmentId!: string;

  @IsString()
  @IsNotEmpty()
  termId!: string;
}

/** SF9 class set (`:sectionId` rides in the path). */
export class Sf9BatchQueryDto {
  @IsString()
  @IsNotEmpty()
  termId!: string;
}

/** The `.csv` twin of the class set — one row per learner. */
export class Sf9BatchCsvQueryDto {
  @IsString()
  @IsNotEmpty()
  sectionId!: string;

  @IsString()
  @IsNotEmpty()
  termId!: string;
}

/** Permanent record (SF10, Form 137) — every Basic Ed enrollment of a learner. */
export class Sf10QueryDto {
  @IsString()
  @IsNotEmpty()
  studentId!: string;
}

/** The `.csv` sibling of sf10. */
export class Sf10CsvQueryDto {
  @IsString()
  @IsNotEmpty()
  studentId!: string;
}

/** I4 remarks assistant — computed from the same live rows the SF9 prints. */
export class RemarksSuggestionQueryDto {
  @IsString()
  @IsNotEmpty()
  enrollmentId!: string;

  @IsString()
  @IsNotEmpty()
  termId!: string;
}

export class Sf5QueryDto {
  @IsString()
  @IsNotEmpty()
  sectionId!: string;

  @IsString()
  @IsNotEmpty()
  termId!: string;
}

export class Sf6QueryDto {
  /** Section grade-level label — e.g. 'G7', 'G11', '1st Year'. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  gradeLevel!: string;

  /** Optional level-type narrowing — a label may exist in more than one level type. */
  @IsOptional()
  @IsIn(LEVEL_TYPES)
  levelType?: AcademicLevelType;

  @IsString()
  @IsNotEmpty()
  termId!: string;
}

/** Honors sheet (DO 36 s. 2016) — one section, one academic year. */
export class HonorsQueryDto {
  @IsString()
  @IsNotEmpty()
  sectionId!: string;

  @IsString()
  @IsNotEmpty()
  academicYearId!: string;
}

/**
 * At-risk watchlist (Track C C-b) — one section, optional term-basis
 * override. The JSON route and its `.csv` twin share this dto/query pairing.
 */
export class AtRiskQueryDto {
  @IsString()
  @IsNotEmpty()
  sectionId!: string;

  /** Overrides the basis term; the honesty flag still computes from rows. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  termId?: string;
}
