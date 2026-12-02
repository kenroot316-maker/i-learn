import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { StudentTransfersController } from './student-transfers.controller';
import { StudentTransfersService } from './student-transfers.service';

@Module({
  imports: [AuthModule, AuditModule],
  controllers: [StudentTransfersController],
  providers: [StudentTransfersService],
  exports: [StudentTransfersService],
})
export class StudentTransfersModule {}
