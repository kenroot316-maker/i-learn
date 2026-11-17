import { Module } from '@nestjs/common';
import { UsersModule } from '../modules/users/users.module';
import { AnnouncementsModule } from '../modules/announcements/announcements.module';
import { AuditModule } from '../modules/audit/audit.module';
import { NetworkModule } from '../modules/network/network.module';

/**
 * Admin console registry — users / announcements / audit / network feature
 * modules. app.module.ts stays frozen (docs/agents/SHARED-MEMORY.md).
 */
@Module({
  imports: [UsersModule, AnnouncementsModule, AuditModule, NetworkModule],
})
export class AdminPortalModule {}
