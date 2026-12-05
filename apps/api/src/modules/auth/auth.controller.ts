import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { authVersionForUser } from './auth-version';
import { Prisma, Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { timingSafeEqual } from 'node:crypto';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, MinLength } from 'class-validator';
import type { Request } from 'express';
import { PrismaService } from '../../common/prisma.service';
import { RateLimiter } from '../../common/rate-limiter';
import { AuditService } from '../audit/audit.service';
import { explicitPasswordError } from '../users/passwords';
import { AuthUser, JwtAuthGuard } from './jwt-auth.guard';

export class ChangePasswordDto {
  @IsString()
  @MinLength(8)
  currentPassword!: string;

  @IsString()
  @MinLength(10)
  newPassword!: string;
}

export class PreviewSuperAdminRecoveryDto {
  @IsString()
  @MinLength(32)
  recoverySecret!: string;

  @IsString()
  @MinLength(10)
  newPassword!: string;
}

export class LoginDto {
  /**
   * Emails are stored lowercase (see CreateUserDto), but humans type
   * `Maria@Aass.Local` — mobile keyboards auto-capitalize and autofill often
   * appends whitespace. Normalize BEFORE the DB lookup or valid users get
   * 401 "Invalid credentials" (Prisma's unique lookup is case-sensitive).
   */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  password!: string;
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  /**
   * One-time emergency recovery for the explicitly allowlisted Preview
   * super-admin only. It is disabled unless Vercel identifies this deployment
   * as Preview and a high-entropy secret is configured. A transaction-scoped
   * advisory lock plus an audit marker makes secret consumption atomic across
   * concurrent serverless instances sharing the Preview database.
   */
  @Post('preview-superadmin-recovery')
  @HttpCode(200)
  async recoverPreviewSuperAdminPassword(
    @Body() dto: PreviewSuperAdminRecoveryDto,
    @Req() req: Request,
  ) {
    const expectedSecret = process.env.PREVIEW_SUPERADMIN_RECOVERY_SECRET;
    if (
      process.env.VERCEL_ENV !== 'preview' ||
      !expectedSecret ||
      expectedSecret.length < 32
    ) {
      throw new UnauthorizedException('Preview recovery is unavailable.');
    }

    RateLimiter.check(`preview-superadmin-recovery:${req.ip ?? 'unknown'}`, 5, 15 * 60_000);

    const supplied = Buffer.from(dto.recoverySecret);
    const expected = Buffer.from(expectedSecret);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      throw new UnauthorizedException('Recovery authorization failed.');
    }

    const problem = explicitPasswordError(dto.newPassword);
    if (problem) throw new BadRequestException(problem);

    const email = 'superadmin193@gmail.com';
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        active: true,
        passwordHash: true,
      },
    });
    if (!user || !user.active || user.role !== Role.SUPER_ADMIN) {
      throw new UnauthorizedException('The designated Preview administrator is unavailable.');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.prisma.$transaction(async (tx) => {
      // Serializes recovery attempts across all API instances using this DB.
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('i-learn-preview-superadmin-recovery'))`);
      const consumed = await tx.auditLog.findFirst({
        where: {
          action: 'user.preview_password_recovery_consumed',
          entity: 'User',
          entityId: user.id,
        },
        select: { id: true },
      });
      if (consumed) {
        throw new UnauthorizedException('Preview recovery has already been used. Remove the recovery secret.');
      }

      const changed = await tx.user.updateMany({
        where: { id: user.id, passwordHash: user.passwordHash, active: true, role: Role.SUPER_ADMIN },
        data: { passwordHash, sessionGeneration: { increment: 1 } },
      });
      if (changed.count !== 1) {
        throw new UnauthorizedException('The designated Preview administrator changed; recovery was not applied.');
      }

      await tx.auditLog.create({
        data: {
          campusId: null,
          userId: user.id,
          actorName: user.name ?? user.email,
          action: 'user.preview_password_recovery_consumed',
          entity: 'User',
          entityId: user.id,
          meta: { method: 'preview-recovery', oneTime: true },
        },
      });
    });

    return { success: true };
  }

  /**
   * Login is the one endpoint an unauthenticated stranger can hammer. Apply
   * both a campus-NAT-friendly IP ceiling and a tighter per-account ceiling:
   * one school network can have many people signing in at once, but one source
   * IP still cannot make unlimited guesses against a single account.
   *
   * This remains a per-warm-instance abuse brake, not a distributed lockout.
   * The Vercel Express entrypoint trusts its single platform proxy hop so
   * req.ip resolves to the public client IP rather than the internal edge IP.
   * Do not key by email alone: an attacker could lock a victim out remotely.
   */
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    const email = dto.email.trim().toLowerCase();
    const sourceIp = req.ip ?? 'unknown';
    RateLimiter.check(`login:ip:${sourceIp}`, 60, 60_000);
    RateLimiter.check(`login:account:${sourceIp}:${email}`, 5, 60_000);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.active || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException('Invalid credentials');
    }
    const token = await this.jwt.signAsync({
      sub: user.id,
      email: user.email,
      role: user.role as Role,
      campusId: user.campusId,
      name: user.name,
      authVersion: authVersionForUser(user.passwordHash, user.role, user.campusId, user.sessionGeneration),
    });
    return {
      accessToken: token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        campusId: user.campusId,
        name: user.name,
      },
    };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@Req() req: { user: AuthUser }) {
    return req.user;
  }

  /**
   * A signed-in user may rotate only their own password. The user id is always
   * taken from the verified JWT — the request body has no target-id field.
   */
  @Patch('password')
  @UseGuards(JwtAuthGuard)
  async changePassword(
    @Body() dto: ChangePasswordDto,
    @Req() req: { user: AuthUser },
  ) {
    RateLimiter.check(`password-change:${req.user.sub}`, 5, 5 * 60_000);
    const problem = explicitPasswordError(dto.newPassword);
    if (problem) throw new BadRequestException(problem);

    const user = await this.prisma.user.findUnique({
      where: { id: req.user.sub },
      select: {
        id: true,
        email: true,
        name: true,
        campusId: true,
        active: true,
        passwordHash: true,
      },
    });
    if (!user || !user.active) {
      throw new UnauthorizedException('Your account is inactive or unavailable.');
    }
    if (!(await bcrypt.compare(dto.currentPassword, user.passwordHash))) {
      throw new UnauthorizedException('Current password is incorrect.');
    }
    if (dto.newPassword === dto.currentPassword) {
      throw new BadRequestException('Choose a new password that differs from your current password.');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
      select: { id: true },
    });

    await this.audit.write({
      campusId: user.campusId,
      userId: user.id,
      actorName: user.name ?? user.email,
      action: 'user.password_changed',
      entity: 'User',
      entityId: user.id,
      meta: { method: 'self-service' },
    });

    return { success: true };
  }
}
