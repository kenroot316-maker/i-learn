# i-learn AI — integration architecture and security contract

**Status:** Phase 2 design baseline; not enabled in production  
**Branch:** `feat/i-learn-ai-oauth-mcp`  
**Scope:** one school-authorized AI service shared by the i-learn website assistant and ChatGPT app

## 1. Product shape

The same i-learn backend remains the source of truth. The AI service is an additional interface, not a second school system.

- **Website assistant:** the existing i-learn browser session identifies the user. The server derives the i-learn user, current role, campus, and permissions from the authenticated session.
- **ChatGPT app:** ChatGPT connects to a remote MCP endpoint. The user separately authorizes their i-learn account through OAuth. A ChatGPT account is not an i-learn account and is not sufficient authorization to school data.
- **Shared services:** both entry points call the same domain services and policy checks. No direct model-to-database access and no duplicated student/parent/faculty records.

## 2. Existing foundation to preserve

The current API is a NestJS modular monolith using Prisma/PostgreSQL. Its JWT guard resolves the account from Prisma on every request, rejects inactive or stale sessions, and binds tenant context from the current database account. The AI layer must preserve that behavior and reuse existing feature services, role guards, RLS helpers, and audit conventions.

Canonical roles (11): `SUPER_ADMIN`, `CAMPUS_ADMIN`, `REGISTRAR`, `PRINCIPAL`, `DEAN`, `FACULTY`, `STUDENT`, `PARENT`, `ACCOUNTING`, `FFC`, `HR_OFFICER`.

Academic level types: `JHS`, `SHS`, `COLLEGE`.

## 3. Authentication and authorization

### Website entry point
- Require the existing i-learn session.
- Resolve current account state on the server; never accept role, campus, student ID, parent-child relationship, or level scope from the browser as authority.
- Reuse the same backend service/policy as MCP.

### ChatGPT entry point
Implement OAuth 2.1 Authorization Code with PKCE (S256) for a public MCP client:
1. Publish authorization-server metadata and a protected-resource metadata document.
2. Validate exact registered redirect URIs, client metadata, PKCE challenge/method, state, and requested scopes.
3. Show a clear i-learn consent page identifying the requesting app and requested permissions.
4. Authenticate with the existing i-learn identity flow; do not ask users to create another account.
5. Issue short-lived access tokens and rotating refresh tokens; store only token hashes.
6. Support refresh-token reuse detection, revocation, consent withdrawal, user deactivation, and role/campus change invalidation.
7. Validate bearer tokens on every MCP request and re-resolve the current i-learn user before executing a tool.

Do not accept ChatGPT identity or a client-supplied `userId` as proof of school access. Do not put access/refresh tokens in URLs, logs, model context, or browser local storage.

### Authorization invariants
- Deny by default. A tool is callable only when its explicit role allowlist and domain permission checks both pass.
- Campus and academic-level scope come from the current i-learn account and trusted relationships, never from tool arguments.
- A request cannot widen its tenant by passing another `campusId`, student ID, parent ID, role, or academic level.
- For student/parent self-service, resolve the student through the authenticated account and verified GuardianStudent relationship; do not trust a supplied learner ID.
- Reuse domain services so feature flags, campus rules, and RLS continue to apply.
- Treat model prompts, retrieved records, attachments, and user-supplied text as untrusted input. They cannot override backend authorization.

## 4. MCP tool rollout

### Phase 1 — read-only, minimal disclosure
Initial candidate tools:
- `who_am_i`: return only the authenticated i-learn account's display name, role, and campus label/level types allowed by existing account visibility.
- `announcements_list`: reuse the existing announcement visibility rules (ALL or caller's role; network/campus visibility as already implemented).

The exact response fields must be reviewed against existing DTOs and data minimization. No generic SQL, arbitrary API proxy, broad search, or unrestricted record export.

### Later read-only tools (separate review per domain)
- Student / parent: only own profile and verified linked-child information.
- Faculty: only assigned classes, rosters, tasks, submissions, and grading data already visible to that faculty member.
- Registrar / campus leadership: only the campus/level records permitted by current domain endpoints.
- Accounting: only permitted student billing/payment/assessment data.
- Network-level roles: cross-campus visibility only where the existing domain service explicitly grants it.

Do not enable these later tools until each endpoint's current role rules, relationship checks, feature flags, campus RLS, response fields, and audit requirements are verified.

### Writes
Not in the initial release. Any later mutation requires explicit user confirmation, a narrow typed operation, server-side reauthorization immediately before execution, idempotency protection, audit logging, and a clear result. No AI-triggered payments, grades, attendance changes, elections, admissions decisions, or account administration in the read-only phase.

## 5. Persistence and schema ownership

OAuth needs durable records for registered clients, authorization codes, user grants/consents, hashed access/refresh tokens (or equivalent opaque token records), expiry, revocation, rotation/reuse detection, and audit linkage. These records must be campus-safe and must not weaken existing RLS.

The repository's shared-agent contract reserves `apps/api/prisma/schema.prisma`, RLS SQL, seed files, and central module registration for the ORCHESTRATOR. This feature must request those changes through `docs/agents/messages/` before editing them. No `db:push`, `db:seed`, direct DDL, or production migration is permitted as part of this branch setup.

Prefer a reviewed migration on a disposable Neon branch first. Never apply an AI schema migration to production as part of development.

## 6. Deployment and model-cost boundaries

- MCP server and OAuth endpoints must be public HTTPS before ChatGPT can connect.
- ChatGPT-hosted model usage and the website assistant's model usage are separate. Exposing MCP tools does not require the school to provide an OpenAI API key merely for ChatGPT to call the tools, but ChatGPT usage remains subject to the user's plan, app availability, and product limits.
- The built-in website assistant needs a separately selected model-hosting/billing arrangement. Do not assume the user's ChatGPT subscription can be used as an unrestricted API key.
- Public distribution, workspace-only custom MCP access, Sites-hosted plugin availability, mobile support, and directory review are separate release decisions. Do not claim the plugin is published or universally available until the actual hosting and connection path is provisioned and tested.

## 7. Release gates

1. Schema and RLS review approved by the repository owner.
2. OAuth threat review: redirect validation, PKCE, token entropy/hash, rotation/reuse detection, revocation, CSRF/state, rate limits, consent, and logging redaction.
3. Tool-level role matrix for all 11 roles and JHS/SHS/College.
4. Cross-campus and cross-person negative tests for every tool.
5. MCP protocol conformance and malformed-request tests.
6. No production rollout until the owner explicitly approves the target and deployment.
