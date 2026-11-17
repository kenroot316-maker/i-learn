import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { GradingController } from './grading.controller';
import { GradingService } from './grading.service';

/**
 * M6/M7 grading — DepEd WW/PT/QA transmutation (Basic Ed), CHED FINAL
 * equivalents (College), gradebook sheet, score entry and the term lock.
 * Registered only inside portals/academic-portal.module.ts.
 */
@Module({
  imports: [AuthModule, AuditModule, NotificationsModule],
  controllers: [GradingController],
  providers: [GradingService],
  exports: [GradingService],
})
export class GradingModule {}
