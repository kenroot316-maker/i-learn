import {
  Body,
  ConflictException,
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
import { IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { PrismaService } from '../../common/prisma.service';
import { tenantStorage } from '../../common/tenant-context';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { AuditService } from '../audit/audit.service';
import { CreateCampusDto, CreateOrganizationDto } from './tenancy.dto';
import { assertFlagsCopySource, flagsCopyPayload } from './tenancy.rules';

const LEVEL_TYPES = ['JHS', 'SHS', 'COLLEGE'] as const;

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

  /** Wave 6 — the public /enroll marketing profile (published information). */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  address?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  email?: string;
}

export class CopyFlagsDto {
  @IsString()
  fromCampusId!: string;
}

export class UpdateOrganizationDto {
  @IsString()
  name!: string;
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
  async createOrganization(@Body() dto: CreateOrganizationDto) {
    // Name and slug both read as identity in the admin console: a near-
    // duplicate organization name renders as a data bug to every campus user,
    // and a duplicate slug used to surface as a raw Prisma 500 (P2002 on the
    // unique index). Refuse both with an honest 409 — ported with item #10
    // from legacy's P21 E2E hardening (legacy accidentally minted a
    // duplicate-name org through this gap before it).
    const nameClash = await this.prisma.organization.findFirst({
      where: { name: { equals: dto.name.trim(), mode: 'insensitive' } },
      select: { id: true },
    });
    if (nameClash) throw new ConflictException('An organization with that name already exists.');
    const slugClash = await this.prisma.organization.findUnique({
      where: { slug: dto.slug },
      select: { id: true },
    });
    if (slugClash) throw new ConflictException('An organization with that slug already exists.');
    try {
      return await this.prisma.organization.create({ data: dto });
    } catch (e) {
      // Backstop for the find-then-create race: two super-admins submitting
      // the same slug at once.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('An organization with that slug already exists.');
      }
      throw e;
    }
  }

  @Get('organizations')
  @Roles(Role.SUPER_ADMIN)
  listOrganizations() {
    return this.prisma.organization.findMany({ include: { campuses: true } });
  }

  /**
   * N3 — rename an organization. SUPER_ADMIN-only like the rest of tenancy
   * CRUD; audited as a network row (campusId null) with the before/after pair
   * the audit drawer renders as a diff. The slug is identity and never
   * changes here — campuses attach to it by organization, not by name.
   */
  @Patch('organizations/:id')
  @Roles(Role.SUPER_ADMIN)
  async renameOrganization(
    @Param('id') id: string,
    @Body() dto: UpdateOrganizationDto,
    @Req() req: { user: AuthUser },
  ) {
    const org = await this.prisma.organization.findUnique({ where: { id } });
    if (!org) throw new NotFoundException('Organization not found');
    const updated = await this.prisma.organization.update({
      where: { id },
      data: { name: dto.name },
    });
    await this.audit.write({
      campusId: null,
      userId: req.user.sub,
      actorName: req.user.name ?? req.user.email,
      action: 'organization.renamed',
      entity: 'Organization',
      entityId: id,
      meta: { before: { name: org.name }, after: { name: dto.name } },
    });
    return updated;
  }

  @Post('campuses')
  @Roles(Role.SUPER_ADMIN)
  createCampus(@Body() dto: CreateCampusDto) {
    const { levelTypes, ...rest } = dto;
    return this.prisma.campus.create({
      data: { ...rest, levelTypes: (levelTypes ?? []) as AcademicLevelType[] },
    });
  }

  @Get('campuses')
  listCampuses() {
    return this.prisma.campus.findMany({ orderBy: { name: 'asc' } });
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
   * Network roles may open any campus (that is how the network console works).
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
    const campus = await this.prisma.campus.findUnique({ where: { id } });
    if (!campus) throw new NotFoundException('Campus not found');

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
    // Wave 6 — the public /enroll marketing profile. Empty strings clear the
    // line on the public page; whitespace is trimmed so a stray space never
    // renders as an address.
    for (const field of ['address', 'city', 'phone', 'email'] as const) {
      const value = dto[field];
      if (value !== undefined) {
        const trimmed = value.trim();
        data[field] = trimmed.length > 0 ? trimmed : null;
      }
    }

    const updated = await this.prisma.campus.update({ where: { id }, data });
    await this.audit.write({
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
          ...(dto.address !== undefined ? { address: 'edited' } : {}),
          ...(dto.city !== undefined ? { city: 'edited' } : {}),
          ...(dto.phone !== undefined ? { phone: 'edited' } : {}),
          ...(dto.email !== undefined ? { email: 'edited' } : {}),
        },
      },
    });
    return updated;
  }

  /**
   * N5 — copy another campus's featureFlags onto this one, verbatim (replace,
   * never merge — see flagsCopyPayload). The source must be a same-org campus
   * (assertFlagsCopySource); the write is one update, nothing else is touched,
   * and the copy is audited with both ids. Returns the target's NEW flags.
   */
  @Post('campuses/:id/flags/copy')
  @Roles(Role.SUPER_ADMIN)
  async copyFlags(
    @Param('id') id: string,
    @Body() dto: CopyFlagsDto,
    @Req() req: { user: AuthUser },
  ) {
    const [target, source] = await Promise.all([
      this.prisma.campus.findUnique({ where: { id } }),
      this.prisma.campus.findUnique({ where: { id: dto.fromCampusId } }),
    ]);
    if (!target) throw new NotFoundException('Campus not found');
    assertFlagsCopySource(source, target);

    const updated = await this.prisma.campus.update({
      where: { id },
      data: { featureFlags: flagsCopyPayload(source.featureFlags) },
    });
    await this.audit.write({
      // Network-plane governance row, same class as organization.renamed
      // (campusId null): the actor is a network role and the target campus may
      // belong to another organization — re-audit #78's org fence on the audit
      // read would otherwise hide the row from the very actor who performed
      // the action. The meta still carries both campus ids for provenance.
      campusId: null,
      userId: req.user.sub,
      actorName: req.user.name ?? req.user.email,
      action: 'campus.flags.copied',
      entity: 'Campus',
      entityId: id,
      meta: { fromCampusId: dto.fromCampusId, toCampusId: id },
    });
    return { featureFlags: updated.featureFlags };
  }
}
