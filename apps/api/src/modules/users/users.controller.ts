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
import { Prisma, Role } from '@prisma/client';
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
import { AuthUser } from '../auth/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { AuditService } from '../audit/audit.service';
import { explicitPasswordError, generatePassword } from './passwords';

const NETWORK_ROLES: readonly Role[] = [Role.SUPER_ADMIN, Role.HR_OFFICER];

// Student and parent accounts are identities linked to protected school
// records. The generic user directory cannot create or re-role them: only a
// dedicated, verified account-linking workflow may do that.
const RECORD_LINKED_ROLES: readonly Role[] = [Role.STUDENT, Role.PARENT];

/**
 * Roles a campus admin may create/assign. Campus administrator seats are
 * network-governed: allowing a campus admin to mint another campus admin
 * would let a tenant delegate its own top-level authority without oversight.
 * Student/parent identities are excluded because they require verified links.
 */
const CAMPUS_ASSIGNABLE = Object.values(Role).filter(
  (r) =>
    !NETWORK_ROLES.includes(r) &&
    !RECORD_LINKED_ROLES.includes(r) &&
    r !== Role.CAMPUS_ADMIN,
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

  /** Explicit organization assignment for network-level accounts. */
  @IsOptional()
  @IsString()
  organizationId?: string | null;

  /**
   * Omitted = a strong password is generated for the account. The generated
   * value is returned ONCE, as `generatedPassword` in the create response,
   * exactly like an admissions tracking code — it is never stored in
   * plaintext and can never be produced again. There is deliberately no
   * default: a shared known password would be a network-wide credential.
   */
  @IsOptional()
  @IsString()
  @MinLength(10)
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

  /** Organization assignment for network-level accounts; SUPER_ADMIN only. */
  @IsOptional()
  @IsString()
  organizationId?: string | null;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  campusId: string | null;
  organizationId: string | null;
  organizationName: string | null;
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
 * User directory & account management (M2 slice). User/Campus carry no RLS
 * policies — visibility is enforced here: SUPER_ADMIN is global, HR_OFFICER
 * is organization-scoped, and CAMPUS_ADMIN is restricted to their own campus. Password
 * hashes never leave this module; a generated password is returned once, in
 * the response that issued it, and never again.
 */
@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Roles(Role.SUPER_ADMIN, Role.HR_OFFICER, Role.CAMPUS_ADMIN)
  async list(
    @Query() query: ListUsersDto,
    @Req() req: { user: AuthUser },
  ): Promise<UserRow[]> {
    let rows: Prisma.UserGetPayload<{
      include: {
        campus: { select: { name: true } };
        organization: { select: { name: true } };
      };
    }>[];
    if (req.user.role === Role.HR_OFFICER) {
      // Lock the HR account while resolving its organization and reading the
      // directory. A concurrent organization reassignment waits for this
      // request, while a reassignment that committed first invalidates it.
      rows = await this.prisma.$transaction(async (tx) => {
        const actors = await tx.$queryRaw<Array<{
          role: string;
          campusId: string | null;
          organizationId: string | null;
          active: boolean;
          sessionGeneration: number;
        }>>`
          SELECT "role", "campusId", "organizationId", "active", "sessionGeneration"
            FROM "User"
           WHERE "id" = ${req.user.sub}
           FOR SHARE
        `;
        const actor = actors[0];
        if (
          !actor ||
          !actor.active ||
          actor.role !== Role.HR_OFFICER ||
          actor.campusId !== null ||
          (req.user.sessionGeneration !== undefined &&
            actor.sessionGeneration !== req.user.sessionGeneration)
        ) {
          throw new ForbiddenException('Your account permissions changed. Refresh and try again.');
        }
        if (!actor.organizationId) {
          throw new ForbiddenException('Your network account is not assigned to an organization.');
        }
        const campuses = await tx.campus.findMany({
          where: { organizationId: actor.organizationId },
          select: { id: true },
        });
        const campusIds = campuses.map((campus) => campus.id);
        if (query.campusId && !campusIds.includes(query.campusId)) {
          throw new ForbiddenException('You cannot list users from another organization.');
        }
        return tx.user.findMany({
          where: this.scopeWhere(req.user, query, {
            organizationId: actor.organizationId,
            campusIds,
          }),
          include: {
            campus: { select: { name: true } },
            organization: { select: { name: true } },
          },
          orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
          take: 300,
        });
      });
    } else {
      rows = await this.prisma.user.findMany({
        where: this.scopeWhere(req.user, query),
        include: {
          campus: { select: { name: true } },
          organization: { select: { name: true } },
        },
        orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
        take: 300,
      });
    }
    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      campusId: row.campusId,
      organizationId: row.organizationId,
      organizationName: row.organization?.name ?? null,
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
    if (RECORD_LINKED_ROLES.includes(dto.role)) {
      throw new ForbiddenException(
        'Student and parent accounts must be created through a verified school-record linking workflow.',
      );
    }
    let campusId = dto.campusId ?? null;
    if (caller.role === Role.CAMPUS_ADMIN) {
      campusId = this.ownCampus(caller);
      if (!CAMPUS_ASSIGNABLE.includes(dto.role)) {
        throw new ForbiddenException(
          'Campus admins cannot create this role. Campus administrator and network roles are assigned by a SUPER_ADMIN.',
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

    // Apply the same minimum length and known-default refusal to newly
    // created accounts as to administrator password resets.
    if (dto.password !== undefined) {
      const problem = explicitPasswordError(dto.password);
      if (problem) throw new BadRequestException(problem);
    }

    // No default. An omitted password is generated, and the plaintext leaves
    // this module exactly once — in the response the caller is about to get.
    const password = dto.password ?? generatePassword();
    const generatedPassword = dto.password ? undefined : password;
    const passwordHash = await bcrypt.hash(password, 10);
    // Network-level accounts must have a deterministic organization. A
    // SUPER_ADMIN may explicitly choose one; the legacy default is retained
    // for existing single-organization account-creation screens.
    let orgId: string | null = null;
    if (!campusId) {
      orgId = dto.organizationId ?? await this.callerOrgId();
      if (!orgId) {
        throw new BadRequestException('Select an organization for this network-level account.');
      }
      const organization = await this.prisma.organization.findUnique({
        where: { id: orgId },
        select: { id: true },
      });
      if (!organization) throw new NotFoundException('Organization not found');
    }
    let created: { id: string };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        await this.lockActorForMutation(tx, caller);
        if (campusId) {
          const campusRows = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id"
              FROM "Campus"
             WHERE "id" = ${campusId}
             FOR SHARE
          `;
          if (!campusRows.length) throw new NotFoundException('Campus not found');
        }
        const account = await tx.user.create({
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
        await this.audit.writeInTransaction(tx, {
          campusId,
          userId: caller.sub,
          actorName: caller.name ?? caller.email,
          action: 'user.created',
          entity: 'User',
          entityId: account.id,
          meta: {
            email: dto.email,
            role: dto.role,
            passwordIssued: generatedPassword ? 'generated' : 'admin-set',
          },
        });
        return account;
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
    if (
      nextRole !== target.role &&
      (RECORD_LINKED_ROLES.includes(target.role) || RECORD_LINKED_ROLES.includes(nextRole))
    ) {
      throw new ForbiddenException(
        'Student and parent account roles cannot be changed outside a verified school-record linking workflow.',
      );
    }
    const networkRole = NETWORK_ROLES.includes(nextRole);

    if (caller.role === Role.CAMPUS_ADMIN) {
      const own = this.ownCampus(caller);
      if (target.campusId !== own) {
        throw new ForbiddenException(
          'Campus admins can only manage users on their own campus.',
        );
      }
      if (dto.role && !CAMPUS_ASSIGNABLE.includes(dto.role)) {
        throw new ForbiddenException(
          'Campus admins cannot assign this role. Campus administrator and network roles are assigned by a SUPER_ADMIN.',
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

    if (dto.organizationId !== undefined && caller.role !== Role.SUPER_ADMIN) {
      throw new ForbiddenException('Only a SUPER_ADMIN may assign a network account organization.');
    }

    let nextOrganizationId: string | null = target.organizationId ?? null;
    if (networkRole) {
      nextOrganizationId = dto.organizationId ?? target.organizationId;
      if (!nextOrganizationId) {
        throw new BadRequestException('Select an organization for this network-level account.');
      }
      const organization = await this.prisma.organization.findUnique({
        where: { id: nextOrganizationId },
        select: { id: true },
      });
      if (!organization) throw new NotFoundException('Organization not found');
    } else {
      // Campus-scoped accounts are authorized through their campus, not a
      // stale network assignment. Clear the organization relation on demotion
      // so HR cannot retain visibility after the account moves to another org.
      nextOrganizationId = null;
    }

    // Use scalar compare-and-swap rather than a blind update by id. The
    // authorization decision above is valid only while the target remains in
    // the same role, campus, organization, and active/session state.
    const scopeChanged =
      nextRole !== target.role ||
      nextCampusId !== target.campusId ||
      nextOrganizationId !== target.organizationId ||
      (dto.active !== undefined && dto.active !== target.active);
    const data: Prisma.UserUncheckedUpdateManyInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.role !== undefined) data.role = dto.role;
    if (dto.active !== undefined) data.active = dto.active;
    data.campusId = nextCampusId;
    data.organizationId = nextOrganizationId;
    if (scopeChanged) data.sessionGeneration = { increment: 1 };

    await this.prisma.$transaction(async (tx) => {
      await this.lockActorForMutation(tx, caller);
      if (nextCampusId) {
        // Serialize the assignment with campus deletion/tenant maintenance.
        // The campus row remains stable until the account mutation commits.
        const campusRows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
            FROM "Campus"
           WHERE "id" = ${nextCampusId}
           FOR SHARE
        `;
        if (!campusRows.length) throw new NotFoundException('Campus not found');
      }
      const changed = await tx.user.updateMany({
        where: {
          id,
          role: target.role,
          campusId: target.campusId,
          organizationId: target.organizationId,
          active: target.active,
          sessionGeneration: target.sessionGeneration,
        },
        data,
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          'The account changed while this update was being processed. Refresh and try again.',
        );
      }
      await this.audit.writeInTransaction(tx, {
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
            ...(nextOrganizationId !== target.organizationId
              ? { organizationId: nextOrganizationId }
              : {}),
          },
        },
      });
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
    const target = await this.prisma.user.findUnique({
      where: { id },
      include: { campus: { select: { organizationId: true } } },
    });
    if (!target) throw new NotFoundException('User not found');

    let hrOrganizationId: string | null = null;
    if (caller.role === Role.HR_OFFICER) {
      const account = await this.prisma.user.findUnique({
        where: { id: caller.sub },
        select: { organizationId: true },
      });
      if (!account?.organizationId) {
        throw new ForbiddenException('Your network account is not assigned to an organization.');
      }
      hrOrganizationId = account.organizationId;
      if (target.campus?.organizationId !== hrOrganizationId) {
        throw new ForbiddenException('You can only reset passwords for users in your organization.');
      }
    }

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

    // Self-service password changes use PATCH /auth/password. This endpoint
    // administers other accounts only, so keep self-reset prohibited here.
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
    // Re-check the exact credential and authorization scope that were read
    // above. A competing reset, self-service password change, role change, or
    // campus/organization move must not be overwritten using stale authority.
    const changed = await this.prisma.$transaction(async (tx) => {
      const actor = await this.lockActorForMutation(tx, caller);
      if (caller.role === Role.HR_OFFICER && hrOrganizationId) {
        // Keep the HR authority and target campus in the same organization
        // for the entire mutation. The actor row is already locked and checked.
        if (actor.organizationId !== hrOrganizationId) {
          throw new ForbiddenException('Your network account organization changed. Refresh and try again.');
        }

        const campusRows = target.campusId
          ? await tx.$queryRaw<Array<{ id: string }>>`
              SELECT "id"
                FROM "Campus"
               WHERE "id" = ${target.campusId}
                 AND "organizationId" = ${hrOrganizationId}
               FOR SHARE
            `
          : [];
        if (!campusRows.length) {
          throw new ForbiddenException('You can only reset passwords for users in your organization.');
        }
      }

      const changed = await tx.user.updateMany({
        where: {
          id,
          passwordHash: target.passwordHash,
          sessionGeneration: target.sessionGeneration,
          role: target.role,
          campusId: target.campusId,
          organizationId: target.organizationId,
        },
        data: {
          passwordHash,
          sessionGeneration: { increment: 1 },
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          'The account changed during this reset. Refresh the account and try again.',
        );
      }
      await this.audit.writeInTransaction(tx, {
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
      return changed;
    });
    return explicit === undefined ? { generatedPassword: password } : {};
  }

  /* ------------------------------- helpers -------------------------------- */

  /**
   * Serialize privileged account mutations against caller deactivation,
   * role changes, and campus reassignment. JWT authorization is refreshed at
   * request start; this row lock keeps that authority valid until commit.
   */
  private async lockActorForMutation(
    tx: Prisma.TransactionClient,
    caller: AuthUser,
  ): Promise<{
    role: string;
    campusId: string | null;
    organizationId: string | null;
    active: boolean;
    sessionGeneration: number;
  }> {
    const rows = await tx.$queryRaw<Array<{
      role: string;
      campusId: string | null;
      organizationId: string | null;
      active: boolean;
      sessionGeneration: number;
    }>>`
      SELECT "role", "campusId", "organizationId", "active", "sessionGeneration"
        FROM "User"
       WHERE "id" = ${caller.sub}
       FOR SHARE
    `;
    const actor = rows[0];
    if (
      !actor ||
      !actor.active ||
      actor.role !== caller.role ||
      actor.campusId !== (caller.campusId ?? null) ||
      (caller.sessionGeneration !== undefined &&
        actor.sessionGeneration !== caller.sessionGeneration)
    ) {
      throw new ForbiddenException('Your account permissions changed. Refresh and try again.');
    }
    if (caller.role === Role.CAMPUS_ADMIN && actor.campusId !== this.ownCampus(caller)) {
      throw new ForbiddenException('Your campus assignment changed. Refresh and try again.');
    }
    return actor;
  }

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
    // Preserve the old implicit assignment only for a genuinely single-org
    // installation. In a multi-org network, an unordered findFirst silently
    // assigns a new HR account to an arbitrary tenant.
    const organizations = await this.prisma.organization.findMany({
      select: { id: true },
      take: 2,
    });
    return organizations.length === 1 ? organizations[0].id : null;
  }

  private scopeWhere(
    caller: AuthUser,
    query: ListUsersDto,
    organization?: { organizationId?: string; campusIds?: string[] },
  ): Prisma.UserWhereInput {
    const where: Prisma.UserWhereInput = {};
    if (caller.role === Role.CAMPUS_ADMIN) {
      where.campusId = this.ownCampus(caller);
    } else if (query.campusId) {
      where.campusId = query.campusId;
    }
    const and: Prisma.UserWhereInput[] = [];
    if (caller.role === Role.HR_OFFICER && organization?.organizationId) {
      and.push({
        OR: [
          { organizationId: organization.organizationId },
          { campusId: { in: organization.campusIds ?? [] } },
        ],
      });
    }
    if (query.role) where.role = query.role as Role;
    if (typeof query.active === 'boolean') where.active = query.active;
    if (query.q) {
      and.push({
        OR: [
          { name: { contains: query.q, mode: 'insensitive' } },
          { email: { contains: query.q, mode: 'insensitive' } },
        ],
      });
    }
    if (and.length) where.AND = and;
    return where;
  }

  private async byId(id: string): Promise<UserRow> {
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id },
      include: {
        campus: { select: { name: true } },
        organization: { select: { name: true } },
      },
    });
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      campusId: row.campusId,
      organizationId: row.organizationId,
      organizationName: row.organization?.name ?? null,
      campusName: row.campus?.name ?? null,
      active: row.active,
      createdAt: row.createdAt,
    };
  }
}
