import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { Response } from 'express';
import { requireTenantCampusId } from '../../common/tenant-context';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import {
  CreateAcademicAnnouncementDto,
  CreateLoadDto,
  CreateSectionDto,
  CreateSubjectDto,
  CreateTermDto,
  CreateYearDto,
  ListLoadsDto,
  ListSectionsDto,
  ListSubjectsDto,
  OverviewQueryDto,
  UpdateLoadDto,
  UpdateSectionDto,
} from './academic.dto';
import { AcademicService } from './academic.service';
import { CampusPulseService } from './campus-pulse';

/** Registrar + read-only academic leadership (PRINCIPAL / DEAN) + faculty. */
const ACADEMIC_READ: Role[] = [
  Role.SUPER_ADMIN,
  Role.CAMPUS_ADMIN,
  Role.REGISTRAR,
  Role.PRINCIPAL,
  Role.DEAN,
  Role.FACULTY,
];
/** Academic setup is written by the Registrar — PRINCIPAL/DEAN are read-only. */
const ACADEMIC_WRITE: Role[] = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR];

/**
 * M5/M6/M7 academic setup (Registrar portal). Tenant-scoped through
 * withTenant() — see apps/api/src/common/with-tenant.ts.
 */
@Controller('academic')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AcademicController {
  constructor(
    private readonly academic: AcademicService,
    private readonly pulse: CampusPulseService,
  ) {}

  /** Registrar overview: enrollment counts per level + attendance for a day. */
  @Get('overview')
  @Roles(...ACADEMIC_READ)
  overview(@Query() query: OverviewQueryDto) {
    return this.academic.overview(requireTenantCampusId(), query.date);
  }

  /**
   * Campus Pulse — the one-screen leadership aggregate (M14-lite): enrollment
   * health, the attendance trend, the collection trend and the DepEd final-
   * grade distribution, plus the accreditor-pack CSV twin.
   */
  @Get('campus-pulse')
  @Roles(...ACADEMIC_READ)
  campusPulse() {
    return this.pulse.pulse(requireTenantCampusId());
  }

  /** The same aggregate as the sectioned accreditor-pack CSV download. */
  @Get('campus-pulse.csv')
  @Roles(...ACADEMIC_READ)
  async campusPulseCsv(@Res({ passthrough: true }) res: Response) {
    const context = await this.pulse.csv(requireTenantCampusId());
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${context.filename}"`,
    });
    return context.body;
  }

  /* ---------------------------- academic years ----------------------------- */

  @Get('years')
  @Roles(...ACADEMIC_READ)
  listYears() {
    return this.academic.listYears(requireTenantCampusId());
  }

  @Post('years')
  @Roles(...ACADEMIC_WRITE)
  createYear(@Body() dto: CreateYearDto, @Req() req: { user: AuthUser }) {
    return this.academic.createYear(requireTenantCampusId(), dto, req.user);
  }

  @Post('years/:id/terms')
  @Roles(...ACADEMIC_WRITE)
  createTerm(
    @Param('id') id: string,
    @Body() dto: CreateTermDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.academic.createTerm(requireTenantCampusId(), id, dto, req.user);
  }

  /* -------------------------------- sections ------------------------------- */

  @Get('sections')
  @Roles(...ACADEMIC_READ)
  listSections(@Query() query: ListSectionsDto) {
    return this.academic.listSections(requireTenantCampusId(), query);
  }

  @Post('sections')
  @Roles(...ACADEMIC_WRITE)
  createSection(@Body() dto: CreateSectionDto, @Req() req: { user: AuthUser }) {
    return this.academic.createSection(requireTenantCampusId(), dto, req.user);
  }

  @Patch('sections/:id')
  @Roles(...ACADEMIC_WRITE)
  updateSection(
    @Param('id') id: string,
    @Body() dto: UpdateSectionDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.academic.updateSection(requireTenantCampusId(), id, dto, req.user);
  }

  /* -------------------------------- subjects ------------------------------- */

  @Get('subjects')
  @Roles(...ACADEMIC_READ)
  listSubjects(@Query() query: ListSubjectsDto) {
    return this.academic.listSubjects(requireTenantCampusId(), query);
  }

  @Post('subjects')
  @Roles(...ACADEMIC_WRITE)
  createSubject(@Body() dto: CreateSubjectDto, @Req() req: { user: AuthUser }) {
    return this.academic.createSubject(requireTenantCampusId(), dto, req.user);
  }

  /* --------------------------------- people -------------------------------- */

  /** Faculty of the campus — the adviser and load pickers. */
  @Get('faculty')
  @Roles(...ACADEMIC_READ)
  listFaculty() {
    return this.academic.listFaculty(requireTenantCampusId());
  }

  /* ---------------------------------- loads -------------------------------- */

  @Get('loads')
  @Roles(...ACADEMIC_READ)
  listLoads(@Query() query: ListLoadsDto, @Req() req: { user: AuthUser }) {
    return this.academic.listLoads(requireTenantCampusId(), query, req.user);
  }

  @Post('loads')
  @Roles(...ACADEMIC_WRITE)
  createLoad(@Body() dto: CreateLoadDto, @Req() req: { user: AuthUser }) {
    return this.academic.createLoad(requireTenantCampusId(), dto, req.user);
  }

  @Patch('loads/:id')
  @Roles(...ACADEMIC_WRITE)
  updateLoad(
    @Param('id') id: string,
    @Body() dto: UpdateLoadDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.academic.updateLoad(requireTenantCampusId(), id, dto, req.user);
  }

  /* ------------------------- campus announcements -------------------------- */

  /**
   * Campus compose for the Registrar. GET /announcements (shared module) stays
   * the single read path; this write path returns the same frozen shape.
   */
  @Post('announcements')
  @Roles(...ACADEMIC_WRITE)
  createAnnouncement(
    @Body() dto: CreateAcademicAnnouncementDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.academic.createAnnouncement(requireTenantCampusId(), dto, req.user);
  }
}
