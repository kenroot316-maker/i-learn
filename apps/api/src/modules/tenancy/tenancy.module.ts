import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { TenancyController } from './tenancy.controller';

@Module({
  imports: [AuthModule, AuditModule],
  controllers: [TenancyController],
})
export class TenancyModule {}
