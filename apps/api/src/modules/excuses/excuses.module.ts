import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ExcusesController } from './excuses.controller';
import { ExcusesService } from './excuses.service';

/**
 * H4 excuse letters — parent submits (GuardianStudent-verified), faculty /
 * registrar / principal / campus admin decide, and an APPROVED letter moves
 * that student's attendance records for the date to EXCUSED.
 * Registered directly in app.module.ts (task 2-d ownership).
 */
@Module({
  imports: [AuthModule, AuditModule, NotificationsModule],
  controllers: [ExcusesController],
  providers: [ExcusesService],
  exports: [ExcusesService],
})
export class ExcusesModule {}
