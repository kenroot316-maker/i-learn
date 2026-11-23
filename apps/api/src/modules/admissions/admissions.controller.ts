import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { requireTenantCampusId } from '../../common/tenant-context';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import {
  CreateRequirementDto,
  CreateWindowDto,
  DecisionDto,
  DocumentStatusDto,
  ListApplicationsDto,
  ReopenDto,
  UpdateRequirementDto,
  UpdateWindowDto,
} from './admissions.dto';
import { AdmissionsService } from './admissions.service';

/** Who may read the desk: the campus's academic leadership + network admin. */
const ADMISSIONS_READ: Role[] = [
  Role.SUPER_ADMIN,
  Role.CAMPUS_ADMIN,
  Role.REGISTRAR,
  Role.PRINCIPAL,
  Role.DEAN,
];
/** Deciding on a family's application is a registrar act — leadership is read-only. */
const ADMISSIONS_WRITE: Role[] = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR];

/**
 * The registrar review desk behind the applicant portal: intake windows and the
 * campus admission code, the application queue, the review desk, the decision
 * that provisions a learner, the checklist CONFIG the public form is generated
 * from (Grok H7), and the per-document verdicts only the desk may give.
 * Tenant-scoped through withTenant() — see apps/api/src/common/with-tenant.ts.
 */
@Controller('admissions')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AdmissionsController {
  constructor(private readonly admissions: AdmissionsService) {}

  /** Intake windows + the campus admission code the banner displays. */
  @Get('windows')
  @Roles(...ADMISSIONS_READ)
  windows() {
    return this.admissions.windows(requireTenantCampusId());
  }

  /** Create an intake window for this campus. */
  @Post('windows')
  @Roles(...ADMISSIONS_WRITE)
  createWindow(@Body() dto: CreateWindowDto, @Req() req: { user: AuthUser }) {
    return this.admissions.createWindow(requireTenantCampusId(), dto, req.user);
  }

  /** Update dates, capacity, academic-year link, checklist scope, or lifecycle. */
  @Patch('windows/:id')
  @Roles(...ADMISSIONS_WRITE)
  updateWindow(@Param('id') id: string, @Body() dto: UpdateWindowDto, @Req() req: { user: AuthUser }) {
    return this.admissions.updateWindow(requireTenantCampusId(), id, dto, req.user);
  }

  /** The application queue — filter, search, page. */
  @Get('applications')
  @Roles(...ADMISSIONS_READ)
  list(@Query() query: ListApplicationsDto) {
    return this.admissions.listApplications(requireTenantCampusId(), query);
  }

  /** The review desk: one application whole. */
  @Get('applications/:id')
  @Roles(...ADMISSIONS_READ)
  detail(@Param('id') id: string) {
    return this.admissions.detail(requireTenantCampusId(), id);
  }

  /** ACCEPT / WAITLIST / REJECT / REQUEST_DOCS. */
  @Post('applications/:id/decision')
  @Roles(...ADMISSIONS_WRITE)
  decide(@Param('id') id: string, @Body() dto: DecisionDto, @Req() req: { user: AuthUser }) {
    return this.admissions.decide(requireTenantCampusId(), id, dto, req.user);
  }

  /** Put a decided application back into the queue. */
  @Post('applications/:id/reopen')
  @Roles(...ADMISSIONS_WRITE)
  reopen(@Param('id') id: string, @Body() dto: ReopenDto, @Req() req: { user: AuthUser }) {
    return this.admissions.reopen(requireTenantCampusId(), id, dto, req.user);
  }

  /** Retire the poster code and mint a new one. */
  @Post('campus-code/rotate')
  @HttpCode(200)
  @Roles(...ADMISSIONS_WRITE)
  rotateCampusCode(@Req() req: { user: AuthUser }) {
    return this.admissions.rotateCampusCode(requireTenantCampusId(), req.user);
  }

  /* ------------------- checklist config (Grok H7) -------------------------- */

  /** The configured checklist of one window, in display order. */
  @Get('windows/:windowId/requirements')
  @Roles(...ADMISSIONS_READ)
  listRequirements(@Param('windowId') windowId: string) {
    return this.admissions.listRequirements(requireTenantCampusId(), windowId);
  }

  /** Add one checklist line. The window rides the route, never the body. */
  @Post('windows/:windowId/requirements')
  @Roles(...ADMISSIONS_WRITE)
  createRequirement(
    @Param('windowId') windowId: string,
    @Body() dto: CreateRequirementDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.admissions.createRequirement(requireTenantCampusId(), windowId, dto, req.user);
  }

  /** Edit one checklist line (partial). */
  @Patch('requirements/:id')
  @Roles(...ADMISSIONS_WRITE)
  updateRequirement(
    @Param('id') id: string,
    @Body() dto: UpdateRequirementDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.admissions.updateRequirement(requireTenantCampusId(), id, dto, req.user);
  }

  /** Remove one checklist line — refused with a 409 once documents attach. */
  @Delete('requirements/:id')
  @Roles(...ADMISSIONS_WRITE)
  deleteRequirement(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.admissions.deleteRequirement(requireTenantCampusId(), id, req.user);
  }

  /* ---------------------- document verdicts (Grok H7) ---------------------- */

  /**
   * The per-document verdict: mark received (UPLOADED), REJECT with a note the
   * family sees verbatim, WAIVE, or reset to EXPECTED. Legal transitions are
   * enforced in the service (canSetDocumentStatus) and audited as
   * `admissions.document_marked` with a before/after pair.
   */
  @Post('applications/:id/documents/:documentId/status')
  @Roles(...ADMISSIONS_WRITE)
  setDocumentStatus(
    @Param('id') id: string,
    @Param('documentId') documentId: string,
    @Body() dto: DocumentStatusDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.admissions.setDocumentStatus(
      requireTenantCampusId(),
      id,
      documentId,
      dto,
      req.user,
    );
  }
}
