import { Type } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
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

/** Firebase Installation ID supplied by the browser's FCM SDK. */
export class PushInstallationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  @Matches(/^[A-Za-z0-9_-]{22,128}$/, {
    message: 'The Firebase installation ID has an invalid format.',
  })
  fid!: string;
}
