import { Module } from '@nestjs/common';
import { AcademicModule } from '../modules/academic/academic.module';
import { AdmissionsModule } from '../modules/admissions/admissions.module';
import { AttendanceModule } from '../modules/attendance/attendance.module';
import { CollegeModule } from '../modules/college/college.module';
import { EnrollmentModule } from '../modules/enrollment/enrollment.module';
import { GradingModule } from '../modules/grading/grading.module';

/**
 * AGENT-ACADEMIC owns this file: register your modules (academic, enrollment,
 * attendance, grading) by adding them to `imports` below. Do not touch app.module.ts.
 *
 * The API is versioned globally (`/v1`), so these mount as /v1/academic/*,
 * /v1/enrollment/*, /v1/attendance/*, /v1/grading/* and /v1/admissions/*.
 * Admissions (M4) is the academic-registrar domain: the public intake portal
 * (/v1/admissions/public/*) and the registrar review desk (/v1/admissions/*).
 * CollegeModule (P39) mounts the college half of /v1/academic/* — departments,
 * courses, class officers.
 */
@Module({
  imports: [AcademicModule, AdmissionsModule, EnrollmentModule, AttendanceModule, GradingModule, CollegeModule],
})
export class AcademicPortalModule {}
