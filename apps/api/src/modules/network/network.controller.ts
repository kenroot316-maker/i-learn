import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser } from '../auth/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { NetworkService } from './network.service';

/**
 * The network console's read surface (Grok H8). Deliberately small: one
 * endpoint, read-only, network-scoped roles only. Campus-scoped roles have
 * their own overview (GET /academic/overview) — they do not need a diluted
 * copy of the network picture.
 */
@Controller('network')
@UseGuards(JwtAuthGuard, RolesGuard)
export class NetworkController {
  constructor(private readonly network: NetworkService) {}

  /** Per-campus fill / collection / attendance / at-risk + the totals row. */
  @Get('summary')
  @Roles(Role.SUPER_ADMIN, Role.HR_OFFICER)
  summary(@Req() req: { user: AuthUser }) {
    return this.network.summary(req.user);
  }
}
