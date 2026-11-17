import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { AttendanceSessionsService } from './attendance-sessions.service';
import { AttendanceScansService } from './attendance-scans.service';

/**
 * M5/M7 attendance — daily/subject sheets, homeroom sheets, summaries and
 * DepEd SF2. Registered only inside portals/academic-portal.module.ts.
 *
 * Phase 2 adds two services beside the sheet: `AttendanceSessionsService` owns
 * roll-call windows (and reuses `AttendanceService.resolveScope` for the
 * ownership check rather than duplicating it), and `AttendanceScansService`
 * owns the scan hot path. The decision logic they share is pure and lives in
 * `attendance-scan.util.ts`, so it is unit-tested without a database.
 */
@Module({
  imports: [AuthModule, AuditModule],
  controllers: [AttendanceController],
  providers: [AttendanceService, AttendanceSessionsService, AttendanceScansService],
  exports: [AttendanceService, AttendanceSessionsService, AttendanceScansService],
})
export class AttendanceModule {}
