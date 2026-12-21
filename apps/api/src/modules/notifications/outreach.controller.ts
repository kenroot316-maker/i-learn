import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { requireTenantCampusId } from '../../common/tenant-context';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import {
  CreateBatchDto,
  CreateTemplateDto,
  ListBatchesQueryDto,
  UpdateConsentDto,
  UpdateTemplateDto,
} from './notifications.dto';
import { OutreachService } from './outreach.service';

/**
 * Who may compose/send outreach at all (Track A — research doc §4). The
 * per-category rules (EMERGENCY privileged, the finance role OPERATIONAL-only)
 * live in outreach.rules.ts's assertCanSend matrix and are unit-tested there;
 * the guard here is the coarse outer ring. The research spec's FINANCE_OFFICER
 * is this system's ACCOUNTING role (the finance desk operator).
 */
const OUTREACH_SENDERS: Role[] = [
  Role.SUPER_ADMIN,
  Role.CAMPUS_ADMIN,
  Role.REGISTRAR,
  Role.ACCOUNTING,
];

/** Who may write templates: the approver-of-record roles only. */
const TEMPLATE_WRITERS: Role[] = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN];

/** Who may flip a guardian's consent flags on the staff side. */
const CONSENT_WRITERS: Role[] = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR];

/** "Any staff" for the providers/preview reads — every role except the family ones. */
const STAFF_ROLES: Role[] = Object.values(Role).filter(
  (role) => role !== Role.STUDENT && role !== Role.PARENT,
);

/**
 * The outbound outreach routes (Track A, item #11 H2), mounted beside the
 * inbox controller on the same /v1/notifications path. Route shapes here are
 * two-segment literals (`templates`, `batches`, `providers`,
 * `audience-preview`) or three-segment PATCHes (`consent/:guardianId`); the
 * inbox controller's only parameterized route is POST /:id/read (three
 * segments), so nothing can shadow anything.
 *
 * Reads and writes run inside withTenant per requireTenantCampusId(); the
 * assertCanSend matrix (outreach.rules.ts) enforces the per-category rings
 * beyond these coarse guards, and every mutation audits after commit — the
 * same ordering TasksModule documents (the audit row describes something that
 * definitely happened).
 */
@Controller('notifications')
@UseGuards(JwtAuthGuard, RolesGuard)
export class OutreachController {
  constructor(private readonly outreach: OutreachService) {}

  /* ------------------------------- templates -------------------------------- */

  @Get('templates')
  @Roles(...OUTREACH_SENDERS)
  listTemplates() {
    return this.outreach.listTemplates(requireTenantCampusId());
  }

  @Post('templates')
  @Roles(...TEMPLATE_WRITERS)
  createTemplate(@Body() dto: CreateTemplateDto, @Req() req: { user: AuthUser }) {
    return this.outreach.createTemplate(requireTenantCampusId(), dto, req.user);
  }

  @Patch('templates/:id')
  @Roles(...TEMPLATE_WRITERS)
  updateTemplate(
    @Param('id') id: string,
    @Body() dto: UpdateTemplateDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.outreach.updateTemplate(requireTenantCampusId(), id, dto, req.user);
  }

  /* -------------------------------- batches --------------------------------- */

  /** The outreach Log — latest 50 batches per page, newest first. */
  @Get('batches')
  @Roles(...OUTREACH_SENDERS)
  listBatches(@Query() query: ListBatchesQueryDto) {
    return this.outreach.listBatches(requireTenantCampusId(), {
      category: query.category,
      page: query.page,
    });
  }

  /** One batch with its first 200 delivery-log rows (recipients masked). */
  @Get('batches/:id')
  @Roles(...OUTREACH_SENDERS)
  getBatch(@Param('id') id: string) {
    return this.outreach.getBatch(requireTenantCampusId(), id);
  }

  /**
   * Compose + send one batch. Category rules beyond the coarse ring here are
   * enforced in the service (assertCanSend): EMERGENCY is CAMPUS_ADMIN+,
   * REGISTRAR cannot send EMERGENCY, ACCOUNTING (the finance role) is
   * OPERATIONAL-only.
   */
  @Post('batches')
  @Roles(...OUTREACH_SENDERS)
  createBatch(@Body() dto: CreateBatchDto, @Req() req: { user: AuthUser }) {
    return this.outreach.createBatch(requireTenantCampusId(), dto, req.user);
  }

  /** Resend whatever is still QUEUED on a batch — same ring as composing. */
  @Post('batches/:id/flush')
  @Roles(...OUTREACH_SENDERS)
  flushBatch(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.outreach.flushBatch(requireTenantCampusId(), id, req.user);
  }

  /* -------------------------------- consent --------------------------------- */

  /** Staff-side per-channel consent flip (DPA opt-out honored + recorded). */
  @Patch('consent/:guardianId')
  @Roles(...CONSENT_WRITERS)
  updateConsent(
    @Param('guardianId') guardianId: string,
    @Body() dto: UpdateConsentDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.outreach.updateConsent(requireTenantCampusId(), guardianId, dto, req.user);
  }

  /* ------------------------------- providers -------------------------------- */

  /** Reach estimate for the compose screen — no rows written. */
  @Get('audience-preview')
  @Roles(...STAFF_ROLES)
  audiencePreview(
    @Query('gradeLevel') gradeLevel: string | undefined,
    @Query('sectionId') sectionId: string | undefined,
    @Query('studentIds') studentIds: string | undefined,
  ) {
    return this.outreach.audiencePreview(requireTenantCampusId(), {
      gradeLevel: gradeLevel || undefined,
      sectionId: sectionId || undefined,
      studentIds: studentIds
        ? studentIds.split(',').map((id) => id.trim()).filter(Boolean)
        : undefined,
    });
  }

  /** Which adapter is live per channel — the honest banner's data. */
  @Get('providers')
  @Roles(...STAFF_ROLES)
  providers() {
    return this.outreach.providers();
  }
}
