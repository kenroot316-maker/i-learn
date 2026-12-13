# MFA and SSO Architecture Review — 2026-12-13

**Repository baseline:** `main` at `266ef1aa9faf44c6e4d788c38fa4e6f78a888b75`  
**Review scope:** authentication, identity federation, MFA enrollment/challenge/recovery, browser token handling, sessions, and account recovery.  
**Status:** architecture review and staged implementation plan. This document does not enable MFA, change identity providers, alter production configuration, or migrate accounts.

## Executive finding

The written target architecture already names Keycloak, OIDC Authorization Code + PKCE, organization-level realms, role-aware MFA, a web BFF, and managed session lifecycles. The deployed source reviewed here is still local email/password authentication with locally signed 12-hour JWTs. The browser stores the bearer token in `localStorage`. There is no active OIDC/Keycloak integration or MFA lifecycle in the reviewed code.

This is a material gap, not a missing login-screen field. SSO, MFA, account recovery, and session handling need to be delivered as one identity boundary, with tenant and role authorization continuing to be resolved by I-LEARN's own trusted account data.

## 1. Evidence from the current implementation

| Area | Observed behavior | Assessment |
|---|---|---|
| Primary sign-in | `POST /auth/login` normalizes email, checks a local bcrypt password hash, then returns an access JWT. | Local-only authentication; no OIDC redirect/callback. |
| Token issuer / validation | `AuthModule` signs with the local `JWT_SECRET` and a 12-hour expiry. `JwtAuthGuard` verifies using that same local secret. No issuer, audience, discovery/JWKS, OIDC nonce, or PKCE processing is present. | Not able to accept or validate Keycloak-issued access tokens as currently written. |
| MFA | No factor enrollment, factor storage/management, second-factor challenge, step-up challenge, or MFA recovery endpoint was found. No OIDC/MFA client libraries or provider configuration were found in the API/web package manifests. | M2.2 is not implemented. |
| Browser token storage | `apps/web/src/lib/api.ts` reads/writes `aass.token` in `localStorage` and sends it as a bearer token. | Conflicts with the documented BFF/httpOnly-cookie target. JavaScript running on the origin can read the token. |
| Account/session revocation | The API reloads the current user for each protected request. A signed `authVersion` binds the token to password hash, role, campus and session generation. Password, role, campus and activation changes therefore invalidate old tokens on the next API request. | Useful immediate invalidation for those changes, but not a session inventory or refresh-token/session-family system. |
| Session lifetime | Local JWT expiry is 12 hours. No refresh-token rotation, reuse detection, device list, concurrent-session limit, idle timeout, or IdP back-channel logout is implemented. | M2.7 is only partially complete. |
| Brute-force control | Login throttling is a process-local fixed-window limiter (per-IP and per-IP/account). The source explicitly describes it as a per-warm-instance control. | Useful basic control, but counters are not shared across serverless instances; distributed abuse controls and adaptive MFA are absent. |
| Password recovery | Users can change their password after supplying the current password. Administrators can reset another account and receive a generated password once. There is no verified self-service account-recovery / MFA-factor recovery workflow. | Recovery is incomplete; the admin reset flow is not a replacement for identity-verified recovery. |

### Password-reset message corrected in this branch

The admin reset modal claimed the target user's existing session remained valid until the JWT expired. That is inaccurate: the API recomputes the token's `authVersion` against the new password hash and rejects the old token on its next protected request. The modal now tells the administrator that the reset invalidates existing sessions immediately and that the account holder must sign in again.

## 2. Existing requirement contract and discrepancies

The current traceability matrix marks:
- **M2.1 SSO via Keycloak:** Missing.
- **M2.2 MFA enforcement:** Missing.
- **M2.3 Password policies:** Partially complete.
- **M2.4 Configurable campus role templates:** Missing.
- **M2.5 Fine-grained RBAC:** Partially complete.
- **M2.7 Session management:** Partially complete.
- **M2.12 Login anomaly / brute-force protection:** Partially complete.

The security architecture document describes:
- One Keycloak realm per organization; campus separation remains an I-LEARN authorization/RLS responsibility.
- OIDC Authorization Code + PKCE for browser and mobile clients.
- A web BFF with access tokens held server-side where feasible and `HttpOnly`, `Secure`, `SameSite` cookies.
- Mandatory MFA for Super Admin, Campus Admin, Registrar, Principal/Dean, Accounting/Cashier, HR Officer and Faith Formation Coordinator; faculty are to move toward mandatory MFA for grade approvers; student and parent policies are risk- and age-sensitive.
- Shorter web token/session targets, rotating refresh tokens, and session revocation.

The feature catalog's M2.2 summary is less granular about which roles must enroll and lists email/SMS OTP fallback. The security architecture is more specific about privileged roles and WebAuthn/TOTP. These documents need one signed-off canonical policy table. The implementation must not infer an authorization policy from a loosely worded catalog summary.

## 3. Recommended target architecture

### 3.1 Identity provider and protocol

Keep **Keycloak as the documented IdP baseline**, subject to an explicit hosting, availability, backup, upgrade, monitoring, and operational-ownership decision. There is no evidence in the reviewed repository of a provisioned Keycloak environment, realm template, client registration, deployment manifest, issuer URL, or active federation configuration.

Implement OIDC first:
1. Browser: Authorization Code flow with PKCE (`S256`), exact redirect URI allowlists, transaction-bound `state` and `nonce`, issuer validation, signature/JWKS validation, and explicit audience validation.
2. API: validate issuer, signature, expiry, audience and required claims using the IdP's published keys; reject tokens from the wrong organization realm or client.
3. Mobile (when SFC Connect is integrated): system browser / Custom Tab with Authorization Code + PKCE; never collect the IdP password in an embedded webview. Store any refresh credential only in OS-protected storage.
4. SAML should be a later federation adapter only when a real school/partner requirement justifies it. Do not build OIDC and SAML simultaneously for the first cutover.

RFC 9700 is the current OAuth 2.0 Security Best Current Practice and requires PKCE for public authorization-code clients; it also recommends PKCE for confidential clients. OIDC `nonce` and strict issuer/redirect handling should be included in the implementation and test plan.

### 3.2 Preserve I-LEARN authorization and tenant boundaries

The IdP proves identity; it must not become an alternate source of mutable school permissions.

- Link an IdP identity using the stable pair **issuer + subject (`iss` + `sub`)**, not email alone. Email can change and must not be treated as the permanent identity key.
- Resolve the linked I-LEARN user from the application database on protected requests. Keep account active status, canonical role, organization and campus assignment authoritative in I-LEARN.
- Derive campus context from the resolved account and existing tenant-binding rules. Never trust a browser-supplied tenant header or an unverified role/campus claim to widen access.
- Maintain the existing role guards, service ownership checks, and Postgres RLS as independent authorization layers.
- Define explicit identity linking, duplicate-email handling, user de-provisioning, and role/campus synchronization rules before enabling JIT provisioning. A first SSO login must not silently create a privileged user or grant a role.

### 3.3 MFA policy and factor lifecycle

Recommended baseline for approval:
- Require MFA for **SUPER_ADMIN, CAMPUS_ADMIN, REGISTRAR, PRINCIPAL, DEAN, ACCOUNTING, HR_OFFICER and FFC**.
- Prefer **WebAuthn/passkeys or security keys** for privileged staff because they can provide phishing-resistant authentication. TOTP can be offered as a controlled alternative where approved, but it is not phishing-resistant.
- Do not make email or SMS OTP the fallback that silently bypasses MFA for privileged staff. Use a documented, audited recovery process instead.
- Faculty MFA should be required for grade-approving roles after a staged enrollment period. Student and parent requirements should be decided separately with age-appropriate usability and account-recovery controls.
- Require fresh step-up authentication for role grants, grade-lock overrides, high-value fee waivers/refunds, and sacramental-record export or other sensitive disclosure.
- Enrollment must require an authenticated session and explicit proof of possession of the new factor before activation. Adding, replacing, or removing a factor must trigger notification, audit, and session review.
- Where feasible, privileged users should enroll more than one independent authenticator and generate recovery codes. Recovery codes must be single-use, protected at rest, shown only once, and never sent in plain text through email or chat.

Keycloak documents recovery authentication codes as a supported backup to OTP/WebAuthn, but the recovery-code execution is disabled by default in the browser flow and must be explicitly enabled/configured. The deployment must verify that the chosen flow actually offers and consumes recovery codes; simply enabling a menu option is not acceptance evidence.

### 3.4 Recovery and lockout protection

Recovery is part of MFA, not an afterthought:
- Self-service recovery must prove control of a pre-verified recovery channel or another enrolled factor, use rate limits, avoid account-enumeration responses, notify the account owner, and create an audit event.
- Lost-factor recovery for privileged staff must use independently verified identity evidence and at least two authorized approvers who are not the account holder. The process must revoke lost factors and existing sessions, notify the account owner through previously verified channels, and require fresh enrollment.
- No single administrator should be able to reset their own MFA or silently replace another privileged user's factor.
- Student and parent recovery should use the verified registrar/guardian relationship and documented identity checks; access to a child must never be granted merely because a requester knows a student's name or email.
- Define emergency break-glass accounts, custody, alerting, periodic tests and immediate post-use review before any privileged MFA policy is enforced.

### 3.5 Web and API session lifecycle

Replace browser-readable bearer tokens with a BFF session:
- Keep IdP access/refresh tokens server-side; browser receives an opaque session cookie with `HttpOnly`, `Secure`, and an appropriate `SameSite` setting.
- Add CSRF protection and strict origin/redirect validation for state-changing requests.
- Use short-lived access tokens, refresh-token rotation with reuse detection, idle and absolute session limits, per-role concurrent-session rules, device/session inventory, per-device revoke, and global sign-out.
- Publish logout/deactivation/role-change/campus-transfer events so the IdP and application sessions are revoked consistently. Do not assume the current password-hash fingerprint alone can revoke an independently issued Keycloak token.
- Keep the existing current-account lookup as a defense-in-depth authorization check, but design the session store and token revocation boundary explicitly.

The current security document's 10-minute access-token, 30-minute web idle, 12-hour web maximum and rotating refresh-token values are proposed targets, not current behavior. Confirm them with the school owner and test usability before enabling enforcement.

## 4. Delivery sequence and release gates

| Stage | Work | Exit evidence |
|---|---|---|
| 0 — Decisions | Approve Keycloak hosting/ownership, organization realm model, canonical role-to-MFA matrix, identity linking, recovery approvers, session limits, and email/SMS policy. | Signed ADR / policy; no production setting changes yet. |
| 1 — OIDC foundation | Add provider configuration, discovery/JWKS validation, callback, issuer/audience/state/nonce/PKCE checks, account linking, and staged local-to-IdP migration in an isolated environment. | Negative tests for invalid signatures, wrong issuer/audience/realm, state/nonce/PKCE mismatch/replay, disabled accounts and cross-tenant claims. |
| 2 — MFA and recovery | Configure role-based MFA, factor enrollment/removal, recovery codes, assisted recovery, alerts, audit and step-up protection. | Per-role tests; no bypass via direct API; recovery-code one-use/replay tests; privileged lost-device rehearsal. |
| 3 — Sessions and clients | Implement BFF cookies, CSRF controls, refresh rotation/reuse detection, inventory/revocation and mobile system-browser PKCE. | XSS token-exposure review; idle/absolute expiry; logout; forced revocation; multi-device and refresh-reuse tests. |
| 4 — Staged cutover | Pilot staff accounts, verify recovery/support readiness, enroll privileged roles, then expand. Retain a tightly controlled break-glass path during migration. | Signed go/no-go, support runbook, monitoring and rollback rehearsal. Only then disable ordinary local-password sign-in. |

Required security QA must cover all 11 canonical roles, multiple organizations and campuses, JHS/SHS/College tenant context, direct API attempts, inactive/deleted users, role/campus changes, password resets, factor enrollment/removal, replay, recovery, step-up freshness, session expiration, refresh-token reuse, and logout/revocation across clients.

## 5. Decisions intentionally left open

The companion [MFA/SSO owner decision register](./MFA-SSO-OWNER-DECISION-REGISTER-2026-12-13.md) maps all 11 current Prisma roles, identifies conflicts between the feature catalog and detailed security policy, and lists the explicit approvals required before implementation. Every decision remains pending.

No OTP vendor, SMS gateway, email provider, hosted Keycloak plan, paid service, or production MFA enforcement is selected by this review. Before implementation, the owner must approve:
1. Where Keycloak will run and who operates backups, upgrades, monitoring and incident response.
2. The final role-by-role MFA policy and whether TOTP is an allowed fallback for privileged roles.
3. Recovery proofing and the two-person approval authority for privileged accounts.
4. The verified email/SMS services and whether any are permitted for student/parent recovery.
5. The session/idle/concurrency limits and the timing of local-login retirement.

Until those decisions and the staged exit tests are complete, M2.1 and M2.2 remain **not implemented**, and production must not advertise or enforce SSO/MFA as available.

## References

- Repository: `apps/api/src/modules/auth/auth.controller.ts`, `auth.module.ts`, `jwt-auth.guard.ts`, `auth-version.ts`, `apps/api/src/modules/users/users.controller.ts`.
- Browser client: `apps/web/src/app/sign-in/page.tsx`, `apps/web/src/lib/api.ts`, `apps/web/src/lib/session.tsx`, `apps/web/src/app/(account)/account/page.tsx`.
- Requirements: `docs/03-feature-catalog-and-modules.md`, `docs/05-security-compliance-and-integrations.md`, `docs/FEATURE-TRACEABILITY-MATRIX.md`.
- NIST SP 800-63B-4 (July 2025): https://csrc.nist.gov/pubs/sp/800/63/b/4/final
- RFC 9700 — OAuth 2.0 Security Best Current Practice (January 2025): https://www.rfc-editor.org/rfc/rfc9700
- Keycloak Server Administration Guide — authentication flows and recovery codes: https://www.keycloak.org/docs/latest/server_admin/
- OWASP Session Management Cheat Sheet — do not store session identifiers or JWTs in localStorage: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html

## Change safety

This review and the adjacent password-reset wording correction are source-only changes on a separate development branch. No production login, user account, role, campus, database schema, secret, email/SMS provider, Keycloak deployment, or production session was changed.
