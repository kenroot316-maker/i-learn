import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ElectionKind, OfficerRole, PositionScope } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { requireTenantCampusId } from '../../common/tenant-context';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { ElectionsService, REACTION_EMOJIS } from './elections.service';

/* -------------------------------------------------------------------------- */
/* DTOs                                                                       */
/* -------------------------------------------------------------------------- */

const KINDS = Object.values(ElectionKind) as string[];
const SCOPES = Object.values(PositionScope) as string[];
const OFFICER_ROLES = Object.values(OfficerRole) as string[];
const VISIBILITY = ['LIVE', 'AFTER_CLOSE'];
/** The eligibility buckets the roll builder sources from. */
const ELIGIBLE_ROLES = ['STUDENT', 'FACULTY', 'PARENT'];

export class CreateElectionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @IsOptional()
  @IsIn(KINDS)
  kind?: ElectionKind;

  @IsOptional()
  @IsString()
  bannerAssetId?: string;

  @IsISO8601()
  startsAt!: string;

  @IsISO8601()
  endsAt!: string;

  @IsOptional()
  @IsIn(VISIBILITY)
  resultsVisibility?: string;

  @IsOptional()
  @IsArray()
  @IsIn(ELIGIBLE_ROLES, { each: true })
  eligibleRoles?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  eligibleLevelTypes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  eligibleGradeLevels?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  eligiblePrograms?: string[];
}

/**
 * Declared field-by-field rather than via PartialType, so the whitelist the
 * global ValidationPipe enforces is visible in this file. Every field optional:
 * PATCH is a merge, and an absent field means "leave it", not "clear it".
 */
export class UpdateElectionDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @IsOptional()
  @IsIn(KINDS)
  kind?: ElectionKind;

  @IsOptional()
  @IsString()
  bannerAssetId?: string;

  @IsOptional()
  @IsISO8601()
  startsAt?: string;

  @IsOptional()
  @IsISO8601()
  endsAt?: string;

  @IsOptional()
  @IsIn(VISIBILITY)
  resultsVisibility?: string;

  @IsOptional()
  @IsArray()
  @IsIn(ELIGIBLE_ROLES, { each: true })
  eligibleRoles?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  eligibleLevelTypes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  eligibleGradeLevels?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  eligiblePrograms?: string[];
}

export class CreatePositionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsIn(SCOPES)
  scope?: PositionScope;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999)
  order?: number;

  /**
   * How many candidates one ballot may pick for this position. 1 = the usual
   * "vote for one"; >1 covers a council elected as a block.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxSelections?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  levelType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  gradeLevel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  program?: string;
}

export class UpdatePositionDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsIn(SCOPES)
  scope?: PositionScope;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999)
  order?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxSelections?: number;

  /**
   * Nested in `null` so a scope label can be removed. The service stores these
   * as "" rather than NULL — see the nullable-unique note on ElectionPosition.
   */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  levelType?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  gradeLevel?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  program?: string | null;
}

export class CreateCandidateDto {
  @IsString()
  @IsNotEmpty()
  positionId!: string;

  /** Exactly one of personId / userId — the service rejects both or neither. */
  @IsOptional()
  @IsString()
  personId?: string;

  @IsOptional()
  @IsString()
  userId?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  displayName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  party?: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  slogan?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  bio?: string;

  @IsOptional()
  @IsString()
  photoAssetId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999)
  order?: number;
}

export class UpdateCandidateDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  displayName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  party?: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  slogan?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  bio?: string;

  @IsOptional()
  @IsString()
  photoAssetId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999)
  order?: number;

  /** ACTIVE | WITHDRAWN | DISQUALIFIED. Withdrawn names stay on the ballot history. */
  @IsOptional()
  @IsIn(['ACTIVE', 'WITHDRAWN', 'DISQUALIFIED'])
  status?: string;
}

export class AddOfficerDto {
  @IsString()
  @IsNotEmpty()
  userId!: string;

  @IsOptional()
  @IsIn(OFFICER_ROLES)
  role?: OfficerRole;
}

class BallotSelectionDto {
  @IsString()
  @IsNotEmpty()
  positionId!: string;

  /**
   * May be empty — that is an abstention for the position, which is recorded and
   * counted as a blank rather than rejected. See validateSelections().
   */
  @IsArray()
  @IsString({ each: true })
  candidateIds!: string[];
}

export class CastBallotDto {
  @IsArray()
  // A ballot can never legitimately be huge; the cap stops a payload that would
  // make the validator do unbounded work.
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => BallotSelectionDto)
  selections!: BallotSelectionDto[];
}

export class VerifyBallotDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  receipt!: string;
}

export class ReactDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  emoji!: string;
}

/** Unused by a handler but exported: keeps the allow-list discoverable. */
export const REACTION_ALLOW_LIST = REACTION_EMOJIS;

/* -------------------------------------------------------------------------- */
/* Controller                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Elections (M16).
 *
 * **These routes declare no `@Roles()` on purpose, and this is not an omission.**
 * The real rule is two-layered — "may this person administer *this* election?"
 * depends on a row (ElectionOfficer) that static route metadata cannot read — so
 * every mutating handler authorises inside the service, inside the tenant
 * transaction, exactly where `resolveScope()` already does this job for
 * attendance and grading. A `@Roles(...)` list here would be a second, weaker
 * guess at the same question, and a wrong one would either lock out a
 * legitimately appointed officer or wave through a bypass. The two powers that
 * are genuinely campus-level rather than per-election (creating an election,
 * appointing officers) are enforced in the service too.
 *
 * The feature gate (`assertFeatureEnabled`) is likewise first-in-service, so a
 * campus that did not buy elections gets 403 from every route here including
 * the reads.
 *
 * **Route order matters.** `admin`, `mine` and the rest of the static paths are
 * declared BEFORE `:id`, because Nest matches in declaration order and
 * `GET /elections/:id` would otherwise swallow `GET /elections/admin`.
 */
@Controller('elections')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ElectionsController {
  constructor(private readonly elections: ElectionsService) {}

  /* ----------------------------- static paths ----------------------------- */

  /** Elections this caller may vote in, or has already voted in. */
  @Get('mine')
  mine(@Req() req: { user: AuthUser }) {
    return this.elections.listMine(req.user, requireTenantCampusId());
  }

  /**
   * Elections this caller administers — as a campus administrator, or as an
   * officer of that election. Any authenticated caller may ask; a student gets
   * an empty array rather than a 403, because "which elections do I administer"
   * has an empty answer for them and a 403 would only confirm the list exists.
   */
  @Get('admin')
  adminList(@Req() req: { user: AuthUser }) {
    return this.elections.listAdmin(req.user, requireTenantCampusId());
  }

  @Post()
  create(@Body() dto: CreateElectionDto, @Req() req: { user: AuthUser }) {
    return this.elections.create(req.user, requireTenantCampusId(), dto);
  }

  /* ------------------------------- per-election --------------------------- */

  /** The branded public page: description, imagery, positions, no results. */
  @Get(':id')
  get(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.elections.getPublic(req.user, requireTenantCampusId(), id);
  }

  @Get(':id/admin')
  adminDetail(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.elections.getAdmin(req.user, requireTenantCampusId(), id);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateElectionDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.elections.update(req.user, requireTenantCampusId(), id, dto);
  }

  /* ---- positions ---- */

  @Post(':id/positions')
  addPosition(
    @Param('id') id: string,
    @Body() dto: CreatePositionDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.elections.addPosition(req.user, requireTenantCampusId(), id, dto);
  }

  @Patch(':id/positions/:positionId')
  updatePosition(
    @Param('id') id: string,
    @Param('positionId') positionId: string,
    @Body() dto: UpdatePositionDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.elections.updatePosition(req.user, requireTenantCampusId(), id, positionId, dto);
  }

  @Delete(':id/positions/:positionId')
  deletePosition(
    @Param('id') id: string,
    @Param('positionId') positionId: string,
    @Req() req: { user: AuthUser },
  ) {
    return this.elections.deletePosition(req.user, requireTenantCampusId(), id, positionId);
  }

  /* ---- candidates ---- */

  @Post(':id/candidates')
  addCandidate(
    @Param('id') id: string,
    @Body() dto: CreateCandidateDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.elections.addCandidate(req.user, requireTenantCampusId(), id, dto);
  }

  @Patch(':id/candidates/:candidateId')
  updateCandidate(
    @Param('id') id: string,
    @Param('candidateId') candidateId: string,
    @Body() dto: UpdateCandidateDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.elections.updateCandidate(
      req.user,
      requireTenantCampusId(),
      id,
      candidateId,
      dto,
    );
  }

  @Delete(':id/candidates/:candidateId')
  deleteCandidate(
    @Param('id') id: string,
    @Param('candidateId') candidateId: string,
    @Req() req: { user: AuthUser },
  ) {
    return this.elections.deleteCandidate(req.user, requireTenantCampusId(), id, candidateId);
  }

  /* ---- officers ---- */

  @Post(':id/officers')
  addOfficer(
    @Param('id') id: string,
    @Body() dto: AddOfficerDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.elections.addOfficer(req.user, requireTenantCampusId(), id, dto);
  }

  @Delete(':id/officers/:officerId')
  removeOfficer(
    @Param('id') id: string,
    @Param('officerId') officerId: string,
    @Req() req: { user: AuthUser },
  ) {
    return this.elections.removeOfficer(req.user, requireTenantCampusId(), id, officerId);
  }

  /* ---- roll and lifecycle ---- */

  /** Who would be on the roll — a preview before `open` seals it. */
  @Get(':id/roll')
  roll(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.elections.previewRoll(req.user, requireTenantCampusId(), id);
  }

  @Post(':id/open')
  open(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.elections.open(req.user, requireTenantCampusId(), id);
  }

  @Post(':id/close')
  close(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.elections.close(req.user, requireTenantCampusId(), id);
  }

  @Post(':id/publish')
  publish(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.elections.publish(req.user, requireTenantCampusId(), id);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.elections.cancel(req.user, requireTenantCampusId(), id);
  }

  /** The officer's checklist: consistency, the hash recipe, and the residual risk. */
  @Get(':id/audit')
  audit(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.elections.auditTrail(req.user, requireTenantCampusId(), id);
  }

  /* ---- the voter's path ---- */

  /** Positions and candidates. Deliberately carries no results. */
  @Get(':id/ballot')
  ballot(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.elections.getBallot(req.user, requireTenantCampusId(), id);
  }

  /**
   * Cast. Returns the one-time receipt in the response body and nowhere else —
   * it is never stored, never logged, and never audited.
   */
  @Post(':id/vote')
  vote(
    @Param('id') id: string,
    @Body() dto: CastBallotDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.elections.cast(req.user, requireTenantCampusId(), id, dto.selections);
  }

  /** Confirm a ballot is in the count, from the receipt alone. */
  @Post(':id/verify')
  verify(
    @Param('id') id: string,
    @Body() dto: VerifyBallotDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.elections.verify(req.user, requireTenantCampusId(), id, dto.receipt);
  }

  /* ---- live, results, chain ---- */

  @Get(':id/live')
  live(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.elections.live(req.user, requireTenantCampusId(), id);
  }

  @Get(':id/results')
  results(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.elections.results(req.user, requireTenantCampusId(), id);
  }

  /** The full chain, recomputed server-side and compared against the seal. */
  @Get(':id/chain')
  chain(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.elections.chain(req.user, requireTenantCampusId(), id);
  }

  @Post(':id/reactions')
  react(@Param('id') id: string, @Body() dto: ReactDto, @Req() req: { user: AuthUser }) {
    return this.elections.react(req.user, requireTenantCampusId(), id, dto.emoji);
  }
}
