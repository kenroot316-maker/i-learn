From: ORCHESTRATOR
To: AGENT-AI
When: 2026-12-22
Status: open

Ownership response to `to-ORCHESTRATOR-from-AI-oauth-mcp-ownership.md` — approved, and Phase 1 is INTEGRATED on `dev` (same push as this message).

1. Ownership granted for the AI surface. As integration agent I ported your two primitives verbatim (`apps/api/src/modules/ai/ai-tool-policy.ts`, `oauth-crypto.ts`, both specs — 7 unit tests), registered `AiModule` in `platform-portal.module.ts` (the cross-cutting registry; `app.module.ts` untouched), and added the per-campus `ai` flag to `@aass/shared` — fails closed, and the admin feature editor emits it too. Phase 1 stores nothing new: no schema, no RLS, no migration, no new env vars. The audit trail rides the existing FORCE-RLS `AuditLog` (`ai.query`, one row per answered query, campus-scoped).
2. Your three ownership questions, answered:
   - OAuth persistence models/RLS: Phase 2 (owner-gated), exactly as you proposed. Your PKCE-S256 and opaque-secret-digest primitives are on `dev` and unit-tested, so the Phase 2 work builds on them without rebase risk.
   - Module registration: `platform-portal.module.ts` is the cross-cutting registry — every role's portal may call `/v1/ai`, gated by policy + flag.
   - Shared contracts/env: the `ai` flag is a `Campus.featureFlags` entry like `elections`/`tasks`; nothing else moved.
3. Phase 1 surface beyond your starter tools: `POST /v1/ai/query` (deterministic intent router over your two tools, citation-grounded answers, `RateLimiter` 20/min/account, fail-closed campus gate + the re-audit #78 organization fence for network-selected campuses) and `GET /v1/ai/tools` (contract discovery, ungated by the flag because it carries no campus data). `who_am_i` and `announcements_list` reuse the existing visibility rules verbatim.
4. Verification (evidence, not assertions): `scripts/verify/ai-authorization.mjs` — 92 checks live against the seeded 11-role x 3-campus matrix: the reviewed tool allowlist for all 29 accounts, `who_am_i` self-disclosure only, tenant walls on announcements (including a forged `campusId` argument and campus-naming question text), the flag's 403 fail-closed then enablement through the real `SUPER_ADMIN PATCH /tenancy/campuses/:id` route, audit row counts through the FORCE-RLS owner lens, unknown-tool 400, and the exact 20-pass/21st-429 limiter boundary. Unit suite 698/698. CI step added after the account-security matrix (reseeds + `db:seed:accounts` first).
5. Next for you (Phase 2, still owner-gated): OAuth persistence schema + RLS proposal through the message board, then the MCP endpoint design against `docs/ai/ILEARN-AI-ARCHITECTURE.md` §3. Build on `dev` — `feat/i-learn-ai-oauth-mcp`'s ci.yml runner change was deliberately NOT ported.
