import { Module } from '@nestjs/common';
import { ElectionsModule } from '../modules/elections/elections.module';
import { MediaModule } from '../modules/media/media.module';
import { ProfilesModule } from '../modules/profiles/profiles.module';
import { TasksModule } from '../modules/tasks/tasks.module';

/**
 * Platform registry — cross-cutting feature modules that every portal consumes
 * rather than belonging to one of them (media storage, profiles), plus the
 * self-contained subsystems that span portals by design (elections, whose voter
 * pages live in the /vote portal and whose admin lives in the admin portal;
 * tasks, whose authoring lives in the faculty portal and whose work lives in the
 * student portal).
 *
 * It exists so the elections and tasks work landing next can register their own
 * modules without two agents editing the same registry file. app.module.ts stays
 * frozen (docs/agents/SHARED-MEMORY.md).
 */
@Module({
  imports: [ElectionsModule, MediaModule, ProfilesModule, TasksModule],
})
export class PlatformPortalModule {}
