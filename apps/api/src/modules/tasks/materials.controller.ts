import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsISO8601, IsNotEmpty, IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';
import { requireTenantCampusId } from '../../common/tenant-context';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { TasksService } from './tasks.service';

/* -------------------------------------------------------------------------- */
/* DTOs                                                                       */
/* -------------------------------------------------------------------------- */

export class CreateMaterialDto {
  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  body?: string | null;

  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'] })
  @MaxLength(2_000)
  linkUrl?: string | null;

  /** ISO date-time — when learners may see it. Null/absent = visible now. */
  @IsOptional()
  @IsISO8601()
  availableFrom?: string | null;
}

export class UpdateMaterialDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  body?: string | null;

  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'] })
  @MaxLength(2_000)
  linkUrl?: string | null;

  @IsOptional()
  @IsISO8601()
  availableFrom?: string | null;
}

/**
 * S22 course-page materials — the read/write surface for a load's materials.
 *
 * Lives beside the tasks controller on purpose: materials ARE course-page
 * content, gated by the same `tasks` feature flag and the SAME ownership fact
 * (`resolveLoad`, no `@Roles()` — a teacher manages their own loads, oversight
 * may read, exactly as the tasks controller documents). The learner projection
 * gets its own controller below so the URL reads honestly:
 * `/student/materials` is what a student sees, `/tasks/loads/:id/materials` is
 * what a teacher manages.
 *
 * **No route collisions with TasksController, by shape.** Every path here is
 * at least two segments past the `tasks` prefix (`loads/:id/materials`,
 * `materials/:id`), while TasksController's `:id` routes are exactly one —
 * Nest matches on segment count, so the two controllers cannot shadow each
 * other regardless of registration order.
 *
 * `linkUrl` is external-only (http/https) by design: media-module URLs are
 * short-lived signed links, so storing one here would rot. File attachments
 * belong to a follow-up slice with a real `mediaAssetId` FK that mints a
 * fresh signed URL per read.
 */
@Controller('tasks')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MaterialsController {
  constructor(private readonly tasks: TasksService) {}

  /** The author's view of one load's course page (archived included). */
  @Get('loads/:loadId/materials')
  list(@Param('loadId') loadId: string, @Req() req: { user: AuthUser }) {
    return this.tasks.loadMaterials(requireTenantCampusId(), req.user, loadId);
  }

  @Post('loads/:loadId/materials')
  create(
    @Param('loadId') loadId: string,
    @Body() dto: CreateMaterialDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.tasks.createMaterial(requireTenantCampusId(), req.user, loadId, {
      title: dto.title,
      body: dto.body,
      linkUrl: dto.linkUrl,
      availableFrom: dto.availableFrom,
    });
  }

  @Patch('materials/:id')
  update(@Param('id') id: string, @Body() dto: UpdateMaterialDto, @Req() req: { user: AuthUser }) {
    return this.tasks.updateMaterial(requireTenantCampusId(), req.user, id, {
      title: dto.title,
      body: dto.body,
      linkUrl: dto.linkUrl,
      availableFrom: dto.availableFrom,
    });
  }

  @Post('materials/:id/archive')
  archive(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.tasks.archiveMaterial(requireTenantCampusId(), req.user, id);
  }

  @Post('materials/:id/unarchive')
  unarchive(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.tasks.unarchiveMaterial(requireTenantCampusId(), req.user, id);
  }
}

/** The learner's course pages — visible materials across their classes. */
@Controller('student/materials')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MaterialsStudentController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  mine(@Req() req: { user: AuthUser }) {
    return this.tasks.studentMaterials(requireTenantCampusId(), req.user);
  }
}
