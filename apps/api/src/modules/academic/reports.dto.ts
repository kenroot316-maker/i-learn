import { AcademicLevelType } from '@prisma/client';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { LEVEL_TYPES } from './academic.dto';

/**
 * Query DTOs for the DepEd report forms (Report card SF9 single + class set,
 * Permanent record SF10, Promotion report SF5, Promotion summary SF6), the
 * I4 remarks suggestion, and the Track C C-b at-risk watchlist. Global
 * ValidationPipe runs with `whitelist: true`, so EVERY accepted field must
 * carry a decorator — an undecorated field is silently stripped before the
 * handler runs.
 */

export class Sf9QueryDto {
  /** Term (quarter/semester) the card reports on. */
  @IsString()
  @IsNotEmpty()
  termId!: string;
}
