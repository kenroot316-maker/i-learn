import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { FinanceController } from './finance.controller';

/** M9 Finance & Billing slice — fee structure, assessments, payments, reports. */
@Module({
  imports: [AuthModule, NotificationsModule],
  controllers: [FinanceController],
})
export class FinanceModule {}
