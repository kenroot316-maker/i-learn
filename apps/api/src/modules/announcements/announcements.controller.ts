import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { ROLE_KEYS } from '@aass/shared';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  Max,
} from 'class-validator';
import { tenantStorage } from '../../common/tenant-context';
import { withTenant } from '../../common/with-tenant';
import { PrismaService } from '../../common/prisma.service';
import { AuthUser } from '../auth/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  isSuspensionActive,
  isSuspensionAnnouncement,
  suspensionBody,
  suspensionDayOf,
  suspensionTitle,
} from './suspension.util';

const AUDIENCE_VALUES = ['ALL', ...ROLE_KEYS] as const;

/** Every authenticated role may read announcements — all portals consume this. */
const ALL_ROLES = Object.values(Role);

export class ListAnnouncementsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  /**
   * `?suspension=1` — only ACTIVE class-suspension notices (title-prefix
   * convention, see suspension.util.ts), newest first. Reads stay role-scoped
   * exactly like the plain list.
   */
  @IsOptional()
  @IsIn(['1'], { message: 'suspension must be 1' })
  suspension?: string;
}

export class CreateAnnouncementDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  body!: string;

  /** Role keys from @aass/shared (or "ALL"). Defaults to ["ALL"]. */
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(AUDIENCE_VALUES as unknown as string[], { each: true })
  audience?: string[];

  /** Null/omitted = network-wide (SUPER_ADMIN only); set = campus-scoped. */
  @IsOptional()
  @IsString()
  campusId?: string | null;

  @IsOptional()
  @IsBoolean()
  pinned?: boolean;
}

/**
 * POST /announcements/suspension — the typhoon/suspension-of-classes broadcast.
 * Builds the title from the day (title-prefix convention, no schema change):
 * the reason becomes the body plus a standardized honest closing line. Campus
 * roles post to their own campus; SUPER_ADMIN may target one campus or omit
 * `campusId` for network-wide (their own campus is null = network).
 */
export class CreateSuspensionDto {
  /** The suspended day as an ISO calendar day (Asia/Manila), 'YYYY-MM-DD'. */
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be an ISO day (YYYY-MM-DD)' })
  date!: string;

  /** Why classes are suspended — becomes the body, shown on every portal banner. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason!: string;

  /** Optional level labels (e.g. ["JHS", "SHS"]) — informational, rendered in the body. */
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  levels?: string[];

  /** SUPER_ADMIN only: publish to one campus; omit for network-wide. */
  @IsOptional()
  @IsString()
  campusId?: string | null;
}

/**
 * M12 Communication slice — network + campus announcements.
 *
 * RLS: Announcement carries FORCE RLS with a "campusId IS NULL OR = tenant"
 * policy, so campus-scoped reads/writes go through withTenant() and
 * network-wide (campusId null) writes run outside tenant scope.
 *
 * Cross-agent contract for GET /v1/announcements (do not change the shape):
 * Array<{ id, title, body, audience: string[], pinned, publishedAt, authorName, scope: 'network'|'campus' }>
 */
@Controller('announcements')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AnnouncementsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get()
  @Roles(...ALL_ROLES)
  async list(@Query() query: ListAnnouncementsDto, @Req() req: { user: AuthUser }) {
    const caller = req.user;
    const suspensionOnly = query.suspension === '1';
    // Suspension reads widen the default window so an old-but-current notice is
    // not pushed off page one by pinned posts (announcement volumes are tiny).
    const take = suspensionOnly
      ? Math.min(Math.max(query.limit ?? 100, 100), 200)
      : Math.min(Math.max(query.limit ?? 50, 1), 200);
    const where: Prisma.AnnouncementWhereInput = {
      OR: [{ audience: { has: 'ALL' } }, { audience: { has: caller.role } }],
    };
    const orderBy = suspensionOnly
      ? [{ publishedAt: 'desc' as const }]
      : [{ pinned: 'desc' as const }, { publishedAt: 'desc' as const }];
    const include = { author: { select: { name: true } } };

    const campusId = tenantStorage.getStore()?.campusId ?? null;
    const rows = campusId
      ? await withTenant(this.prisma, campusId, (tx) =>
          tx.announcement.findMany({ where, orderBy, take, include }),
        )
      : // No tenant context → RLS only exposes network-wide rows.
        await this.prisma.announcement.findMany({ where, orderBy, take, include });

    // The suspension filter deliberately runs in the service, not the DB
    // where-clause: "active" needs the Manila-day comparison and the lenient
    // title parser from suspension.util.ts. Fetch recent + filter in memory is
    // the simple, index-free choice at these volumes (a campus has dozens of
    // announcements, not thousands).
    const visible = suspensionOnly
      ? rows.filter((row) => isSuspensionAnnouncement(row) && isSuspensionActive(row))
      : rows;
    return visible.map((row) => this.toContract(row));
  }

  @Post()
  @Roles(Role.SUPER_ADMIN, Role.CAMPUS_ADMIN)
  async create(@Body() dto: CreateAnnouncementDto, @Req() req: { user: AuthUser }) {
    const caller = req.user;
    let campusId: string | null;
    if (caller.role === Role.CAMPUS_ADMIN) {
      campusId = tenantStorage.getStore()?.campusId ?? caller.campusId ?? null;
      if (!campusId) {
        throw new ForbiddenException('Campus admins can only publish to their own campus.');
      }
    } else {
      campusId = dto.campusId ?? null;
      // Re-audit #78: the SA campus target is validated (exists + org fence)
      // before any write — never trusted raw from the DTO.
      if (campusId) await this.assertCampusTarget(campusId, caller);
    }

    const data = {
      campusId,
      authorId: caller.sub,
      title: dto.title,
      body: dto.body,
      audience: dto.audience?.length ? dto.audience : ['ALL'],
      pinned: dto.pinned ?? false,
    };
    const include = { author: { select: { name: true } } };
    // Network-wide writes must run OUTSIDE withTenant (WITH CHECK allows null
    // campusId only without a tenant session); campus rows via withTenant.
    const row = campusId
      ? await withTenant(this.prisma, campusId, (tx) =>
          tx.announcement.create({ data, include }),
        )
      : await this.prisma.announcement.create({ data, include });

    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'announcement.published',
      entity: 'Announcement',
      entityId: row.id,
      meta: { title: row.title, audience: row.audience, scope: campusId ? 'campus' : 'network' },
    });
    // In-app notification (PO wave 2.1): campus announcements land in every
    // audience member's inbox, mirroring the portal-visibility rule. Network
    // rows (campusId null) have no single tenant to fan out into — they stay
    // portal-only. Best-effort.
    if (campusId) {
      try {
        await this.notifications.announceToAudience(campusId, row.audience, {
          type: 'ANNOUNCEMENT',
          title: row.title,
          body: row.body.slice(0, 160),
          link: '/dashboard',
        });
      } catch {
        // Notifications are best-effort.
      }
    }
    return this.toContract(row);
  }

  /**
   * POST /announcements/suspension — the typhoon/suspension-of-classes broadcast
   * (#1 PH-relevant emergency). Creates a PINNED, all-audience Announcement
   * whose title carries the '[SUSPENSION] ' prefix (schema-frozen convention;
   * see suspension.util.ts). Idempotency nicety: an exact duplicate for the same
   * campus + day is rejected with 409 — matched on the deterministic title (no
   * upsert: Announcement has no unique key over (title, campusId) and
   * `campusId` is nullable, so uniqueness can only be enforced read-then-write).
   * Delivery honesty: this posts to all school portals — no SMS/email exists.
   */
  @Post('suspension')
  @Roles(Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR, Role.PRINCIPAL)
  async createSuspension(
    @Body() dto: CreateSuspensionDto,
    @Req() req: { user: AuthUser },
  ) {
    const caller = req.user;
    let campusId: string | null;
    if (caller.role === Role.SUPER_ADMIN) {
      // The author's own campus is null (network scope), so the default is
      // network-wide; a SUPER_ADMIN may narrow the broadcast to one campus.
      campusId = dto.campusId ?? null;
      // Re-audit #78: same fence as create — the explicit target must exist
      // and stay inside the caller's organization.
      if (campusId) await this.assertCampusTarget(campusId, caller);
    } else {
      campusId = tenantStorage.getStore()?.campusId ?? caller.campusId ?? null;
      if (!campusId) {
        throw new ForbiddenException('Campus staff can only post suspensions to their own campus.');
      }
    }

    let title: string;
    try {
      title = suspensionTitle(dto.date); // also rejects impossible calendar days
    } catch {
      throw new BadRequestException('Invalid date — expected a real calendar day (YYYY-MM-DD).');
    }

    // Duplicate check scoped exactly like the write: campus rows inside
    // withTenant (RLS), network rows (campusId null) outside it. `where:
    // { title, campusId }` matches equality for a string and IS NULL for null.
    const existing = campusId
      ? await withTenant(this.prisma, campusId, (tx) =>
          tx.announcement.findFirst({ where: { title, campusId }, select: { id: true } }),
        )
      : await this.prisma.announcement.findFirst({
          where: { title, campusId: null },
          select: { id: true },
        });
    if (existing) {
      throw new ConflictException(
        'A class suspension notice for this date has already been posted.',
      );
    }

    const data = {
      campusId,
      authorId: caller.sub,
      title,
      body: suspensionBody(dto.reason, dto.levels),
      audience: ['ALL'],
      pinned: true,
    };
    const include = { author: { select: { name: true } } };
    const row = campusId
      ? await withTenant(this.prisma, campusId, (tx) =>
          tx.announcement.create({ data, include }),
        )
      : await this.prisma.announcement.create({ data, include });

    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'announcement.suspension',
      entity: 'Announcement',
      entityId: row.id,
      meta: {
        date: dto.date,
        title: row.title,
        levels: dto.levels ?? null,
        scope: campusId ? 'campus' : 'network',
      },
    });
    // Suspension of classes is the #1 PH-relevant broadcast — it MUST reach
    // every inbox on the campus, not just the portal banner. Campus rows fan
    // out to everyone ('ALL' audience); network rows stay portal-only.
    if (campusId) {
      try {
        await this.notifications.announceToAudience(campusId, ['ALL'], {
          type: 'ANNOUNCEMENT',
          title: row.title,
          body: row.body.slice(0, 160),
          link: '/dashboard',
        });
      } catch {
        // Notifications are best-effort.
      }
    }
    // suspensionDate saves every consumer from re-parsing the title.
    return { ...this.toContract(row), suspensionDate: dto.date };
  }

  /**
   * GET /announcements/suspension/active — the cheap poll every portal banner
   * uses. Returns AT MOST the latest suspension still in force for the caller's
   * tenant (own campus rows via RLS + network-wide rows), or null. "In force" =
   * its Manila day is today or later (posted in advance is fine; yesterday's
   * suspension is over). Every authenticated role may call it.
   */
  @Get('suspension/active')
  @Roles(...ALL_ROLES)
  async activeSuspension(@Req() req: { user: AuthUser }) {
    const caller = req.user;
    const where: Prisma.AnnouncementWhereInput = {
      OR: [{ audience: { has: 'ALL' } }, { audience: { has: caller.role } }],
    };
    const orderBy = [{ publishedAt: 'desc' as const }];
    const include = { author: { select: { name: true } } };
    const campusId = tenantStorage.getStore()?.campusId ?? null;

    const rows = campusId
      ? await withTenant(this.prisma, campusId, (tx) =>
          tx.announcement.findMany({ where, orderBy, take: 50, include }),
        )
      : await this.prisma.announcement.findMany({ where, orderBy, take: 50, include });

    // Newest first — the first active row IS the latest active suspension.
    const row = rows.find((candidate) => isSuspensionActive(candidate));
    if (!row) return null;
    return { ...this.toContract(row), suspensionDate: suspensionDayOf(row) };
  }

  @Delete(':id')
  @HttpCode(200)
  @Roles(...ALL_ROLES)
  async remove(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    const caller = req.user;
    const ownCampus = tenantStorage.getStore()?.campusId ?? caller.campusId ?? null;

    // Locate the row in the scope that can see it (RLS hides other campuses).
    let row: { id: string; campusId: string | null; authorId: string; title: string } | null = null;
    let scopeCampusId: string | null = null;

    const plain = await this.prisma.announcement.findUnique({ where: { id } });
    if (plain) {
      row = plain;
    } else if (caller.role === Role.SUPER_ADMIN) {
      // Re-audit #78: organization fence — the probe enumerates only the
      // caller's own org's campuses (network.service pattern), so an
      // org-bound SA cannot delete into another organization's scope.
      const me = await this.prisma.user.findUnique({
        where: { id: caller.sub },
        select: { organizationId: true },
      });
      const campuses = await this.prisma.campus.findMany({
        where: me?.organizationId ? { organizationId: me.organizationId } : undefined,
        select: { id: true },
      });
      for (const campus of campuses) {
        const found = await withTenant(this.prisma, campus.id, (tx) =>
          tx.announcement.findUnique({ where: { id } }),
        );
        if (found) {
          row = found;
          scopeCampusId = campus.id;
          break;
        }
      }
    } else if (ownCampus) {
      const found = await withTenant(this.prisma, ownCampus, (tx) =>
        tx.announcement.findUnique({ where: { id } }),
      );
      if (found && found.campusId === ownCampus) {
        row = found;
        scopeCampusId = ownCampus;
      }
    }

    if (!row) throw new NotFoundException('Announcement not found');

    const isCampusAdminOfOwner =
      caller.role === Role.CAMPUS_ADMIN && !!row.campusId && row.campusId === ownCampus;
    if (caller.role !== Role.SUPER_ADMIN && row.authorId !== caller.sub && !isCampusAdminOfOwner) {
      throw new ForbiddenException('Only the author, a network admin, or the owning campus admin can delete an announcement.');
    }

    if (scopeCampusId) {
      await withTenant(this.prisma, scopeCampusId, (tx) => tx.announcement.delete({ where: { id } }));
    } else {
      await this.prisma.announcement.delete({ where: { id } });
    }

    await this.audit.write({
      campusId: scopeCampusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'announcement.deleted',
      entity: 'Announcement',
      entityId: id,
      meta: { title: row.title },
    });
    return { ok: true };
  }

  /**
   * Re-audit #78: a SUPER_ADMIN's explicit campus target is validated before
   * any write — a nonexistent campusId would otherwise surface as an FK 500,
   * and a foreign organization's campus would receive another org's
   * broadcast. Cross-org targeting is a 400 (the assertFlagsCopySource
   * precedent in tenancy.rules.ts).
   */
  private async assertCampusTarget(campusId: string, caller: AuthUser): Promise<void> {
    const [campus, me] = await Promise.all([
      this.prisma.campus.findUnique({
        where: { id: campusId },
        select: { id: true, organizationId: true },
      }),
      this.prisma.user.findUnique({
        where: { id: caller.sub },
        select: { organizationId: true },
      }),
    ]);
    if (!campus) throw new BadRequestException('Campus not found.');
    if (me?.organizationId && campus.organizationId !== me.organizationId) {
      throw new BadRequestException('Campus belongs to a different organization.');
    }
  }

  /** Map to the fixed cross-agent response shape. */
  private toContract(row: {
    id: string;
    campusId: string | null;
    title: string;
    body: string;
    audience: string[];
    pinned: boolean;
    publishedAt: Date;
    author: { name: string } | null;
  }) {
    return {
      id: row.id,
      title: row.title,
      body: row.body,
      audience: row.audience,
      pinned: row.pinned,
      publishedAt: row.publishedAt.toISOString(),
      authorName: row.author?.name ?? 'Unknown',
      scope: row.campusId ? ('campus' as const) : ('network' as const),
    };
  }
}
