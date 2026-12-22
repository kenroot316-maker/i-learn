import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { EnrollmentStatus, Prisma, Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { ROLE_KEYS } from '@aass/shared';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PrismaService } from '../../common/prisma.service';
import { tenantStorage } from '../../common/tenant-context';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  NETWORK_LEARNER_LIMIT,
  NETWORK_LEARNER_PER_CAMPUS_LIMIT,
  type LearnerTransferResult,
  type NetworkLearnerRow,
  learnerRefusalFromDbCode,
  learnerRefusalMessage,
  toNetworkLearnerRow,
} from './users.network-learners';
import { explicitPasswordError, generatePassword } from './passwords';

const NETWORK_ROLES: readonly Role[] = [Role.SUPER_ADMIN, Role.HR_OFFICER];

/** Roles a campus admin may create/assign — everything except network roles. */
const CAMPUS_ASSIGNABLE = Object.values(Role).filter(
  (r) => !NETWORK_ROLES.includes(r),
);

export class ListUsersDto {
  @IsOptional()
  @IsString()
  role?: string;

  @IsOptional()
  @IsString()
  campusId?: string;

  /** Matches name or email (case-insensitive contains). */
  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  active?: boolean;
}

export class CreateUserDto {
  /** Store emails lowercase so login lookups (case-normalized) always match. */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  email!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @IsIn(ROLE_KEYS as unknown as string[])
  role!: Role;

  /** Null/omitted = network-level account (SUPER_ADMIN / HR_OFFICER). */
  @IsOptional()
  @IsString()
  campusId?: string | null;

  /**
   * Omitted = a strong password is generated for the account. The generated
   * value is returned ONCE, as `generatedPassword` in the create response,
   * exactly like an admissions tracking code — it is never stored in
   * plaintext and can never be produced again. There is deliberately no
   * default: a shared known password would be a network-wide credential.
   */
  @IsOptional()
  @IsString()
  @MinLength(8)
  password?: string;
}

export class ResetPasswordDto {
  /**
   * Omitted = generate one; the response then carries `generatedPassword`,
   * once. When given, it is trimmed and lightly strength-checked — it is
   * hashed and never echoed back.
   */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(10)
  newPassword?: string;
}

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsIn(ROLE_KEYS as unknown as string[])
  role?: Role;

  @IsOptional()
  @IsString()
  campusId?: string | null;

  @IsOptional()
  @Transform(({ value }) =>
    value === true || value === 'true' ? true : value === false || value === 'false' ? false : value,
  )
  @IsBoolean()
  active?: boolean;
}

/** Filters for GET /users/network/learners — the cross-campus directory. */
export class NetworkLearnerQueryDto {
  /** Matches learner name (first/middle/last) or LRN (case-insensitive contains). */
  @IsOptional()
  @IsString()
  q?: string;

  /** Narrow to one campus; omitted = every campus in the caller's organization. */
  @IsOptional()
  @IsString()
  campusId?: string;

  /** Section grade level of the latest enrollment (e.g. "G7", "1st Year"). */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  grade?: string;

  /** Latest-enrollment status filter. */
  @IsOptional()
  @IsIn(Object.values(EnrollmentStatus) as string[])
  status?: EnrollmentStatus;
}

export class TransferLearnerDto {
  /** Destination campus — must exist and belong to the caller's organization. */
  @IsString()
  @IsNotEmpty()
  targetCampusId!: string;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  campusId: string | null;
  campusName: string | null;
  active: boolean;
  createdAt: Date;
}

/** The create response: carries the one-time generated password when one was minted. */
interface CreatedUser extends UserRow {
  generatedPassword?: string;
}

/** Response of PATCH /users/:id/password. `generatedPassword` is present only when one was generated — an explicitly set password is never echoed. */
interface PasswordResetResult {
  generatedPassword?: string;
}

/**
 * User directory & account management (M2 slice) plus the cross-campus
 * learner directory and transfer (item #9). Visibility is enforced here:
 * SUPER_ADMIN and HR_OFFICER see the whole network; CAMPUS_ADMIN is
 * restricted to their own campus. Password hashes never leave this module; a
 * generated password is returned once, in the response that issued it, and
 * never again.
 */
@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get()
  @Roles(Role.SUPER_ADMIN, Role.HR_OFFICER, Role.CAMPUS_ADMIN)
  async list(
    @Query() query: ListUsersDto,
    @Req() req: { user: AuthUser },
  ): Promise<UserRow[]> {
    const where = this.scopeWhere(req.user, query);
    const rows = await this.prisma.user.findMany({
      where,
      include: { campus: { select: { name: true } } },
      orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
      take: 300,
    });
    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      campusId: row.campusId,
      campusName: row.campus?.name ?? null,
      active: row.active,
      createdAt: row.createdAt,
    }));
  }

  @Post()
  @Roles(Role.SUPER_ADMIN, Role.CAMPUS_ADMIN)
  async create(
    @Body() dto: CreateUserDto,
    @Req() req: { user: AuthUser },
  ): Promise<CreatedUser> {
    const caller = req.user;
    let campusId = dto.campusId ?? null;
    if (caller.role === Role.CAMPUS_ADMIN) {
      campusId = this.ownCampus(caller);
      if (NETWORK_ROLES.includes(dto.role)) {
        throw new ForbiddenException(
          'Campus admins cannot create network-level roles.',
        );
      }
    }
    // Network-level roles are never campus-bound. A campus left on one would pin
    // the account (see bindTenantToUser) and silently strip the network access
    // the role implies, so clear it rather than store a contradictory record.
    if (NETWORK_ROLES.includes(dto.role)) campusId = null;
    if (!campusId && !NETWORK_ROLES.includes(dto.role)) {
      throw new ForbiddenException(
        'Campus-scoped roles need a campus — pick one, or use a network role.',
      );
    }

    // No default. An omitted password is generated, and the plaintext leaves
    // this module exactly once — in the response the caller is about to get.
    const password = dto.password ?? generatePassword();
    const generatedPassword = dto.password ? undefined : password;
    const passwordHash = await bcrypt.hash(password, 10);
    // Network-level accounts attach to the (single) demo organization so the
    // org relation is populated for both create paths.
    const orgId = campusId ? null : await this.callerOrgId();
    let created: { id: string };
    try {
      created = await this.prisma.user.create({
        data: {
          email: dto.email,
          name: dto.name,
          role: dto.role,
          campusId,
          passwordHash,
          organizationId: orgId,
        },
        select: { id: true },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw new ConflictException('A user with that email already exists.');
      }
      throw e;
    }

    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'user.created',
      entity: 'User',
      entityId: created.id,
      meta: {
        email: dto.email,
        role: dto.role,
        // That a password was issued and how — never its value.
        passwordIssued: generatedPassword ? 'generated' : 'admin-set',
      },
    });
    const row = await this.byId(created.id);
    return generatedPassword ? { ...row, generatedPassword } : row;
  }

  @Patch(':id')
  @Roles(Role.SUPER_ADMIN, Role.CAMPUS_ADMIN)
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @Req() req: { user: AuthUser },
  ): Promise<UserRow> {
    const caller = req.user;
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException('User not found');

    /** The role/campus pair this update would leave behind. */
    const nextRole = dto.role ?? target.role;
    const networkRole = NETWORK_ROLES.includes(nextRole);

    if (caller.role === Role.CAMPUS_ADMIN) {
      const own = this.ownCampus(caller);
      if (target.campusId !== own) {
        throw new ForbiddenException(
          'Campus admins can only manage users on their own campus.',
        );
      }
      if (dto.role && NETWORK_ROLES.includes(dto.role)) {
        throw new ForbiddenException(
          'Campus admins cannot assign network-level roles.',
        );
      }
      // Clearing campusId is how the tenant guard is escaped — a campus-less
      // account is treated as network-scoped. A campus admin may not move a
      // user off its campus, to another campus or to null.
      if (dto.campusId !== undefined && dto.campusId !== own) {
        throw new ForbiddenException(
          'Campus admins cannot move a user to another campus.',
        );
      }
    }

    const selfRoleChange = id === caller.sub && dto.role && dto.role !== target.role;
    const selfDeactivate = id === caller.sub && dto.active === false;
    if (selfRoleChange || selfDeactivate) {
      throw new ForbiddenException(
        'You cannot change your own role or deactivate your own account.',
      );
    }

    // Mirror create()'s invariant: a campus-scoped role must hold a campus, a
    // network role must not. Without it, an update can orphan a campus account —
    // and a campus-less account is exactly what the tenant guard used to treat
    // as network-wide, which is a cross-tenant escalation.
    let nextCampusId: string | null;
    if (networkRole) {
      nextCampusId = null;
    } else {
      nextCampusId = dto.campusId !== undefined ? dto.campusId : target.campusId;
      if (!nextCampusId) {
        throw new ForbiddenException(
          'Campus-scoped roles need a campus — pick one, or use a network role.',
        );
      }
    }

    const data: Prisma.UserUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.role !== undefined) data.role = dto.role;
    if (dto.active !== undefined) {
      data.active = dto.active;
      if (dto.active !== target.active) {
        data.sessionGeneration = { increment: 1 };
      }
    }
    if (nextCampusId === null) {
      if (target.campusId !== null) data.campus = { disconnect: true };
    } else if (nextCampusId !== target.campusId) {
      const campus = await this.prisma.campus.findUnique({
        where: { id: nextCampusId },
        select: { id: true },
      });
      if (!campus) throw new NotFoundException('Campus not found');
      data.campus = { connect: { id: nextCampusId } };
    }

    await this.prisma.user.update({ where: { id }, data });
    await this.audit.write({
      campusId: nextCampusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'user.updated',
      entity: 'User',
      entityId: id,
      meta: {
        email: target.email,
        changes: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.role !== undefined ? { role: dto.role } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
          ...(dto.campusId !== undefined ? { campusId: dto.campusId } : {}),
        },
      },
    });
    return this.byId(id);
  }

  /**
   * Admin-triggered password reset. Roles mirror the user-management surface
   * (network roles reset anywhere; a campus admin only within their campus —
   * the same scoping update() applies). The plaintext is never stored, logged
   * or echoed: a generated password is returned exactly once, and an
   * explicitly set one is not returned at all. The audit entry records THAT a
   * password was issued and how, never its value.
   */
  @Patch(':id/password')
  @Roles(Role.SUPER_ADMIN, Role.HR_OFFICER, Role.CAMPUS_ADMIN)
  async resetPassword(
    @Param('id') id: string,
    @Body() dto: ResetPasswordDto,
    @Req() req: { user: AuthUser },
  ): Promise<PasswordResetResult> {
    const caller = req.user;
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException('User not found');

    if (caller.role === Role.CAMPUS_ADMIN) {
      const own = this.ownCampus(caller);
      if (target.campusId !== own) {
        throw new ForbiddenException(
          'Campus admins can only manage users on their own campus.',
        );
      }
    }

    // Network-level accounts are the only accounts whose campusId is null, so
    // the campus check above cannot police them — and an HR_OFFICER left
    // unchecked could reset a SUPER_ADMIN's password and take over the whole
    // network with the one-time generated password this endpoint returns.
    // Password rotation on a network account is a SUPER_ADMIN act, full stop.
    if (NETWORK_ROLES.includes(target.role) && caller.role !== Role.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Only a SUPER_ADMIN may reset the password of a network-level account.',
      );
    }

    // Self-service password change lives at PATCH /auth/password
    // (auth.controller.ts); this admin route is the deliberate counterpart
    // that skips current-password re-auth but is role-gated and audited.
    // update() guards its dangerous self-actions the same way.
    if (id === caller.sub) {
      throw new ForbiddenException(
        'You cannot reset your own password here — ask another admin instead.',
      );
    }

    // class-validator admits an explicit null (IsOptional skips it); a client
    // that sends null is asking for generation, not for a null password.
    const explicit = typeof dto.newPassword === 'string' ? dto.newPassword : undefined;
    if (explicit !== undefined) {
      const problem = explicitPasswordError(explicit);
      if (problem) throw new BadRequestException(problem);
    }

    const password = explicit ?? generatePassword();
    const passwordHash = await bcrypt.hash(password, 10);
    await this.prisma.user.update({
      where: { id },
      data: { passwordHash },
      select: { id: true },
    });

    await this.audit.write({
      campusId: target.campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'user.password_reset',
      entity: 'User',
      entityId: target.id,
      meta: {
        email: target.email,
        passwordIssued: explicit === undefined ? 'generated' : 'admin-set',
      },
    });

    return explicit === undefined ? { generatedPassword: password } : {};
  }

  /* --------------------- cross-campus learner directory -------------------- */

  /**
   * GET /users/network/learners (item #9) — where is this learner enrolled
   * network-wide. SUPER_ADMIN only. Each campus is probed inside its own RLS
   * tenant session (Student is fail-closed, so a tenant-less scan sees
   * nothing); the per-campus slice is capped and the merged, filtered,
   * name-sorted result is capped again at the directory ceiling.
   */
  @Get('network/learners')
  @Roles(Role.SUPER_ADMIN)
  async listNetworkLearners(
    @Query() query: NetworkLearnerQueryDto,
    @Req() req: { user: AuthUser },
  ): Promise<NetworkLearnerRow[]> {
    const campuses = await this.networkCampuses(req.user.sub, query.campusId);
    const q = query.q?.trim();

    const perCampus = await Promise.all(
      campuses.map((campus) =>
        withTenant(this.prisma, campus.id, async (tx) => {
          const students = await tx.student.findMany({
            where: {
              ...(q
                ? {
                    OR: [
                      {
                        person: {
                          OR: [
                            { firstName: { contains: q, mode: 'insensitive' } },
                            { middleName: { contains: q, mode: 'insensitive' } },
                            { lastName: { contains: q, mode: 'insensitive' } },
                          ],
                        },
                      },
                      { lrn: { contains: q, mode: 'insensitive' } },
                    ],
                  }
                : {}),
              // Grade narrows on any enrollment; the folded row below then
              // reports the LATEST enrollment, which is what the UI shows.
              ...(query.grade
                ? { enrollments: { some: { section: { gradeLevel: query.grade } } } }
                : {}),
            },
            select: this.learnerRowSelect(),
            orderBy: { createdAt: 'asc' },
            take: NETWORK_LEARNER_PER_CAMPUS_LIMIT,
          });
          return students.map((row) =>
            toNetworkLearnerRow({
              ...row,
              campusName: campus.name,
              enrollments: [...row.enrollments].sort(
                (a, b) =>
                  (b.academicYear?.startsAt.getTime() ?? 0) -
                  (a.academicYear?.startsAt.getTime() ?? 0),
              ),
            }),
          );
        }),
      ),
    );

    return perCampus
      .flat()
      .filter((row) => !query.status || row.enrollmentStatus === query.status)
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, NETWORK_LEARNER_LIMIT);
  }

  /**
   * Cross-campus learner transfer (item #9) — SUPER_ADMIN only, the
   * learner-side twin of the network office's staff moves. Guards, in order:
   *  1. Target campus exists and belongs to the caller's organization (an
   *     unscoped network account may move within any org's campus — the same
   *     rule validateCampusSelection applies to switching).
   *  2. The learner exists and is not already on the target campus.
   *  3. Active enrollments are CLOSED first — they are marked TRANSFERRED_OUT
   *     (never deleted; history stays on the old campus's sections) inside the
   *     source campus's tenant scope.
   *  4. The Student row itself moves via the narrowly-scoped SECURITY DEFINER
   *     function aass_network_transfer_student — Student's fail-closed RLS
   *     policy makes a cross-campus rewrite impossible for any session GUC, and
   *     scripts/db/003-network-learner-transfer.sql documents why this one
   *     audited function is the sanctioned door. It re-validates campus,
   *     organization, and same-campus guards inside the database.
   *  5. The learner's own portal login (a STUDENT-role User) follows them.
   *     Guardian logins deliberately stay — a parent may have children on both
   *     campuses, and one child's move must not rewrite the parent's tenant.
   *
   * Everything is audited once, with before/after campus ids and the number of
   * closed enrollments.
   */
  @Post('network/learners/:id/transfer')
  @Roles(Role.SUPER_ADMIN)
  async transferNetworkLearner(
    @Param('id') id: string,
    @Body() dto: TransferLearnerDto,
    @Req() req: { user: AuthUser },
  ): Promise<LearnerTransferResult> {
    const caller = req.user;
    const me = await this.prisma.user.findUnique({
      where: { id: caller.sub },
      select: { organizationId: true },
    });

    const target = await this.prisma.campus.findUnique({
      where: { id: dto.targetCampusId },
      select: { id: true, name: true, organizationId: true },
    });
    if (!target) {
      throw new BadRequestException(learnerRefusalMessage('campus_not_found'));
    }
    if (me?.organizationId && target.organizationId !== me.organizationId) {
      throw new ForbiddenException(learnerRefusalMessage('cross_organization'));
    }

    const learner = await this.findNetworkLearner(caller.sub, id);
    if (!learner) {
      throw new NotFoundException(learnerRefusalMessage('learner_not_found'));
    }
    if (learner.campusId === dto.targetCampusId) {
      throw new BadRequestException(learnerRefusalMessage('same_campus'));
    }

    // 3. Close active enrollments under the source campus's tenant scope.
    let closedEnrollments = 0;
    if (learner.activeEnrollments > 0) {
      closedEnrollments = await withTenant(this.prisma, learner.campusId, (tx) =>
        tx.enrollment
          .updateMany({
            where: { studentId: id, status: EnrollmentStatus.ENROLLED },
            data: { status: EnrollmentStatus.TRANSFERRED_OUT },
          })
          .then((r) => r.count),
      );
    }

    // 4. The cross-campus row move. RLS cannot express it (see the SQL file);
    // map the function's refusal codes to honest HTTP responses.
    try {
      await this.prisma.$queryRaw`SELECT aass_network_transfer_student(${id}::text, ${dto.targetCampusId}::text)`;
    } catch (e) {
      const raw = String((e as { message?: string }).message ?? '');
      const code = (['learner_not_found', 'same_campus', 'campus_not_found', 'cross_organization'].find(
        (c) => raw.includes(c),
      ) ?? '') as
        | 'learner_not_found'
        | 'same_campus'
        | 'campus_not_found'
        | 'cross_organization'
        | '';
      if (code) {
        throw new BadRequestException(learnerRefusalMessage(learnerRefusalFromDbCode(code)));
      }
      throw e;
    }

    // 5. The learner's own login follows the record (STUDENT-role users only).
    if (learner.userId) {
      const login = await this.prisma.user.findUnique({
        where: { id: learner.userId },
        select: { id: true, role: true, campusId: true },
      });
      if (login && login.role === Role.STUDENT && login.campusId !== dto.targetCampusId) {
        // User RLS admits this tenant-less write (the same mechanics the
        // account moves rely on) — the moved row lands on the destination.
        await this.prisma.user.update({
          where: { id: login.id },
          data: { campusId: dto.targetCampusId },
        });
      }
    }

    await this.audit.write({
      campusId: dto.targetCampusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'student.transferred',
      entity: 'Student',
      entityId: id,
      meta: {
        before: { campusId: learner.campusId },
        after: { campusId: dto.targetCampusId },
        studentName: learner.name,
        lrn: learner.lrn,
        toCampusName: target.name,
        closedEnrollments,
      },
    });

    // One tolerant fan-out to the learner's login on the DESTINATION campus, so
    // the bell is there after their next sign-in.
    if (learner.userId) {
      await this.notifications.emit(
        dto.targetCampusId,
        [learner.userId],
        {
          type: 'ACCOUNT_TRANSFERRED',
          title: `Your learner record was moved to ${target.name}`,
          body: 'Sign out and back in if anything still shows your previous campus.',
          link: null,
        },
      );
    }

    const row = await withTenant(this.prisma, dto.targetCampusId, (tx) =>
      tx.student.findUniqueOrThrow({
        where: { id },
        select: this.learnerRowSelect(),
      }),
    );

    return {
      learner: toNetworkLearnerRow({
        ...row,
        campusName: target.name,
        enrollments: [...row.enrollments].sort(
          (a, b) =>
            (b.academicYear?.startsAt.getTime() ?? 0) -
            (a.academicYear?.startsAt.getTime() ?? 0),
        ),
      }),
      closedEnrollments,
    };
  }

  /* ------------------------------- helpers -------------------------------- */

  private ownCampus(caller: AuthUser): string {
    const own = tenantStorage.getStore()?.campusId ?? caller.campusId ?? null;
    if (!own) {
      throw new ForbiddenException(
        'Missing campus context — supply the x-tenant-id header.',
      );
    }
    return own;
  }

  /** Organization id for network-level accounts (single-org demo network). */
  private async callerOrgId(): Promise<string | null> {
    const org = await this.prisma.organization.findFirst({ select: { id: true } });
    return org?.id ?? null;
  }

  private scopeWhere(
    caller: AuthUser,
    query: ListUsersDto,
  ): Prisma.UserWhereInput {
    const where: Prisma.UserWhereInput = {};
    if (caller.role === Role.CAMPUS_ADMIN) {
      where.campusId = this.ownCampus(caller);
    } else if (query.campusId) {
      where.campusId = query.campusId;
    }
    if (query.role) where.role = query.role as Role;
    if (typeof query.active === 'boolean') where.active = query.active;
    if (query.q) {
      where.OR = [
        { name: { contains: query.q, mode: 'insensitive' } },
        { email: { contains: query.q, mode: 'insensitive' } },
      ];
    }
    return where;
  }

  private async byId(id: string): Promise<UserRow> {
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id },
      include: { campus: { select: { name: true } } },
    });
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      campusId: row.campusId,
      campusName: row.campus?.name ?? null,
      active: row.active,
      createdAt: row.createdAt,
    };
  }

  /**
   * The campuses the caller's learner surface may touch. Organization-clamped
   * like the users directory; campusId narrows further (and a foreign-campus
   * request simply yields an empty list rather than a leak).
   */
  private async networkCampuses(
    callerId: string,
    campusId?: string,
  ): Promise<Array<{ id: string; name: string }>> {
    const me = await this.prisma.user.findUnique({
      where: { id: callerId },
      select: { organizationId: true },
    });
    return this.prisma.campus.findMany({
      where: {
        ...(me?.organizationId ? { organizationId: me.organizationId } : {}),
        ...(campusId ? { id: campusId } : {}),
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  /** Shared select for a learner row + its foldable enrollment history. */
  private learnerRowSelect() {
    return {
      id: true,
      lrn: true,
      status: true,
      userId: true,
      campusId: true,
      person: { select: { firstName: true, middleName: true, lastName: true } },
      enrollments: {
        select: {
          status: true,
          section: { select: { name: true, gradeLevel: true, levelType: true } },
          academicYear: { select: { code: true, startsAt: true } },
        },
        take: 8,
      },
    };
  }

  /**
   * Locates ONE learner across the caller's campuses. Student is fail-closed
   * under RLS, so the row is found by probing each campus inside its own
   * tenant scope — two short transactions on this network — and the probe also
   * returns the active-enrollment count the transfer needs from the SOURCE
   * campus.
   */
  private async findNetworkLearner(
    callerId: string,
    studentId: string,
  ): Promise<{
    campusId: string;
    userId: string | null;
    lrn: string | null;
    name: string;
    activeEnrollments: number;
  } | null> {
    const campuses = await this.networkCampuses(callerId);
    for (const campus of campuses) {
      const found = await withTenant(this.prisma, campus.id, async (tx) => {
        const row = await tx.student.findUnique({
          where: { id: studentId },
          select: {
            campusId: true,
            userId: true,
            lrn: true,
            person: { select: { firstName: true, middleName: true, lastName: true } },
            enrollments: {
              where: { status: EnrollmentStatus.ENROLLED },
              select: { id: true },
            },
          },
        });
        if (!row) return null;
        return {
          campusId: row.campusId,
          userId: row.userId,
          lrn: row.lrn,
          name: [row.person.firstName, row.person.middleName, row.person.lastName]
            .filter((part) => !!part && part.trim().length > 0)
            .map((part) => part!.trim())
            .join(' '),
          activeEnrollments: row.enrollments.length,
        };
      });
      if (found) return found;
    }
    return null;
  }
}
