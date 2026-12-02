import { StudentTransferStatus } from '@prisma/client';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

/** Request fields are deliberately identifiers and a minimal reason only. */
export class CreateStudentTransferDto {
  @IsString()
  @IsNotEmpty()
  destinationCampusId!: string;

  @IsString()
  @IsNotEmpty()
  studentId!: string;

  @IsString()
  @IsNotEmpty()
  sourceEnrollmentId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;

  /** Date-only value in the school's local calendar (YYYY-MM-DD). */
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveDate!: string;

  /** Client-generated stable key; retrying the same request is idempotent. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  idempotencyKey!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  requestNote?: string;
}

export class TransferDecisionNoteDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  decisionNote!: string;
}

export class AcceptStudentTransferDto extends TransferDecisionNoteDto {
  @IsString()
  @IsNotEmpty()
  targetAcademicYearId!: string;

  @IsString()
  @IsNotEmpty()
  targetSectionId!: string;
}

export class AcknowledgeStudentTransferDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  acknowledgementNote?: string;
}

export class CancelStudentTransferDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class ListStudentTransfersDto {
  @IsOptional()
  @IsEnum(StudentTransferStatus)
  status?: StudentTransferStatus;
}
