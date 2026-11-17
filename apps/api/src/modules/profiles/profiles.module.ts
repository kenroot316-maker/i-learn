import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { ProfilesController } from './profiles.controller';
import { ProfilesService } from './profiles.service';

/**
 * Profile management. Students and guardians keep a registrar-owned official
 * record on Person; staff identity lives on User (there is no Person row for
 * staff), and the service resolves "my photo" as person.photo ?? user.photo.
 */
@Module({
  imports: [AuthModule, AuditModule],
  controllers: [ProfilesController],
  providers: [ProfilesService],
  exports: [ProfilesService],
})
export class ProfilesModule {}
