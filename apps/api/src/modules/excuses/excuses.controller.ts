import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { requireTenantCampusId } from '../../common/tenant-context';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CreateExcuseDto, DecideExcuseDto, ListExcusesQueryDto } from './excuses.dto';
import { ExcusesService, EXCUSE_REVIEWER_ROLES } from './excuses.service';

/**
 * H4 excuse letters — a parent files for their child (a student may file for
 * themselves), staff decides, and an approval flips attendance to EXCUSED.
 * Mounted at /v1/excuses (registered in app.module.ts).
 *
 * Routes are ordered deliberately: 'mine' before the parameterless list is not
 * required (different paths), but POST /:id/decide only exists under POST, so
 * GET /mine can never collide with a GET /:id — which is why there is no
 * GET /:id at all.
 */
@Controller('excuses')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ExcusesController {
  constructor(private readonly excuses: ExcusesService) {}

  /** A parent files for one of their children; a student files for themselves. */
  @Post()
  @Roles(Role.PARENT, Role.STUDENT, Role.SUPER_ADMIN)
  submit(@Body() dto: CreateExcuseDto, @Req() req: { user: AuthUser }) {
    return this.excuses.submit(requireTenantCampusId(), dto, req.user);
  }

  /** Review queue (staff), a parent's children, or a student's own letters. */
  @Get()
  @Roles(...EXCUSE_REVIEWER_ROLES, Role.PARENT, Role.STUDENT)
  list(@Query() query: ListExcusesQueryDto, @Req() req: { user: AuthUser }) {
    return this.excuses.list(requireTenantCampusId(), query, req.user);
  }

  /** Badge counts (pending / approved / rejected / backfilled) — no rows, two aggregates. */
  @Get('summary')
  @Roles(...EXCUSE_REVIEWER_ROLES, Role.PARENT)
  summary(@Req() req: { user: AuthUser }) {
    return this.excuses.summary(requireTenantCampusId(), req.user);
  }

  /** The parent's own submissions and their statuses. */
  @Get('mine')
  @Roles(Role.PARENT)
  mine(@Req() req: { user: AuthUser }) {
    return this.excuses.mine(requireTenantCampusId(), req.user);
  }

  /** Adviser/registrar/admin verdict — approval excused the day's attendance. */
  @Post(':id/decide')
  @Roles(...EXCUSE_REVIEWER_ROLES)
  decide(
    @Param('id') id: string,
    @Body() dto: DecideExcuseDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.excuses.decide(requireTenantCampusId(), id, dto, req.user);
  }
}
