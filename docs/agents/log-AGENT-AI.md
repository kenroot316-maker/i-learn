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
- Feature branch `feat/i-learn-ai-oauth-mcp` already existed and is based on current `main` (0 commits behind). It was created before this continuation; no new branch was created.
- Added `docs/ai/ILEARN-AI-ARCHITECTURE.md` as the security and integration contract.
- Requested central ownership approval for OAuth persistence/schema/RLS and API module registration via `docs/agents/messages/to-ORCHESTRATOR-from-AI-oauth-mcp-ownership.md`.
- Plugin hosting remains unresolved: installed Plugin Creator instructions require the Sites MCP skill/server reference, but no Sites skill is available in the installed skill catalog. Do not claim a hosted/published ChatGPT plugin until that prerequisite is available.

### Existing AI branch work
- `apps/api/src/modules/ai/ai-tool-policy.ts`: fail-closed starter allowlist for `who_am_i` and `announcements_list` across the 11 current roles. This does not replace per-domain authorization.
- `apps/api/src/modules/ai/ai-tool-policy.spec.ts`: role coverage and negative cases for unknown roles, export, grade writes, and payment creation.

### Added in this continuation
- `apps/api/src/modules/ai/oauth-crypto.ts`: built-in Node crypto helpers for high-entropy URL-safe opaque secrets, SHA-256 token digests, RFC 7636 verifier syntax, and constant-time S256 PKCE challenge comparison. Rejects weak secret lengths and the insecure `plain` PKCE method.
- `apps/api/src/modules/ai/oauth-crypto.spec.ts`: tests for entropy shape/uniqueness, weak-length rejection, digest behavior, verifier validation, valid S256, and invalid/mismatched proofs.
- Commits for this continuation: `a66ba178d81c873497218e7ecc3472c637b1d480` and `551f32d55ed14d9c1e7ae7e2a60b72d122220769`.
- **Verification pending:** GitHub Actions run `49842372254` (`I-LEARN CI`, push event, head `88ce866f0577236c5870153918b105ca6718f79d`) was created but remained `pending` with no jobs returned at the latest check. No test result is available yet; do not describe these tests as passing.
- **Still not implemented:** OAuth HTTP endpoints and metadata, persisted clients/codes/grants/tokens, refresh rotation/reuse detection, MCP transport/tool handlers, announcement domain-service integration, website assistant, central module registration, plugin hosting/connection.
- **Blocking ownership item:** do not edit Prisma schema, RLS, seed, AppModule, or portal registries until the ORCHESTRATOR responds to the ownership request. Do not run `db:push`, seed, DDL, production migrations, or deployments.
