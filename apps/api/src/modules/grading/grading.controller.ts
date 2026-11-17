import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { requireTenantCampusId } from '../../common/tenant-context';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import {
  CreateUnlockRequestDto,
  DecideUnlockRequestDto,
  ListReviewsQueryDto,
  ListUnlockRequestsQueryDto,
  LoadRefDto,
  MarkReviewedDto,
  SaveScoresDto,
  SheetQueryDto,
  SubjectGroupsQueryDto,
} from './grading.dto';
import { GradingService } from './grading.service';

const GRADE_READ: Role[] = [
  Role.SUPER_ADMIN,
  Role.CAMPUS_ADMIN,
  Role.REGISTRAR,
  Role.PRINCIPAL,
  Role.DEAN,
  Role.FACULTY,
];
/** Grade entry and the term lock belong to the teacher and the registrar. */
const GRADE_WRITE: Role[] = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR, Role.FACULTY];

/**
 * The per-action approval splits (C4). Reading and grading stay coarse; the
 * governance actions are narrowed so that, e.g., a REGISTRAR can review a
 * class record but cannot silently break a lock.
 */
/** Review + unlock-request decisions — the approvals surface (PRINCIPAL included). */
const GRADE_APPROVE: Role[] = [
  Role.SUPER_ADMIN,
  Role.CAMPUS_ADMIN,
  Role.REGISTRAR,
  Role.PRINCIPAL,
  Role.DEAN,
];
/**
 * Break-glass direct unlock. The ordinary route back into a locked record is
 * an APPROVED unlock request; direct unlocking is deliberately narrowed to the
 * two network/campus admin roles and every use is audited as break-glass.
 */
const GRADE_UNLOCK_BREAK_GLASS: Role[] = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN];
/**
 * Subject metadata (weight families / MAPEH grouping) — no grades ride on it,
 * so learners and parents may read the same catalog their schedules show.
 */
const GRADE_META_READ: Role[] = [...GRADE_READ, Role.STUDENT, Role.PARENT];

/**
 * M6/M7 grading — gradebook sheet, batch score entry, DepEd transmutation on
 * finalize, the review → lock state machine and unlock requests. Tenant-scoped
 * through withTenant(); a FACULTY caller is further limited to their own load
 * inside the service.
 */
@Controller('grading')
@UseGuards(JwtAuthGuard, RolesGuard)
export class GradingController {
  constructor(private readonly grading: GradingService) {}

  /** Gradebook sheet for one teaching load (its term defines the period). */
  @Get('sheet')
  @Roles(...GRADE_READ)
  sheet(@Query() query: SheetQueryDto, @Req() req: { user: AuthUser }) {
    return this.grading.sheet(requireTenantCampusId(), query.loadId, req.user);
  }

  /** Batch score entry — many learners × components in one save. */
  @Post('scores')
  @Roles(...GRADE_WRITE)
  saveScores(@Body() dto: SaveScoresDto, @Req() req: { user: AuthUser }) {
    return this.grading.saveScores(requireTenantCampusId(), dto, req.user);
  }

  /** Basic Ed: weighted WW/PT/QA → transmuted FINAL. College: equivalent/remark. */
  @Post('finalize')
  @Roles(...GRADE_WRITE)
  finalize(@Body() dto: LoadRefDto, @Req() req: { user: AuthUser }) {
    return this.grading.finalize(requireTenantCampusId(), dto.loadId, req.user);
  }

  /**
   * Freeze this term's grades for the load. The service refuses (409) unless
   * the class record has been REVIEWED by the principal/registrar.
   */
  @Post('lock')
  @Roles(...GRADE_WRITE)
  lock(@Body() dto: LoadRefDto, @Req() req: { user: AuthUser }) {
    return this.grading.lock(requireTenantCampusId(), dto.loadId, req.user);
  }

  /**
   * Break-glass direct unlock — SUPER_ADMIN / CAMPUS_ADMIN only. Teachers go
   * through POST /grading/unlock-requests instead.
   */
  @Post('unlock')
  @Roles(...GRADE_UNLOCK_BREAK_GLASS)
  unlock(@Body() dto: LoadRefDto, @Req() req: { user: AuthUser }) {
    return this.grading.unlock(requireTenantCampusId(), dto.loadId, req.user);
  }

  /** Principal/Registrar marks a finalized class record as reviewed (C3). */
  @Post('review/reviewed')
  @Roles(...GRADE_APPROVE)
  markReviewed(@Body() dto: MarkReviewedDto, @Req() req: { user: AuthUser }) {
    return this.grading.markReviewed(requireTenantCampusId(), dto, req.user);
  }

  /** Campus-wide class record review queue — the approvals page (C4). */
  @Get('reviews')
  @Roles(...GRADE_APPROVE)
  listReviews(@Query() query: ListReviewsQueryDto) {
    return this.grading.listReviews(requireTenantCampusId(), query);
  }

  /** Request an unlock of a locked class record (teacher → approvals queue). */
  @Post('unlock-requests')
  @Roles(...GRADE_WRITE)
  createUnlockRequest(@Body() dto: CreateUnlockRequestDto, @Req() req: { user: AuthUser }) {
    return this.grading.createUnlockRequest(requireTenantCampusId(), dto, req.user);
  }

  /**
   * Unlock-request queue. FACULTY callers see only their own requests (the
   * gradebook pending badge); other roles see the campus-wide queue.
   */
  @Get('unlock-requests')
  @Roles(...GRADE_READ)
  listUnlockRequests(@Query() query: ListUnlockRequestsQueryDto, @Req() req: { user: AuthUser }) {
    return this.grading.listUnlockRequests(requireTenantCampusId(), query, req.user);
  }

  /** APPROVED opens the record; DISMISSED keeps the lock (C3). */
  @Post('unlock-requests/:id/decide')
  @Roles(...GRADE_APPROVE)
  decideUnlockRequest(
    @Param('id') id: string,
    @Body() dto: DecideUnlockRequestDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.grading.decideUnlockRequest(requireTenantCampusId(), id, dto, req.user);
  }

  /**
   * DO 8 weight-family + MAPEH grouping map — subject metadata only (codes,
   * names, weight groups, parent/component links), no grades. The learner and
   * parent grade views and the SF9/SF10 print builders use it to collapse
   * MAPEH into one learning area whose grade is the parent FINAL.
   */
  @Get('subject-groups')
  @Roles(...GRADE_META_READ)
  subjectGroups(@Query() query: SubjectGroupsQueryDto) {
    const ids = query.subjectIds ? query.subjectIds.split(',') : undefined;
    return this.grading.subjectGroups(requireTenantCampusId(), ids);
  }
}
