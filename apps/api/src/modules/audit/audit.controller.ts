import { Controller, Get, Header, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Response } from 'express';
import { AuthUser } from '../auth/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { AuditService, auditToCsv, EXPORT_LIMIT } from './audit.service';

export class ListAuditDto {
  /** Matches actorName / action / entity (case-insensitive contains). */
  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsString()
  entity?: string;

  @IsOptional()
  @IsString()
  action?: string;

  /** Network-level callers may narrow to one campus. */
  @IsOptional()
  @IsString()
  campusId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;
}

export class ExportAuditDto {
  /** Same filters as GET /audit — an export answers the same question, on paper. */
  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsString()
  entity?: string;

  @IsOptional()
  @IsString()
  action?: string;

  @IsOptional()
  @IsString()
  campusId?: string;
}

/**
 * Governance audit log — searchable activity feed for the admin console.
 * Visibility: SUPER_ADMIN/HR_OFFICER see campus and network history for
 * their organization at event time; CAMPUS_ADMIN and PRINCIPAL (C5) see only
 * their own campus. Ordering: createdAt desc.
 */
@Controller('audit')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Roles(Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.HR_OFFICER, Role.PRINCIPAL)
  list(@Query() query: ListAuditDto, @Req() req: { user: AuthUser }) {
    return this.audit.readVisible(req.user, {
      q: query.q,
      entity: query.entity,
      action: query.action,
      campusId: query.campusId,
      limit: query.limit,
    });
  }

  /**
   * The same feed as a CSV download (apiText()/downloadText() shape) — C5.
   * Same filters, same role scope, capped at EXPORT_LIMIT rows so an
   * unbounded export cannot walk the whole trail in one request.
   */
  @Get('export')
  @Roles(Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.HR_OFFICER, Role.PRINCIPAL)
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(
    @Query() query: ExportAuditDto,
    @Req() req: { user: AuthUser },
    @Res({ passthrough: true }) res: Response,
  ) {
    // The ceiling parameter is what makes EXPORT_LIMIT the effective cap —
    // the default 500 belongs to the interactive list, not a file download.
    const rows = await this.audit.readVisible(
      req.user,
      {
        q: query.q,
        entity: query.entity,
        action: query.action,
        campusId: query.campusId,
        limit: EXPORT_LIMIT,
      },
      EXPORT_LIMIT,
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="audit-export-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    return auditToCsv(
      rows.map((row) => ({
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        campusId: row.campusId,
        actorName: row.actorName,
        action: row.action,
        entity: row.entity,
        entityId: row.entityId,
        meta: row.meta,
      })),
    );
  }
}
