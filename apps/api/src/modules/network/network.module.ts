import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NetworkController } from './network.controller';
import { NetworkService } from './network.service';

/**
 * Network dashboard (Grok H8) — cross-campus metrics for the super-admin
 * console. Read-only by design: every figure it reports is produced elsewhere
 * (enrollment, finance, attendance, grading), so this module writes nothing
 * and audits nothing. Registered only inside portals/admin-portal.module.ts.
 */
@Module({
  imports: [AuthModule],
  controllers: [NetworkController],
  providers: [NetworkService],
})
export class NetworkModule {}
