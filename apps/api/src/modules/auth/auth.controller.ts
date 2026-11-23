import {
  BadRequestException,
  ConflictException,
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
import { Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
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
    // Belt-and-suspenders: the DTO @Transform covers the HTTP path; this also
    // covers direct calls (specs, future services) that bypass class-transformer.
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
      // The session is bound to the current password hash, role and campus.
      // A password reset or privilege/campus change invalidates old tokens on
      // every API instance without a schema migration or process-local cache.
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
    // Five verification attempts per user per five minutes; apply this before
    // account reads and bcrypt to limit a stolen-token password-guessing loop.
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
        sessionGeneration: true,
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
    // Compare-and-swap against the exact hash we verified. This prevents
    // overlapping password changes, an administrator reset, or deactivation
    // from being silently overwritten by a request that started earlier.
    await this.prisma.$transaction(async (tx) => {
      // Compare-and-swap against the exact hash we verified. This prevents
      // overlapping password changes, an administrator reset, or deactivation
      // from being silently overwritten by a request that started earlier.
      const changed = await tx.user.updateMany({
        where: {
          id: user.id,
          active: true,
          passwordHash: user.passwordHash,
          sessionGeneration: user.sessionGeneration,
        },
        data: {
          passwordHash,
          sessionGeneration: { increment: 1 },
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          'Your account credentials changed during this request. Sign in again and retry.',
        );
      }

      await this.audit.writeInTransaction(tx, {
        campusId: user.campusId,
        userId: user.id,
        actorName: user.name ?? user.email,
        action: 'user.password_changed',
        entity: 'User',
        entityId: user.id,
        meta: { method: 'self-service' },
      });
    });

    return { success: true };
  }
}
