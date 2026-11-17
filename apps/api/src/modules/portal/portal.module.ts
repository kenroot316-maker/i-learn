import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PortalController } from './portal.controller';

/**
 * Student/parent self-service portal (M9/M11/M12 slices). Payload builders live
 * in portal-data.ts; identity resolution and the mock GCash/Maya flow in
 * portal.controller.ts.
 */
@Module({
  imports: [AuthModule],
  controllers: [PortalController],
})
export class PortalModule {}
