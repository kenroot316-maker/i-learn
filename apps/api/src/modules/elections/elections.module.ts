import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ElectionsController } from './elections.controller';
import { ElectionsService } from './elections.service';

/**
 * Elections (M16) — the ballot, the roll, and the tamper-evident chain.
 *
 * Imports AuthModule for the JwtService that JwtAuthGuard verifies with.
 * PrismaService arrives from the @Global PrismaModule, so it is not imported
 * here (the same as every other feature module).
 *
 * There is no AuditModule import: election mutations deliberately write their
 * audit rows with `tx.auditLog.create` inside the caller's own transaction
 * rather than through AuditService, which opens a second transaction. For a
 * cast or an open/close, an audit row that can commit separately from the thing
 * it describes is worse than no audit row. See auditIn() in the service.
 */
@Module({
  imports: [AuthModule],
  controllers: [ElectionsController],
  providers: [ElectionsService],
  exports: [ElectionsService],
})
export class ElectionsModule {}
