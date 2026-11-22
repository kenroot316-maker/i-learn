import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AcademicLevelType, Prisma, Role } from '@prisma/client';
import { IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString } from 'class-validator';
import { PrismaService } from '../../common/prisma.service';
import { tenantStorage } from '../../common/tenant-context';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { AuditService } from '../audit/audit.service';
import { CreateCampusDto, CreateOrganizationDto } from './tenancy.dto';

const LEVEL_TYPES = ['JHS', 'SHS', 'COLLEGE'] as const;

const CAMPUS_DIRECTORY_SELECT = {
  id: true,
  name: true,
  slug: true,
  levelTypes: true,
  faithFormationEnabled: true,
  featureFlags: true,
  createdAt: true,
} as const;

export class SchoolControlsDto {
  @IsIn(['ALLOW_FLAG', 'BLOCK'])
  outWithoutIn!: 'ALLOW_FLAG' | 'BLOCK';
}

export class UpdateCampusDto {
  @IsOptional()
  @IsString()
  name?: string;

  /** M11 toggle — Faith Formation module per campus. */
  @IsOptional()
  @IsBoolean()
  faithFormationEnabled?: boolean;

  /** Runtime feature flags resolved per campus (config-over-fork). */
  @IsOptional()
  @IsObject()
  featureFlags?: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  @IsIn(LEVEL_TYPES as unknown as string[], { each: true })
  levelTypes?: string[];
}

@Controller('tenancy')
@UseGuards(JwtAuthGuard, RolesGuard)
export class TenancyController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Post('organizations')
  @Roles(Role.SUPER_ADMIN)
  createOrganization(@Body() dto: CreateOrganizationDto) {
    return this.prisma.organization.create({ data: dto });
  }

  @Get('organizations')
  @Roles(Role.SUPER_ADMIN)
  listOrganizations() {
    return this.prisma.organization.findMany({ include: { campuses: true } });
  }

  @Post('campuses')
  @Roles(Role.SUPER_ADMIN)
  createCampus(@Body() dto: CreateCampusDto) {
    const { levelTypes, ...rest } = dto;
    return this.prisma.campus.create({
      data: { ...rest, levelTypes: (levelTypes ?? []) as AcademicLevelType[] },
    });
  }

  /**
   * Campus directory used by every portal to resolve its session context.
   * Network roles may select any campus; a campus-bound account receives only
   * its own row. Return only fields required by the session switcher and the
   * admin campus list — never the full Campus record (which includes the
   * admission code and other internal configuration).
   */
  @Get('campuses')
  async listCampuses(@Req() req: { user: AuthUser }) {
    const isNetworkRole =
      req.user.role === Role.SUPER_ADMIN || req.user.role === Role.HR_OFFICER;
    if (!isNetworkRole && !req.user.campusId) return [];

    // HR directory reads hold the actor row lock until the campus list is
    // returned. A concurrent organization reassignment/deactivation waits;
    // an earlier change is detected through the live account/session checks.
    if (req.user.role === Role.HR_OFFICER) {
      return this.prisma.$transaction(async (tx) => {
        const actors = await tx.$queryRaw<Array<{
          role: string; campusId: string | null; organizationId: string | null;
          active: boolean; sessionGeneration: number;
        }>>`
          SELECT "role", "campusId", "organizationId", "active", "sessionGeneration"
            FROM "User" WHERE "id" = ${req.user.sub} FOR SHARE
        `;
        const actor = actors[0];
        if (!actor || !actor.active || actor.role !== Role.HR_OFFICER ||
          actor.campusId !== null ||
          (req.user.sessionGeneration !== undefined &&
            actor.sessionGeneration !== req.user.sessionGeneration)) {
          throw new ForbiddenException('Your account permissions changed. Refresh and try again.');
        }
        if (!actor.organizationId) {
          throw new ForbiddenException('Your network account is not assigned to an organization.');
        }
        return tx.campus.findMany({
          where: { organizationId: actor.organizationId },
          select: CAMPUS_DIRECTORY_SELECT,
          orderBy: { name: 'asc' },
        });
      });
    }

    const where: Prisma.CampusWhereInput | undefined =
      !isNetworkRole ? { id: req.user.campusId! } : undefined;
    return this.prisma.campus.findMany({
      ...(where ? { where } : {}),
      select: CAMPUS_DIRECTORY_SELECT,
      orderBy: { name: 'asc' },
    });
  }

  /**
   * Campus detail with live counts. Student/AcademicYear counts are RLS-bound,
   * so they run inside withTenant for the campus being viewed; users have no
   * RLS and count in code scope.
   *
   * A campus-bound admin may only open their OWN campus: the counts (learners,
   * staff, sections another campus runs) are tenant information, and this
   * route takes the campus from the path — for a CAMPUS_ADMIN this check is
   * the only thing pinning them, since Campus itself carries no RLS policy.
   * SUPER_ADMIN may open any campus; HR_OFFICER is restricted to campuses in
   * its organization, and CAMPUS_ADMIN is restricted to its own campus.
   */
  @Get('campuses/:id')
  @Roles(Role.SUPER_ADMIN, Role.HR_OFFICER, Role.CAMPUS_ADMIN)
  async campusDetail(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    if (req.user.role === Role.CAMPUS_ADMIN) {
      const own = tenantStorage.getStore()?.campusId ?? req.user.campusId ?? null;
      if (own !== id) {
        throw new ForbiddenException('Campus admins can only view their own campus.');
      }
    }
    if (req.user.role === Role.HR_OFFICER) {
      // Keep both the HR organization and campus ownership stable until all
      // campus detail counts have completed. Campus transfers/deactivation
      // cannot race between authorization and the tenant-scoped reads.
      return this.prisma.$transaction(async (tx) => {
        const actors = await tx.$queryRaw<Array<{
          role: string; campusId: string | null; organizationId: string | null;
          active: boolean; sessionGeneration: number;
        }>>`
          SELECT "role", "campusId", "organizationId", "active", "sessionGeneration"
            FROM "User" WHERE "id" = ${req.user.sub} FOR SHARE
        `;
        const actor = actors[0];
        if (!actor || !actor.active || actor.role !== Role.HR_OFFICER ||
          actor.campusId !== null ||
          (req.user.sessionGeneration !== undefined &&
            actor.sessionGeneration !== req.user.sessionGeneration)) {
          throw new ForbiddenException('Your account permissions changed. Refresh and try again.');
        }
        if (!actor.organizationId) {
          throw new ForbiddenException('Your network account is not assigned to an organization.');
        }
        const campusRows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "Campus"
           WHERE "id" = ${id} AND "organizationId" = ${actor.organizationId}
           FOR SHARE
        `;
        if (!campusRows.length) {
          throw new ForbiddenException('You cannot view campuses outside your organization.');
        }
        const campus = await tx.campus.findUnique({ where: { id } });
        if (!campus) throw new NotFoundException('Campus not found');
        const [students, academicYears, sections, users] = await Promise.all([
          withTenant(this.prisma, id, (tenantTx) => tenantTx.student.count()),
          withTenant(this.prisma, id, (tenantTx) => tenantTx.academicYear.count()),
          withTenant(this.prisma, id, (tenantTx) => tenantTx.section.count()),
          this.prisma.user.count({ where: { campusId: id } }),
        ]);
        return { ...campus, counts: { students, academicYears, sections, users } };
      });
    }

    const campus = await this.prisma.campus.findUnique({ where: { id } });
    if (!campus) throw new NotFoundException('Campus not found');

    const [students, academicYears, sections, users] = await Promise.all([
      withTenant(this.prisma, id, (tx) => tx.student.count()),
      withTenant(this.prisma, id, (tx) => tx.academicYear.count()),
      withTenant(this.prisma, id, (tx) => tx.section.count()),
      this.prisma.user.count({ where: { campusId: id } }),
    ]);
    return { ...campus, counts: { students, academicYears, sections, users } };
  }

  /** Feature-flag editor backing store — includes the M11 Faith toggle. */
  @Patch('campuses/:id')
  @Roles(Role.SUPER_ADMIN)
  async updateCampus(
    @Param('id') id: string,
    @Body() dto: UpdateCampusDto,
    @Req() req: { user: AuthUser },
  ) {
    const data: Prisma.CampusUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.faithFormationEnabled !== undefined) {
      data.faithFormationEnabled = dto.faithFormationEnabled;
    }
    if (dto.featureFlags !== undefined) {
      data.featureFlags = dto.featureFlags as Prisma.InputJsonValue;
    }
    if (dto.levelTypes !== undefined) {
      data.levelTypes = dto.levelTypes as AcademicLevelType[];
    }

    return this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Campus" WHERE "id" = ${id} FOR UPDATE`;
      if (!locked) throw new NotFoundException('Campus not found');

      const updated = await tx.campus.update({ where: { id }, data });
      await this.audit.writeInTransaction(tx, {
        campusId: id,
        userId: req.user.sub,
        actorName: req.user.name ?? req.user.email,
        action: 'campus.updated',
        entity: 'Campus',
        entityId: id,
        meta: {
          changes: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.faithFormationEnabled !== undefined
              ? { faithFormationEnabled: dto.faithFormationEnabled }
              : {}),
            ...(dto.featureFlags !== undefined ? { featureFlags: 'edited' } : {}),
            ...(dto.levelTypes !== undefined ? { levelTypes: dto.levelTypes } : {}),
          },
        },
      });
      return updated;
    });
  }
  /** Campus operational rules; campus admins are restricted to their own campus. */
  @Patch('campuses/:id/school-controls')
  @Roles(Role.SUPER_ADMIN, Role.CAMPUS_ADMIN)
  async updateSchoolControls(
    @Param('id') id: string,
    @Body() dto: SchoolControlsDto,
    @Req() req: { user: AuthUser },
  ) {
    if (req.user.role === Role.CAMPUS_ADMIN) {
      const own = tenantStorage.getStore()?.campusId ?? req.user.campusId ?? null;
      if (own !== id) throw new ForbiddenException('Campus admins can only change rules for their own campus.');
    }
    // Lock the Campus row before reading and merging the JSON document. A
    // concurrent School Controls change must not overwrite unrelated feature
    // flags with a stale snapshot (or vice versa).
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Campus" WHERE "id" = ${id} FOR UPDATE
      `;
      if (!locked.length) throw new NotFoundException('Campus not found');
      const campus = await tx.campus.findUnique({
        where: { id },
        select: { id: true, featureFlags: true },
      });
      if (!campus) throw new NotFoundException('Campus not found');
      const current =
        campus.featureFlags && typeof campus.featureFlags === 'object' && !Array.isArray(campus.featureFlags)
          ? campus.featureFlags as Record<string, unknown>
          : {};
      const attendance =
        current.attendance && typeof current.attendance === 'object' && !Array.isArray(current.attendance)
          ? current.attendance as Record<string, unknown>
          : {};
      const featureFlags = {
        ...current,
        attendance: { ...attendance, outWithoutIn: dto.outWithoutIn },
      };
      const updated = await tx.campus.update({
        where: { id },
        data: { featureFlags: featureFlags as Prisma.InputJsonValue },
        select: { id: true, featureFlags: true },
      });
      await this.audit.writeInTransaction(tx, {
        campusId: id, userId: req.user.sub, actorName: req.user.name ?? req.user.email,
        action: 'campus.school_controls.updated', entity: 'Campus', entityId: id,
        meta: { attendance: { outWithoutIn: dto.outWithoutIn } },
      });
      return updated;
    });
  }

}
