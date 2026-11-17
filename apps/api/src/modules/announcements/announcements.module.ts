import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AnnouncementsController } from './announcements.controller';

@Module({
  imports: [AuthModule, AuditModule, NotificationsModule],
  controllers: [AnnouncementsController],
})
export class AnnouncementsModule {}
