import { Module } from '@nestjs/common';
import { PortalModule } from '../modules/portal/portal.module';
import { FinanceModule } from '../modules/finance/finance.module';
import { FaithModule } from '../modules/faith/faith.module';

/**
 * Community portal registry — student/parent self-service (M9/M11/M12 slices).
 * app.module.ts stays frozen (docs/agents/SHARED-MEMORY.md).
 */
@Module({
  imports: [PortalModule, FinanceModule, FaithModule],
})
export class CommunityPortalModule {}
