import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { UsersController } from './users.controller';

// NotificationsModule is imported for the learner-transfer fan-out: moving a
// learner between campuses (item #9) tells their login on the DESTINATION
// campus through the same emit() every other emitter uses. A module only
// receives what its own imports export — the transfer writes audit rows via
// the AuditModule import above and notifications via this one.
@Module({
  imports: [AuthModule, AuditModule, NotificationsModule],
  controllers: [UsersController],
})
export class UsersModule {}
