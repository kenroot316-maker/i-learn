import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { EnrollmentController } from './enrollment.controller';
import { EnrollmentPeriodsService } from './enrollment.periods.service';
import { EnrollmentService } from './enrollment.service';

/**
 * M3/M6 enrollment — directory, section assignment, batch enrollment, status
 * movement, 360° learner profile and DepEd SF1, plus the Wave 6 seasons
 * (periods / stats / masterlist / promote — C9/C10).
 * Registered only inside portals/academic-portal.module.ts.
 */
@Module({
  imports: [AuthModule, AuditModule],
  controllers: [EnrollmentController],
  providers: [EnrollmentService, EnrollmentPeriodsService],
  exports: [EnrollmentService],
})
export class EnrollmentModule {}
