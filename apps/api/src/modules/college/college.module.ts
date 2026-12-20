import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { CollegeController } from './college.controller';
import { CollegeService } from './college.service';

/**
 * College structure (P39) — departments, courses (degree programs) and class
 * officers, ported from the legacy SFC-CSR. Routes mount under /v1/academic/*
 * beside the AcademicModule's setup surface (no path collisions: departments,
 * courses, officers, department-students, sections/:id/roster are new names).
 * Registered only inside portals/academic-portal.module.ts.
 */
@Module({
  imports: [AuthModule, AuditModule],
  controllers: [CollegeController],
  providers: [CollegeService],
  exports: [CollegeService],
})
export class CollegeModule {}
