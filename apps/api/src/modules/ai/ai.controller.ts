import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { RateLimiter } from '../../common/rate-limiter';
import { AuthUser } from '../auth/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { AiService } from './ai.service';
import { allowedAiReadOnlyTools, type AiReadOnlyTool } from './ai-tool-policy';

/**
 * Every canonical role may call the assistant surface — the tool allowlist
 * (ai-tool-policy.ts), the campus scope fence and the per-campus `ai` feature
 * flag decide what any caller actually gets. This mirrors the announcements
 * controller, whose read surface is likewise open to all roles.
 */
const ALL_ROLES = Object.values(Role);

/**
 * Per-account abuse brake on the query surface. The Phase 1 provider is
 * deterministic retrieval (no model cost), so the ceiling protects tenant
 * reads and the audit trail, not a billing meter.
 */
export const AI_QUERY_LIMIT = 20;
export const AI_QUERY_WINDOW_MS = 60_000;

export class AiQueryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  question!: string;

  /**
   * Optional explicit tool selection. When omitted, the deterministic router
   * picks from the same reviewed allowlist; when provided, the policy denies
   * anything the caller's role does not carry.
   */
  @IsOptional()
  @IsIn(['who_am_i', 'announcements_list'] as unknown as string[])
  tool?: AiReadOnlyTool;
}

@Controller('ai')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AiController {
  constructor(private readonly ai: AiService) {}

  /** The caller's reviewed read-only tools — contract discovery, no campus data. */
  @Get('tools')
  @Roles(...ALL_ROLES)
  tools(@Req() req: { user: AuthUser }) {
    return { tools: allowedAiReadOnlyTools(req.user.role) };
  }

  /**
   * Ask the assistant one question. The rate limiter runs before any database
   * read (rate-limiter.ts contract), keyed per account so a campus NAT full of
   * learners cannot exhaust one another's budget.
   */
  @Post('query')
  @Roles(...ALL_ROLES)
  async query(@Body() dto: AiQueryDto, @Req() req: { user: AuthUser }) {
    RateLimiter.check(`ai:query:${req.user.sub}`, AI_QUERY_LIMIT, AI_QUERY_WINDOW_MS);
    return this.ai.answer(req.user, dto.question, dto.tool);
  }
}
