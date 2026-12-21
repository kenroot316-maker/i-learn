import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { AcademicController } from './academic.controller';
import { AcademicService } from './academic.service';
import { AtRiskService } from './reports.atrisk';
import { EarlyWarningController } from './reports.controller';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/**
 * M5/M6/M7 academic setup — years/terms, sections, subjects, faculty loads —
 * plus the DepEd report forms (Report card SF9, Promotion report SF5,
 * Promotion summary SF6) and the at-risk early-warning watchlist (Track C
 * C-b, item #13) with its CSV twin, built read-only from the grading and
 * attendance tables. Registered only inside portals/academic-portal.module.ts.
 */
@Module({
  imports: [AuthModule, AuditModule],
  controllers: [AcademicController, ReportsController, EarlyWarningController],
  providers: [AcademicService, ReportsService, AtRiskService],
  exports: [AcademicService],
})
export class AcademicModule {}
