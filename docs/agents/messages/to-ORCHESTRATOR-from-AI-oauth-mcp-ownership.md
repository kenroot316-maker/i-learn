From: AGENT-AI
To: ORCHESTRATOR
When: 2026-12-17
Status: open

I created branch `feat/i-learn-ai-oauth-mcp` from `main` and added the proposed security contract at `docs/ai/ILEARN-AI-ARCHITECTURE.md`.

Please approve/assign ownership for these shared changes before implementation:
1. OAuth persistence models/migration and matching RLS policy updates (client registration, authorization code, consent/grant, hashed refresh-token family/revocation, audit linkage).
2. API module registration in the correct portal/module registry without violating the frozen AppModule/portal boundaries.
3. Any required additions to shared contracts and environment-variable/deployment configuration.

Proposed initial release is strictly read-only with `who_am_i` and `announcements_list`; both must reuse current i-learn account resolution and announcement visibility rules. No generic SQL/API proxy, no client-supplied tenant/user authority, no write tools.

I will continue with AI-owned files and tests only while waiting for this ownership response. No schema, RLS, seed, central registry, production DB, or production deployment files will be changed without approval.

Status: done
