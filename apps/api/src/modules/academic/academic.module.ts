import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { AcademicController } from './academic.controller';
import { AcademicService } from './academic.service';
import { AtRiskService } from './reports.atrisk';
import { CampusPulseService } from './campus-pulse';
import { CollegeController } from './academic.college.controller';
import { CollegeService } from './academic.college.service';
import { EarlyWarningController } from './reports.controller';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/**
 * M5/M6/M7 academic setup — years/terms, sections, subjects, faculty loads —
 * the DepEd report forms (Report card SF9, Promotion report SF5, Promotion
 * summary SF6), the college structure (P39, item #8): departments, courses
 * and class officers, the Campus Pulse leadership aggregate (M14-lite,
 * item #9) with its accreditor-pack CSV twin, and the at-risk early-warning
 * watchlist (Track C C-b, item #13) with its CSV twin.
 * Registered only inside portals/academic-portal.module.ts.
 */
@Module({
  imports: [AuthModule, AuditModule],
  controllers: [AcademicController, ReportsController, EarlyWarningController, CollegeController],
  providers: [AcademicService, ReportsService, AtRiskService, CollegeService, CampusPulseService],
  exports: [AcademicService],
})
export class AcademicModule {}
