import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './common/prisma.module';
import { TenantContextMiddleware } from './common/tenant-context';
import { HealthModule } from './modules/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { TenancyModule } from './modules/tenancy/tenancy.module';
import { StudentsModule } from './modules/students/students.module';
import { AdminPortalModule } from './portals/admin-portal.module';
import { AcademicPortalModule } from './portals/academic-portal.module';
import { CommunityPortalModule } from './portals/community-portal.module';
import { PlatformPortalModule } from './portals/platform-portal.module';
import { ExcusesModule } from './modules/excuses/excuses.module';
import { NotificationsModule } from './modules/notifications/notifications.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    HealthModule,
    AuthModule,
    TenancyModule,
    StudentsModule,
    ExcusesModule,
    NotificationsModule,
    // Portal module registries — agents wire their feature modules inside
    // these; this file stays frozen (docs/agents/SHARED-MEMORY.md).
    AdminPortalModule,
    AcademicPortalModule,
    CommunityPortalModule,
    PlatformPortalModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(TenantContextMiddleware).forRoutes('*');
  }
}
