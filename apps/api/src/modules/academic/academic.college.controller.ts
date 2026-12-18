import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { requireTenantCampusId } from '../../common/tenant-context';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CollegeService } from './academic.college.service';
import {
  CreateCourseDto,
  CreateDepartmentDto,
  ListOfficersQueryDto,
  SaveOfficersDto,
  UpdateCourseDto,
  UpdateDepartmentDto,
} from './academic.college.dto';

/** Everyone who can see the college structure and its officers. */
const COLLEGE_READ: Role[] = [
  Role.SUPER_ADMIN,
  Role.CAMPUS_ADMIN,
  Role.REGISTRAR,
  Role.PRINCIPAL,
  Role.DEAN,
  Role.FACULTY,
];
/** Full structure control — deans run the college, so they write here too. */
const COLLEGE_WRITE: Role[] = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR, Role.DEAN];
/** Teachers record their own class's officers (scope-limited in the service). */
const OFFICER_WRITE: Role[] = [...COLLEGE_WRITE, Role.FACULTY];

/**
 * College structure (P39) — departments, courses, class officers and the
 * department head's student list. Tenant-scoped through withTenant().
 *
 * Ported from the legacy AASS CollegeController unchanged: same routes, same
 * role sets, same ownership facts. The legacy "reads answer {ready:false}
 * while 012-college-structure.sql is unapplied" degrade is gone — this repo
 * ships the three models in schema.prisma (item #8), so the tables exist as
 * soon as `prisma db push` runs, and RLS comes from the standard array in
 * scripts/db/001-rls.sql.
 */
@Controller('academic')
@UseGuards(JwtAuthGuard, RolesGuard)
export class CollegeController {
  constructor(private readonly college: CollegeService) {}

  @Get('departments')
  @Roles(...COLLEGE_READ)
  departments() {
    return this.college.listDepartments(requireTenantCampusId());
  }

  @Post('departments')
  @Roles(...COLLEGE_WRITE)
  createDepartment(@Req() req: { user: AuthUser }, @Body() dto: CreateDepartmentDto) {
    return this.college.createDepartment(requireTenantCampusId(), dto, req.user);
  }

  @Patch('departments/:id')
  @Roles(...COLLEGE_WRITE)
  updateDepartment(
    @Req() req: { user: AuthUser },
    @Param('id') id: string,
    @Body() dto: UpdateDepartmentDto,
  ) {
    return this.college.updateDepartment(requireTenantCampusId(), id, dto, req.user);
  }

  /** One-click wiring of legacy college sections to their course by program code. */
  @Post('departments/link-sections')
  @Roles(...COLLEGE_WRITE)
  linkSections(@Req() req: { user: AuthUser }) {
    return this.college.linkSectionsToCourses(requireTenantCampusId(), req.user);
  }

  @Get('courses')
  @Roles(...COLLEGE_READ)
  courses(@Query('departmentId') departmentId?: string) {
    return this.college.listCourses(requireTenantCampusId(), departmentId || undefined);
  }

  @Post('courses')
  @Roles(...COLLEGE_WRITE)
  createCourse(@Req() req: { user: AuthUser }, @Body() dto: CreateCourseDto) {
    return this.college.createCourse(requireTenantCampusId(), dto, req.user);
  }

  @Patch('courses/:id')
  @Roles(...COLLEGE_WRITE)
  updateCourse(@Req() req: { user: AuthUser }, @Param('id') id: string, @Body() dto: UpdateCourseDto) {
    return this.college.updateCourse(requireTenantCampusId(), id, dto, req.user);
  }

  @Get('officers')
  @Roles(...COLLEGE_READ)
  officers(@Query() query: ListOfficersQueryDto) {
    return this.college.listOfficers(requireTenantCampusId(), query);
  }

  @Post('officers')
  @Roles(...OFFICER_WRITE)
  saveOfficers(@Req() req: { user: AuthUser }, @Body() dto: SaveOfficersDto) {
    return this.college.saveOfficers(requireTenantCampusId(), dto, req.user);
  }

  @Delete('officers/:id')
  @Roles(...OFFICER_WRITE)
  deleteOfficer(@Req() req: { user: AuthUser }, @Param('id') id: string) {
    return this.college.deleteOfficer(requireTenantCampusId(), id, req.user);
  }

  @Get('department-students')
  @Roles(...COLLEGE_READ)
  departmentStudents(@Query('departmentId') departmentId: string) {
    // A missing id used to reach Prisma as findUnique({ id: undefined }) → 500;
    // the query is required for this master list.
    if (!departmentId?.trim()) {
      throw new BadRequestException('departmentId is required');
    }
    return this.college.departmentStudents(requireTenantCampusId(), departmentId);
  }
}
