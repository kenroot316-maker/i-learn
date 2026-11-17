import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, MinLength } from 'class-validator';
import type { Request } from 'express';
import { PrismaService } from '../../common/prisma.service';
import { RateLimiter } from '../elections/elections.rate-limit';
import { AuthUser, JwtAuthGuard } from './jwt-auth.guard';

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
  ) {}

  /**
   * Login is the one endpoint an unauthenticated stranger can hammer, so it is
   * the one that gets a limiter (same dependency-free fixed-window limiter the
   * elections module uses): 20 attempts per source IP per minute — far above
   * any human's retry rate, low enough to make credential stuffing pointless.
   *
   * Honest tradeoff, stated: the key is the socket address, and behind a
   * same-origin proxy (and any NAT'd campus lab) many humans share one IP, so
   * the ceiling is deliberately generous and this is a brake, not a lockout.
   * Keying by email instead would let an attacker lock a victim OUT of their
   * own login, which is the worse failure.
   */
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    RateLimiter.check(`login:${req.ip ?? 'unknown'}`, 20, 60_000);
    // Belt-and-suspenders: the DTO @Transform covers the HTTP path; this also
    // covers direct calls (specs, future services) that bypass class-transformer.
    const email = dto.email.trim().toLowerCase();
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
}
