import { ExcuseStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Date-only wire format — the same YYYY-MM-DD the attendance sheet speaks. */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Query-string booleans arrive as 'true'/'false' strings (same as academic.dto). */
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class CreateExcuseDto {
  @IsString()
  @IsNotEmpty()
  studentId!: string;

  @IsString()
  @IsNotEmpty()
  date!: string;

  @IsString()
  @IsNotEmpty({ message: 'Please tell the school why your child was absent.' })
  @MaxLength(1000, { message: 'The reason must be 1000 characters or fewer.' })
  reason!: string;

  /** Coarse shape check here; the service parses/normalizes through dayOf(). */
  isValidDate(): boolean {
    return DATE_PATTERN.test(this.date);
  }
}

export class DecideExcuseDto {
  @IsIn(['APPROVED', 'REJECTED'], { message: 'Decision must be APPROVED or REJECTED.' })
  status!: 'APPROVED' | 'REJECTED';

  @IsString()
  @IsOptional()
  @MaxLength(1000, { message: 'The decision note must be 1000 characters or fewer.' })
  decisionNote?: string;
}

export class ListExcusesQueryDto {
  @IsIn(['PENDING', 'APPROVED', 'REJECTED'], { message: 'Unknown excuse status filter.' })
  @IsOptional()
  status?: ExcuseStatus;

  @IsString()
  @IsOptional()
  studentId?: string;

  /** true = only retroactive (past-day) letters; false = only same-day ones. */
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  backfilled?: boolean;

  @Type(() => Number)
  @Min(1)
  @Max(200)
  @IsOptional()
  limit?: number;
}
