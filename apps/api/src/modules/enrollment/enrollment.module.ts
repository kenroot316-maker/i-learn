import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { EnrollmentController } from './enrollment.controller';
import { EnrollmentService } from './enrollment.service';

/**
 * M3/M6 enrollment — directory, section assignment, batch enrollment, status
 * movement, 360° learner profile and DepEd SF1.
 * Registered only inside portals/academic-portal.module.ts.
 */
@Module({
  imports: [AuthModule, AuditModule],
  controllers: [EnrollmentController],
  providers: [EnrollmentService],
  exports: [EnrollmentService],
})
export class EnrollmentModule {}
