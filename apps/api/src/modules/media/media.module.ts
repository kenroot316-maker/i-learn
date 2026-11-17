import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';

/**
 * Media pipeline: validated image upload plus short-TTL signed reads.
 *
 * Exported because Phase 1 (election banners, candidate photos) and Phase 3
 * (task attachments, student submissions) both store their files through this
 * one hardened path rather than each growing their own upload handling.
 *
 * PrismaService arrives from the @Global PrismaModule; AuthModule supplies the
 * JwtService that JwtAuthGuard verifies tokens with.
 */
@Module({
  imports: [AuthModule],
  controllers: [MediaController],
  providers: [MediaService],
  exports: [MediaService],
})
export class MediaModule {}
