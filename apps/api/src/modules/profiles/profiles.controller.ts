import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ProfilesService } from './profiles.service';

/** Roles that may open someone else's profile page. */
const PROFILE_READERS: readonly Role[] = [
  Role.SUPER_ADMIN,
  Role.HR_OFFICER,
  Role.CAMPUS_ADMIN,
  Role.REGISTRAR,
  Role.PRINCIPAL,
  Role.DEAN,
  Role.FACULTY,
  // Parents are admitted by the guard so the service can narrow them to their
  // own children; without this the service check would never be reached.
  Role.PARENT,
];

const OFFICIAL_EDITOR_ROLES: readonly Role[] = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR];

const SEX_VALUES = ['MALE', 'FEMALE'] as const;

/** Clears a nullable field when the client explicitly sends null. */
const nullable = ({ value }: { value: unknown }) => (value === null ? null : value);

/**
 * The self-service edit. Note what is absent: firstName, lastName, birthDate,
 * sex and lrn. Those are the registrar's, and there is deliberately no route
 * through this DTO to reach them.
 */
export class UpdateSelfProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  address?: string;

  /** Pass null to remove the photo. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  photoAssetId?: string | null;
}

/** The registrar's edit — the full official identity block. */
export class UpdateOfficialProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  firstName?: string;

  @IsOptional()
  @Transform(nullable)
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(80)
  middleName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  lastName?: string;

  @IsOptional()
  @Transform(nullable)
  @ValidateIf((_o, v) => v !== null)
  @IsIn(SEX_VALUES as unknown as string[])
  sex?: string | null;

  /** `YYYY-MM-DD`. */
  @IsOptional()
  @Transform(nullable)
  @ValidateIf((_o, v) => v !== null)
  @IsISO8601()
  birthDate?: string | null;

  @IsOptional()
  @Transform(nullable)
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(400)
  address?: string | null;

  /** Student only. Fixed at admission (DepEd); correctable, with a 409 on clash. */
  @IsOptional()
  @Transform(nullable)
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(20)
  lrn?: string | null;

  @IsOptional()
  @Transform(nullable)
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  photoAssetId?: string | null;
}

/**
 * Profiles.
 *
 * One page serves every role: GET /profiles/me answers with the caller's own
 * shape, and `officialEditable` tells the UI whether to offer pen icons. Student
 * records stay registrar-controlled; everyone may set their own photo.
 */
@Controller('profiles')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ProfilesController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get('me')
  me(@Req() req: { user: AuthUser }) {
    return this.profiles.findSelf(req.user);
  }

  @Patch('me')
  updateMe(@Body() dto: UpdateSelfProfileDto, @Req() req: { user: AuthUser }) {
    return this.profiles.updateSelf(req.user, dto);
  }

  @Get(':personId')
  @Roles(...PROFILE_READERS)
  person(@Param('personId') personId: string, @Req() req: { user: AuthUser }) {
    return this.profiles.findPerson(personId, req.user);
  }

  @Patch(':personId')
  @Roles(...OFFICIAL_EDITOR_ROLES)
  updatePerson(
    @Param('personId') personId: string,
    @Body() dto: UpdateOfficialProfileDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.profiles.updatePerson(personId, req.user, dto);
  }
}
