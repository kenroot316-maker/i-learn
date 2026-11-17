import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FaithController } from './faith.controller';

/**
 * M11 Faith Formation slice — per-campus toggle enforced by assertFaithEnabled
 * on every endpoint (faith-gate.ts).
 */
@Module({
  imports: [AuthModule],
  controllers: [FaithController],
})
export class FaithModule {}
