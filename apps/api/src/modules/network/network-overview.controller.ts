import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser } from '../auth/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { NetworkOverviewService } from './network-overview.service';

/**
 * ROADMAP §5.5 — GET /v1/admin/network-overview.
 *
 * The SUPER_ADMIN cross-campus operations comparison: one row per campus
 * (active learners, faculty, this-week attendance, outstanding fees, collected
 * this month, unread inbox), each leg computed inside that campus's RLS tenant
 * session and merged — never a tenant-less aggregate. SUPER_ADMIN
 * only: HR_OFFICER keeps the seat-fill dashboard (/network/summary), and a
 * campus-scoped role has no business in a network-ops view (the RolesGuard
 * enforces what the nav merely hides).
 */
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
export class NetworkOverviewController {
  constructor(private readonly overviewService: NetworkOverviewService) {}

  @Get('network-overview')
  @Roles(Role.SUPER_ADMIN)
  overview(@Req() req: { user: AuthUser }) {
    return this.overviewService.overview(req.user);
  }
}
