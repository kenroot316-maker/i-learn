import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { GradingModule } from '../grading/grading.module';
import { MaterialsController, MaterialsStudentController } from './materials.controller';
import { MaterialsService } from './materials.service';
import { TasksController, TasksStudentController } from './tasks.controller';
import { TasksService } from './tasks.service';

/**
 * Academic tasks (M17) — teacher-authored coursework.
 *
 * Imports AuthModule for the JwtService that JwtAuthGuard verifies with,
 * AuditModule for AuditService, and GradingModule so the gradebook bridge
 * (`pushComponentAggregate`) is reached through its owning service rather than
 * reimplemented here. PrismaService arrives from the @Global PrismaModule.
 *
 * AuditModule is imported explicitly rather than assumed through GradingModule:
 * a module only receives what its own imports export, so borrowing a transitive
 * provider is a boot-time failure waiting to happen (it was, once).
 *
 * **Why the audit rows are written after the transaction, unlike elections.**
 * Election mutations write audit rows inside the caller's transaction because a
 * cast and its evidence must commit or fail together. Task mutations call
 * `AuditService.write()` once the change has already committed, which opens its
 * own short transaction. That ordering is deliberate here: the audit row
 * describes something that definitely happened, so it can never record a
 * mutation that was rolled back. The cost, stated plainly: if the audit write
 * itself fails, the caller sees a 500 for a change that did persist. That is the
 * same tradeoff the attendance and grading modules already make, and it is why
 * `AuditService.write()` is documented to surface its failures rather than
 * swallow them.
 *
 * Every route is gated on the `tasks` feature flag inside the service, so a
 * campus that did not buy the module gets 403 from all of them.
 */
@Module({
  imports: [AuthModule, AuditModule, GradingModule],
  controllers: [TasksController, TasksStudentController, MaterialsController, MaterialsStudentController],
  providers: [TasksService, MaterialsService],
  exports: [TasksService],
})
export class TasksModule {}
