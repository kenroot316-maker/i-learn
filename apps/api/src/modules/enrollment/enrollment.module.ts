import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { EnrollmentController } from './enrollment.controller';
import { EnrollmentService } from './enrollment.service';
import { EnrollmentPeriodsService } from './enrollment.periods.service';

/**
 * M3/M6 enrollment — directory, section assignment, batch enrollment, status
 * movement, 360° learner profile, DepEd SF1 — plus the Wave 6 seasons domain
 * (periods CRUD, stats, school-wide masterlist, promote) and the movement
 * ledger both write into.
 * Registered only inside portals/academic-portal.module.ts.
 */
@Module({
  imports: [AuthModule, AuditModule],
  controllers: [EnrollmentController],
  providers: [EnrollmentService, EnrollmentPeriodsService],
  exports: [EnrollmentService],
})
export class EnrollmentModule {}
