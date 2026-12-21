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
import type { Response } from 'express';
import { requireTenantCampusId } from '../../common/tenant-context';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import {
  BatchEnrollDto,
  CandidatesDto,
  CreateEnrollmentPeriodDto,
  EnrollStudentDto,
  ImportStudentsDto,
  ListDirectoryDto,
  ListEnrollmentsDto,
  MasterlistQueryDto,
  PromoteDto,
  Sf1QueryDto,
  SaveTransfereeEvaluationDto,
  UpdateEnrollmentDto,
  UpdateEnrollmentPeriodDto,
} from './enrollment.dto';
import { EnrollmentService } from './enrollment.service';
import { EnrollmentPeriodsService } from './enrollment.periods.service';

const ENROLLMENT_READ: Role[] = [
  Role.SUPER_ADMIN,
  Role.CAMPUS_ADMIN,
  Role.REGISTRAR,
  Role.PRINCIPAL,
  Role.DEAN,
];
/** Enrollment movement is a registrar act — leadership is read-only. */
const ENROLLMENT_WRITE: Role[] = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR];

/**
 * Registrar enrollment workspace + the 360° learner profile + DepEd SF1
 * + Wave 6 seasons (periods / stats / masterlist / promote) + bulk import
 * + the transferee credit evaluation — C9/C10/C12/C13.
 * Tenant-scoped through withTenant() — see apps/api/src/common/with-tenant.ts.
 */
@Controller('enrollment')
@UseGuards(JwtAuthGuard, RolesGuard)
export class EnrollmentController {
  constructor(
    private readonly enrollment: EnrollmentService,
    private readonly periods: EnrollmentPeriodsService,
  ) {}

  /* --------------------------- Wave 6: seasons ----------------------------- */

  /** All enrollment seasons of the campus, newest first. */
  @Get('periods')
  @Roles(...ENROLLMENT_READ)
  listPeriods() {
    return this.periods.listPeriods(requireTenantCampusId());
  }

  /** Create a season (DRAFT by default; one per campus per school year). */
  @Post('periods')
  @Roles(...ENROLLMENT_WRITE)
  createPeriod(@Body() dto: CreateEnrollmentPeriodDto, @Req() req: { user: AuthUser }) {
    return this.periods.createPeriod(requireTenantCampusId(), dto, req.user);
  }

  /** Edit a season / move its status (DRAFT|OPEN|CLOSED — transitions free). */
  @Patch('periods/:id')
  @Roles(...ENROLLMENT_WRITE)
  updatePeriod(
    @Param('id') id: string,
    @Body() dto: UpdateEnrollmentPeriodDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.periods.updatePeriod(requireTenantCampusId(), id, dto, req.user);
  }

  /** The Stats view of one season: per-grade fill, funnel, new vs returning. */
  @Get('periods/:id/stats')
  @Roles(...ENROLLMENT_READ)
  periodStats(@Param('id') id: string) {
    return this.periods.periodStats(requireTenantCampusId(), id);
  }

  /** Campus-wide enrollment statistics (defaults to the active year). */
  @Get('stats')
  @Roles(...ENROLLMENT_READ)
  stats(@Query('academicYearId') academicYearId?: string) {
    return this.periods.campusStats(requireTenantCampusId(), academicYearId);
  }

  /** The school-wide SF1-style masterlist (JSON). */
  @Get('masterlist')
  @Roles(...ENROLLMENT_READ)
  masterlist(@Query() query: MasterlistQueryDto) {
    return this.periods.masterlist(requireTenantCampusId(), query);
  }

  /**
   * The school-wide masterlist as a CSV download — same feed and filters as
   * `masterlist()`, audited (enrollment.masterlist_exported) and capped at
   * 5000 rows like every PII export.
   */
  @Get('masterlist.csv')
  @Roles(...ENROLLMENT_READ)
  async masterlistCsv(
    @Query() query: MasterlistQueryDto,
    @Req() req: { user: AuthUser },
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const report = await this.periods.masterlistExport(requireTenantCampusId(), query, req.user);
    const escape = (value: unknown): string => {
      const text = value === null || value === undefined ? '' : String(value);
      return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const header = [
      'No',
      'LRN',
      'Name',
      'Sex',
      'Birth Date',
      'Age',
      'Grade Level',
      'Section',
      'Guardian',
      'Guardian Phone',
      'Status',
    ];
    const lines = [header.join(',')];
    report.rows.forEach((row, index) => {
      lines.push(
        [
          index + 1,
          row.lrn,
          row.name,
          row.sex,
          row.birthDate,
          row.age,
          row.gradeLevel,
          row.sectionName,
          row.guardianName,
          row.guardianPhone,
          row.status,
        ]
          .map(escape)
          .join(','),
      );
    });
    lines.push('');
    lines.push(
      `Summary: ${report.summary.male} male, ${report.summary.female} female, ${report.summary.total} total`,
    );

    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="masterlist-${report.academicYear.code}.csv"`,
    });
    return lines.join('\n');
  }

  /** Promote returning learners into the next school year (dry-run first). */
  @Post('promote')
  @Roles(...ENROLLMENT_WRITE)
  promote(@Body() dto: PromoteDto, @Req() req: { user: AuthUser }) {
    return this.periods.promote(requireTenantCampusId(), dto, req.user);
  }

  /* ------------------------- existing workspace ---------------------------- */

  @Get()
  @Roles(...ENROLLMENT_READ)
  list(@Query() query: ListEnrollmentsDto) {
    return this.enrollment.list(requireTenantCampusId(), query);
  }

  /** Learner directory (one row per learner, latest enrollment folded in). */
  @Get('students')
  @Roles(...ENROLLMENT_READ)
  directory(@Query() query: ListDirectoryDto) {
    return this.enrollment.directory(requireTenantCampusId(), query);
  }

  /** 360° profile: identity, enrollment history, attendance, grades, balance. */
  @Get('students/:id')
  @Roles(...ENROLLMENT_READ)
  profile(@Param('id') id: string) {
    return this.enrollment.profile(requireTenantCampusId(), id);
  }

  /**
   * The registrar's transferee credit-evaluation sheet for one learner
   * (item #14, C12 — NET-NEW: absent on both sides; see the service for the
   * design rationale). Read rides the same ring as the 360° profile.
   */
  @Get('students/:id/transferee-evaluation')
  @Roles(...ENROLLMENT_READ)
  transfereeEvaluation(@Param('id') id: string) {
    return this.enrollment.transfereeEvaluation(requireTenantCampusId(), id);
  }

  /** Save (upsert) the whole evaluation sheet — ENROLLMENT_WRITE, like every
   * other enrollment mutation; the sheet is one document per learner. */
  @Post('students/:id/transferee-evaluation')
  @Roles(...ENROLLMENT_WRITE)
  saveTransfereeEvaluation(
    @Param('id') id: string,
    @Body() dto: SaveTransfereeEvaluationDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.enrollment.saveTransfereeEvaluation(
      requireTenantCampusId(),
      id,
      dto,
      req.user,
    );
  }

  /** Learners with no enrollment yet for the target school year. */
  @Get('candidates')
  @Roles(...ENROLLMENT_READ)
  candidates(@Query() query: CandidatesDto) {
    return this.enrollment.candidates(requireTenantCampusId(), query);
  }

  /** DepEd SF1 — School Register roster for a section. */
  @Get('sf1')
  @Roles(...ENROLLMENT_READ)
  sf1(@Query() query: Sf1QueryDto) {
    return this.enrollment.sf1(requireTenantCampusId(), query.sectionId);
  }

  /**
   * DepEd SF1 as a CSV download — the same payload as `sf1()` above, rendered
   * for a spreadsheet. The web keeps a JSON renderer for the on-screen table;
   * this route exists because the registrar's actual deliverable is a file the
   * division office can open.
   */
  @Get('sf1.csv')
  @Roles(...ENROLLMENT_READ)
  async sf1Csv(@Query() query: Sf1QueryDto, @Res({ passthrough: true }) res: Response) {
    const report = await this.enrollment.sf1(requireTenantCampusId(), query.sectionId);
    const escape = (value: unknown): string => {
      const text = value === null || value === undefined ? '' : String(value);
      // Quote anything that could break the grid: comma, quote, newline.
      return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const header = [
      'No',
      'LRN',
      'Last Name',
      'First Name',
      'Middle Name',
      'Sex',
      'Birth Date',
      'Age',
      'Address',
      'Guardian',
      'Guardian Relationship',
      'Guardian Contact',
      'Section',
      'Grade Level',
      'Academic Year',
    ];
    const lines = [header.join(',')];
    for (const row of report.rows) {
      lines.push(
        [
          row.no,
          row.lrn,
          row.lastName,
          row.firstName,
          row.middleName,
          row.sex,
          row.birthDate,
          row.age,
          row.address,
          row.guardian,
          row.guardianRelationship,
          row.guardianContact,
          report.section.name,
          report.section.gradeLevel,
          report.academicYear.code,
        ]
          .map(escape)
          .join(','),
      );
    }
    lines.push('');
    lines.push(
      `Summary: ${report.summary.male} male, ${report.summary.female} female, ${report.summary.total} total`,
    );

    const filename = `SF1-${report.section.name.replace(/[^A-Za-z0-9]+/g, '-')}-${report.academicYear.code}.csv`;
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return lines.join('\n');
  }

  @Post()
  @Roles(...ENROLLMENT_WRITE)
  create(@Body() dto: EnrollStudentDto, @Req() req: { user: AuthUser }) {
    return this.enrollment.create(requireTenantCampusId(), dto, req.user);
  }

  @Post('batch')
  @Roles(...ENROLLMENT_WRITE)
  batch(@Body() dto: BatchEnrollDto, @Req() req: { user: AuthUser }) {
    return this.enrollment.batch(requireTenantCampusId(), dto, req.user);
  }

  /**
   * Bulk import (WP-E, item #14 C13) — paste a CSV of new learners, dry-run
   * first. The API owns every rule (grammar, age sanity, section resolution,
   * duplicate guards); the wizard renders its report, so the preview a
   * registrar approves is the same data the commit re-validates server-side.
   */
  @Post('import')
  @Roles(...ENROLLMENT_WRITE)
  import(@Body() dto: ImportStudentsDto, @Req() req: { user: AuthUser }) {
    return this.enrollment.importStudents(requireTenantCampusId(), dto, req.user);
  }

  /** Status movement (drop / transfer out / graduate) or section re-assignment. */
  @Patch(':id')
  @Roles(...ENROLLMENT_WRITE)
  update(
    @Param('id') id: string,
    @Body() dto: UpdateEnrollmentDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.enrollment.update(requireTenantCampusId(), id, dto, req.user);
  }
}
