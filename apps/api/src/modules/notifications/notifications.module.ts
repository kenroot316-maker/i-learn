import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { OutreachController } from './outreach.controller';
import { OutreachService } from './outreach.service';

/**
 * The in-app notification inbox — per-user rows the web bell polls, plus the
 * emit() fan-out that other modules (excuses, grading, finance, announcements)
 * call to deliver events. Registered directly in app.module.ts (task 1-d
 * ownership); NotificationsService is exported so the orchestrator can wire
 * emitters without re-registering the module.
 *
 * The outbound outreach half (Track A, item #11 H2) rides the same module:
 * OutreachService composes templates/batches/consent/providers and reuses
 * NotificationsService.emit() for the in-app copies, so the inbox stays the
 * system of record for every authored send. Both controllers mount on the
 * same /v1/notifications path — their route shapes cannot shadow each other
 * (see outreach.controller.ts's header note).
 */
@Module({
  imports: [AuthModule, AuditModule],
  controllers: [NotificationsController, OutreachController],
  providers: [NotificationsService, OutreachService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
