import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class ListNotificationsQueryDto {
  /** Page size — the bell asks for 8, the full inbox page for 20. */
  @Type(() => Number)
  @Min(1)
  @Max(50)
  @IsOptional()
  limit?: number;

  @Type(() => Number)
  @Min(0)
  @IsOptional()
  offset?: number;

  /** Query params are strings; the service treats exactly 'true' as on. */
  @IsIn(['true', 'false'])
  @IsOptional()
  unreadOnly?: 'true' | 'false';
}

export class AnnounceDto {
  @IsString()
  @IsNotEmpty({ message: 'Please give the announcement a title.' })
  @MaxLength(200, { message: 'The title must be 200 characters or fewer.' })
  title!: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000, { message: 'The body must be 2000 characters or fewer.' })
  body?: string;

  /**
   * Optional in-app deep link. Relative routes only (the Notification.link
   * contract, e.g. /registrar/approvals) — never an absolute URL, which would
   * turn a school notification into an open-redirect vehicle.
   */
  @IsString()
  @IsOptional()
  @MaxLength(300, { message: 'The link must be 300 characters or fewer.' })
  @Matches(/^\/(?!\/)/, {
    message: 'Link must be a relative in-app route (e.g. /registrar/approvals).',
  })
  link?: string;
}

/* -------------------------------------------------------------------------- */
/* Outbound outreach (Track A, item #11 H2) — batches, templates, consent      */
/* -------------------------------------------------------------------------- */

/** Who a batch targets — campus ⊕ grade ⊕ section ⊕ explicit ids, ANDed. */
export class AudienceDto {
  @IsString()
  @IsOptional()
  @MaxLength(20, { message: 'The grade level must be 20 characters or fewer.' })
  gradeLevel?: string;

  @IsString()
  @IsOptional()
  sectionId?: string;

  @IsArray()
  @ArrayMaxSize(300, { message: 'List at most 300 students per batch.' })
  @IsString({ each: true })
  @IsOptional()
  studentIds?: string[];
}

/**
 * POST /notifications/batches — one authored outreach send. `body` may be
 * omitted when `templateKey` names an active template for every requested
 * channel; when both arrive, the explicit body wins. An empty `channels`
 * array is legal: the send is in-app only.
 */
export class CreateBatchDto {
  /** AUTOMATED is rejected by name — it is the system triggers' category. */
  @IsIn(['OPERATIONAL', 'ANNOUNCEMENT', 'EMERGENCY'], {
    message: 'Category must be OPERATIONAL, ANNOUNCEMENT or EMERGENCY.',
  })
  category!: 'OPERATIONAL' | 'ANNOUNCEMENT' | 'EMERGENCY';

  @IsArray()
  @IsIn(['SMS', 'EMAIL'], { each: true, message: 'Channels may only be SMS or EMAIL.' })
  @IsOptional()
  channels?: ('SMS' | 'EMAIL')[];

  @IsString()
  @IsOptional()
  @MaxLength(60, { message: 'The template key must be 60 characters or fewer.' })
  templateKey?: string;

  /** Email subject (rendered). Ignored for SMS rows. */
  @IsString()
  @IsOptional()
  @MaxLength(200, { message: 'The subject must be 200 characters or fewer.' })
  subject?: string;

  /** Explicit body — overrides the template body when both are present. */
  @IsString()
  @IsOptional()
  @MaxLength(2000, { message: 'The body must be 2000 characters or fewer.' })
  body?: string;

  @IsNotEmpty({ message: 'Tell the API who this batch is for (audience).' })
  @ValidateNested()
  @Type(() => AudienceDto)
  audience!: AudienceDto;

  @IsObject()
  @IsOptional()
  vars?: Record<string, string>;
}

export class ListBatchesQueryDto {
  @IsIn(['OPERATIONAL', 'ANNOUNCEMENT', 'EMERGENCY', 'AUTOMATED'])
  @IsOptional()
  category?: 'OPERATIONAL' | 'ANNOUNCEMENT' | 'EMERGENCY' | 'AUTOMATED';

  /** 1-based page of 50 — the Log list. */
  @Type(() => Number)
  @Min(1)
  @IsOptional()
  page?: number;
}

/** POST /notifications/templates — one campus template body per channel. */
export class CreateTemplateDto {
  /** Stable machine key, e.g. ABSENCE_ALERT — UPPER_SNAKE by convention. */
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{1,59}$/, {
    message: 'Key must be UPPER_SNAKE (letters, digits, underscore), max 60.',
  })
  key!: string;

  @IsString()
  @IsNotEmpty({ message: 'Please give the template a name.' })
  @MaxLength(120, { message: 'The name must be 120 characters or fewer.' })
  name!: string;

  @IsIn(['AUTOMATED', 'OPERATIONAL', 'ANNOUNCEMENT', 'EMERGENCY'])
  category!: 'AUTOMATED' | 'OPERATIONAL' | 'ANNOUNCEMENT' | 'EMERGENCY';

  @IsIn(['SMS', 'EMAIL'])
  channel!: 'SMS' | 'EMAIL';

  /** Email only. */
  @IsString()
  @IsOptional()
  @MaxLength(200, { message: 'The subject must be 200 characters or fewer.' })
  subject?: string;

  @IsString()
  @IsNotEmpty({ message: 'Please write the template body.' })
  @MaxLength(2000, { message: 'The body must be 2000 characters or fewer.' })
  body!: string;
}

/** PATCH /notifications/templates/:id — subject/body/active only. */
export class UpdateTemplateDto {
  @IsString()
  @IsOptional()
  @MaxLength(200, { message: 'The subject must be 200 characters or fewer.' })
  subject?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000, { message: 'The body must be 2000 characters or fewer.' })
  body?: string;

  @IsBoolean()
  @IsOptional()
  active?: boolean;
}

/**
 * PATCH /notifications/consent/:guardianId (staff) — per-channel DPA opt-out
 * flags. Only the provided flags move; any change stamps consentUpdatedAt/By.
 */
export class UpdateConsentDto {
  @IsBoolean()
  @IsOptional()
  smsConsent?: boolean;

  @IsBoolean()
  @IsOptional()
  emailConsent?: boolean;
}
