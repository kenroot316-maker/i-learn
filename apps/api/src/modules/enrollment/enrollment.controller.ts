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
  EnrollStudentDto,
  ListDirectoryDto,
  ListEnrollmentsDto,
  Sf1QueryDto,
  UpdateEnrollmentDto,
} from './enrollment.dto';
import { EnrollmentService } from './enrollment.service';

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
 * Registrar enrollment workspace + the 360° learner profile + DepEd SF1.
 * Tenant-scoped through withTenant() — see apps/api/src/common/with-tenant.ts.
 */
@Controller('enrollment')
@UseGuards(JwtAuthGuard, RolesGuard)
export class EnrollmentController {
  constructor(private readonly enrollment: EnrollmentService) {}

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
   * division office can open, and `apiText()` + `downloadText()` in the client
   * already know how to save one once the API offers it.
   */
  @Get('sf1.csv')
  @Roles(...ENROLLMENT_READ)
  async sf1Csv(@Query() query: Sf1QueryDto, @Res({ passthrough: true }) res: Response) {
    const report = await this.enrollment.sf1(requireTenantCampusId(), query.sectionId);
    const escape = (value: unknown): string => {
      const raw = value === null || value === undefined ? '' : String(value);
      // Neutralize spreadsheet formulas in user-controlled learner/guardian fields.
      // Prefix an apostrophe before values whose first non-whitespace character is
      // a formula trigger; CSV quoting alone does not prevent formula evaluation.
      const text = /^[\\t\\r\\n ]*[=+\\-@]/.test(raw) ? `'${raw}` : raw;
      // Quote anything that could break the grid: comma, quote, newline.
      return /[",\\n\\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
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
