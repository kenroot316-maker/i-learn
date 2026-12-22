import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';

/**
 * I-LEARN AI assistant (Phase 1 — read-only, deterministic, citation-grounded).
 * Mounted under /v1/ai; the tool policy and the per-campus `ai` feature flag
 * are the gates. OAuth/MCP persistence lands in Phase 2 behind the owner gates
 * described in docs/ai/ILEARN-AI-ARCHITECTURE.md.
 */
@Module({
  imports: [AuthModule, AuditModule],
  controllers: [AiController],
  providers: [AiService],
})
export class AiModule {}
