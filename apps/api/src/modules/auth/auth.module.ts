import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuditService } from '../audit/audit.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { RolesGuard } from './roles.guard';

/**
 * M2 slice: local JWT auth for the scaffold. Phase 1 replaces the credential
 * check with Keycloak (OIDC, realm-per-organization, MFA) per docs/05 §1 —
 * the guard interfaces and RolesGuard carry over unchanged.
 */
@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const secret = config.get<string>('JWT_SECRET');
        if (
          process.env.NODE_ENV === 'production' &&
          (!secret || secret === 'dev-secret-change-me' || secret.trim().length < 32)
        ) {
          throw new Error('JWT_SECRET must be configured with at least 32 characters in production.');
        }
        return {
          secret: secret ?? 'dev-secret-change-me',
          signOptions: { expiresIn: '12h' },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [JwtAuthGuard, RolesGuard, AuditService],
  exports: [JwtModule, JwtAuthGuard, RolesGuard],
})
export class AuthModule {}
