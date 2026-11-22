import { Body, Controller, Delete, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { requireTenantCampusId } from '../../common/tenant-context';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { AnnounceDto, ListNotificationsQueryDto, PushInstallationDto } from './notifications.dto';
import { NotificationsService } from './notifications.service';

/**
 * The per-user notification inbox, mounted at /v1/notifications (registered in
 * app.module.ts).
 *
 * Read/mark routes carry NO @Roles on purpose: the RolesGuard passes when no
 * role metadata is set (the same convention ProfilesController uses on
 * GET/PATCH /profiles/me), so every signed-in role — student, parent, faculty,
 * staff — reads and sweeps their own inbox. Only the campus broadcast is
 * restricted.
 *
 * Route order is deliberate: the literal segments ('unread-count', 'read-all',
 * 'announce') are declared before the only parameterized route, POST /:id/read,
 * so a user id can never shadow them.
 */
@Controller('notifications')
@UseGuards(JwtAuthGuard, RolesGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  /** The caller's inbox — newest first, with total + unreadCount. */
  @Get()
  list(@Query() query: ListNotificationsQueryDto, @Req() req: { user: AuthUser }) {
    return this.notifications.listMine(requireTenantCampusId(), req.user.sub, {
      limit: query.limit,
      offset: query.offset,
      unreadOnly: query.unreadOnly === 'true',
    });
  }

  /** Cheap poll for the bell badge. */
  @Get('unread-count')
  unreadCount(@Req() req: { user: AuthUser }) {
    return this.notifications.unreadCount(requireTenantCampusId(), req.user.sub);
  }

  /** Register the current browser's FCM installation for this signed-in user. */
  @Post('push-installation')
  registerPushInstallation(
    @Body() dto: PushInstallationDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.notifications.registerPushInstallation(
      requireTenantCampusId(),
      req.user.sub,
      dto.fid,
    );
  }

  /** Remove only the current user's FCM installation from this campus. */
  @Delete('push-installation')
  removePushInstallation(
    @Body() dto: PushInstallationDto,
    @Req() req: { user: AuthUser },
  ) {
    return this.notifications.removePushInstallation(
      requireTenantCampusId(),
      req.user.sub,
      dto.fid,
    );
  }

  /** Sweep every unread row of the caller. */
  @Post('read-all')
  readAll(@Req() req: { user: AuthUser }) {
    return this.notifications.markAllRead(requireTenantCampusId(), req.user.sub);
  }

  /** Broadcast a campus announcement into every inbox on the campus. */
  @Post('announce')
  @Roles(Role.REGISTRAR, Role.CAMPUS_ADMIN, Role.SUPER_ADMIN)
  announce(@Body() dto: AnnounceDto, @Req() req: { user: AuthUser }) {
    return this.notifications.announce(requireTenantCampusId(), dto, req.user);
  }

  /** Mark one row read — a foreign or unknown id is a quiet no-op. */
  @Post(':id/read')
  markRead(@Param('id') id: string, @Req() req: { user: AuthUser }) {
    return this.notifications.markRead(requireTenantCampusId(), req.user.sub, id);
  }
}
