import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { FirebasePushService } from './firebase-push.service';

/**
 * The in-app notification inbox — per-user rows the web bell polls, plus the
 * emit() fan-out that other modules (excuses, grading, finance, announcements)
 * call to deliver events. Registered directly in app.module.ts (task 1-d
 * ownership); NotificationsService is exported so the orchestrator can wire
 * emitters without re-registering the module.
 */
@Module({
  imports: [AuthModule, AuditModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, FirebasePushService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
