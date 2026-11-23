import { AttendanceStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * DTOs for the attendance module. `whitelist: true` is on globally, so every
 * accepted field carries a decorator (an undecorated body field is dropped
 * silently and would save as null).
 */

export const ATTENDANCE_STATUSES = Object.values(AttendanceStatus);
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Manila wall-clock time, e.g. "07:30". */
export const HHMM_PATTERN = /^(?:[01]?\d|2[0-3]):[0-5]\d$/;

/** Attendance is taken either for a subject load or for a homeroom section. */
export class AttendanceScopeDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  loadId?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  sectionId?: string;
}

export class RosterQueryDto extends AttendanceScopeDto {
  /** Defaults to today (server clock). */
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DATE_PATTERN, { message: 'date must be YYYY-MM-DD' })
  date?: string;
}

export class SummaryQueryDto extends AttendanceScopeDto {
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DATE_PATTERN, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DATE_PATTERN, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}

export class AttendanceRowDto {
  @IsString()
  @IsNotEmpty()
  enrollmentId!: string;

  @IsIn(ATTENDANCE_STATUSES)
  status!: AttendanceStatus;

  @IsOptional()
  @IsString()
  @MaxLength(140)
  note?: string;
}

/** One save of a whole class for one date — the faculty grading sheet. */
export class MarkAttendanceDto extends AttendanceScopeDto {
  @IsDateString({ strict: true })
  @Matches(DATE_PATTERN, { message: 'date must be YYYY-MM-DD' })
  date!: string;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => AttendanceRowDto)
  records!: AttendanceRowDto[];
}

export class Sf2QueryDto {
  @IsString()
  @IsNotEmpty()
  sectionId!: string;

  @Matches(MONTH_PATTERN, { message: 'month must be YYYY-MM' })
  month!: string;
}

/* ------------------------- Phase 2 — sessions & scans ------------------------ */

/**
 * Open a roll-call window. Same scope rules as the manual sheet (a teacher may
 * only open their own class), so this extends AttendanceScopeDto rather than
 * inventing a parallel shape.
 */
export class OpenSessionDto extends AttendanceScopeDto {
  /** Defaults to today on the server clock. */
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DATE_PATTERN, { message: 'date must be YYYY-MM-DD' })
  date?: string;

  /** How late a scan may be and still count PRESENT. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(240)
  graceMinutes?: number;

  /**
   * The window scans are judged against, as Manila wall-clock times. Left out,
   * it is derived from the timetable rows meeting that weekday. A homeroom
   * section has no timetable at all, so for homeroom this is the only way to
   * say when the bell is — and without it, nothing can be late.
   */
  @IsOptional()
  @Matches(HHMM_PATTERN, { message: 'startsAt must be HH:MM' })
  startsAt?: string;

  @IsOptional()
  @Matches(HHMM_PATTERN, { message: 'endsAt must be HH:MM' })
  endsAt?: string;
}

export const SCAN_KINDS = ['IN', 'OUT'] as const;

/**
 * One read of an ID at a station. A USB scanner is keyboard-wedge — it *types*
 * its value — so `idValue` is whatever the device produced, and the camera
 * backup posts the identical string to this identical endpoint. One code path,
 * two input devices.
 */
export class ScanDto {
  @IsString()
  @IsNotEmpty()
  sessionId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  idValue!: string;

  @IsIn(SCAN_KINDS)
  kind!: 'IN' | 'OUT';

  /** Free-text station name, e.g. "Gate 2 tablet". */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  deviceLabel?: string;
}

/**
 * A staff member at a gate. There is no session to judge against, so the
 * caller's own `workSchedule` supplies the window; `idValue` is optional
 * because a signed-in staff member tapping their own badge need not repeat it.
 */
export class StaffScanDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  idValue?: string;

  @IsIn(SCAN_KINDS)
  kind!: 'IN' | 'OUT';

  @IsOptional()
  @IsString()
  @MaxLength(60)
  deviceLabel?: string;
}

export class SessionQueryDto {
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DATE_PATTERN, { message: 'date must be YYYY-MM-DD' })
  date?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  sectionId?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  loadId?: string;
}

export class ScanLogQueryDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  sessionId?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DATE_PATTERN, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DATE_PATTERN, { message: 'to must be YYYY-MM-DD' })
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}
