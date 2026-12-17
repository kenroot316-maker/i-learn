import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NetworkController } from './network.controller';
import { NetworkService } from './network.service';
import { NetworkOverviewController } from './network-overview.controller';
import { NetworkOverviewService } from './network-overview.service';

/**
 * Network dashboard (Grok H8) — cross-campus metrics for the super-admin
 * console — plus the §5.5 network-operations overview (item #9): the
 * SUPER_ADMIN comparison table's backing aggregate. Read-only by design:
 * every figure it reports is produced elsewhere (enrollment, finance,
 * attendance, grading, notifications), so this module writes nothing and
 * audits nothing. Registered only inside portals/admin-portal.module.ts.
 */
@Module({
  imports: [AuthModule],
  controllers: [NetworkController, NetworkOverviewController],
  providers: [NetworkService, NetworkOverviewService],
})
export class NetworkModule {}
