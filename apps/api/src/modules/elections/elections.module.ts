import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { ElectionsController } from './elections.controller';
import { ElectionsService } from './elections.service';

/**
 * Elections (M16) — the ballot, the roll, and the tamper-evident chain.
 *
 * AuditModule exports the transaction-aware AuditService writer. Elections
 * passes the active ballot/lifecycle transaction to writeInTransaction(), so
 * the event-time organization snapshot and audit row commit or roll back with
 * the mutation itself.
 */
@Module({
  imports: [AuthModule, AuditModule],
  controllers: [ElectionsController],
  providers: [ElectionsService],
  exports: [ElectionsService],
})
export class ElectionsModule {}
