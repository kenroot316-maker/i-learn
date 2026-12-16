# AGENT-AI — work log

[AGENT-AI RESUME 2026-12-17] Scope: design and implement the i-learn AI shared backend interface and ChatGPT OAuth/MCP integration on `feat/i-learn-ai-oauth-mcp`, without changing production.

## Ownership and constraints
- Work only in newly owned AI module files and this agent log unless ORCHESTRATOR grants a shared-file change.
- Do not edit Prisma schema, RLS SQL, seed files, AppModule, or portal module registries without an explicit contract/ownership response.
- Reuse the current i-learn identity, role, tenant, domain-service, feature-flag, and audit mechanisms.
- Read-only tools first. No live writes, production deployment, or production schema changes.

## 2026-12-17 checkpoint
- Inspected current `main`: NestJS API, Prisma/Postgres, JWT guard re-resolves user on every request and binds tenant from DB account; all 11 canonical roles and JHS/SHS/COLLEGE are present.
- Confirmed no existing AI/MCP/OAuth module or OAuth persistence models in the inspected schema.
- Created feature branch `feat/i-learn-ai-oauth-mcp` from `main`.
- Added `docs/ai/ILEARN-AI-ARCHITECTURE.md` as the security and integration contract.
- Requested central ownership approval for OAuth persistence/schema/RLS and API module registration via message board.
- Plugin hosting remains unresolved: installed Plugin Creator instructions require the Sites MCP skill/server reference, but no Sites skill is available in the installed skill catalog. Do not claim a hosted/published ChatGPT plugin until that prerequisite is available.

- Added `apps/api/src/modules/ai/ai-tool-policy.ts`: fail-closed starter allowlist for `who_am_i` and `announcements_list` across the 11 current roles. This does not replace per-domain authorization.
- Added `apps/api/src/modules/ai/ai-tool-policy.spec.ts`: role coverage and negative cases for unknown roles, export, grade writes, and payment creation.
- Branch comparison: 5 commits ahead of `main`, 0 behind; 5 new files, 199 insertions, no deletions.
- **Verification pending:** no local runner/CI execution has been performed yet. Do not describe these tests as passing. OAuth, MCP transport, website assistant, persistent token storage, module registration, and plugin hosting are not implemented yet.
