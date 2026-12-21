# MFA and SSO Owner Decision Register — 2026-12-13

**Status:** Draft for owner review. No decision in this register is approved or enabled.
**Related review:** [MFA-SSO-ARCHITECTURE-REVIEW-2026-12-13.md](./MFA-SSO-ARCHITECTURE-REVIEW-2026-12-13.md)
**Implementation gate:** Stage 1 OIDC work must not connect to a production identity provider until the blocking decisions below are approved and recorded.

This register turns existing security requirements into explicit decisions. It deliberately does not select a paid provider, deploy Keycloak, enable MFA, migrate accounts, alter production sessions, or retire local login.

## Canonical application roles

The current Prisma Role enum contains these 11 values:

| Role enum | Policy group in the current security architecture |
|---|---|
| SUPER_ADMIN | Network Super Admin; privileged, mandatory MFA |
| CAMPUS_ADMIN | Campus Admin; privileged, mandatory MFA |
| REGISTRAR | Registrar; privileged, mandatory MFA |
| PRINCIPAL | Principal; privileged, mandatory MFA |
| DEAN | Dean; privileged, mandatory MFA |
| ACCOUNTING | Accounting/Cashier; privileged, mandatory MFA |
| HR_OFFICER | HR Officer; privileged, mandatory MFA |
| FFC | Faith Formation Coordinator; privileged, mandatory MFA |
| FACULTY | MFA encouraged; mandatory by P3 for grade-approving faculty in the existing policy |
| STUDENT | Optional and age-appropriate in the existing policy |
| PARENT | Opt-in and strongly encouraged in the existing policy |

Application role and campus membership remain authoritative in I-LEARN. Keycloak identity claims may authenticate the principal but must not independently grant I-LEARN roles, organization membership, or campus scope.

## Decisions requiring owner approval

| ID | Decision | Existing documented baseline | Safe recommendation for approval | Blocks |
|---|---|---|---|---|
| IDP-01 | Identity-provider hosting and operations | Keycloak is the documented IdP baseline; no deployed/provisioned environment was found in the reviewed repository. | Keep Keycloak as the protocol/provider baseline, but select hosting only after naming the accountable operator and confirming uptime, backups, restore tests, upgrades, monitoring, incident response, and total cost. | OIDC deployment and production migration |
| IDP-02 | Realm and tenant mapping | One realm per organization; campuses are not separate realms. | Retain one realm per organization. Resolve the organization from a trusted I-LEARN identity link; derive campus from the I-LEARN user record. Never trust an unverified tenant header or role/campus claim to widen access. | Identity linking and OIDC token acceptance |
| IDP-03 | First-login account linking | Existing architecture requires stable identity; no production link table or federation flow is implemented. | Link by immutable issuer + subject (iss + sub), unique per identity-provider issuer. Do not auto-link on email match alone. Require an administrator-controlled reconciliation for duplicate or ambiguous emails. | Account-link schema and migration |
| MFA-01 | Privileged-role factor policy | Eight privileged role groups are mandatory in the security architecture; WebAuthn preferred and TOTP allowed. | Require phishing-resistant WebAuthn/passkeys or security keys as the preferred factor. Explicitly decide whether TOTP is an allowed alternative. Do not permit email/SMS OTP to silently bypass privileged MFA. | Keycloak flow and privileged-role rollout |
| MFA-02 | Faculty policy | Faculty MFA is encouraged, then mandatory by P3 for grade-approving faculty; other faculty are opt-in. | Define the exact permission or assignment that makes a faculty account a grade approver, the enrollment deadline, and whether step-up is required for grade approval/lock actions. | Faculty enforcement and grade workflow step-up |
| MFA-03 | Student and parent policy | Student MFA is optional/age-appropriate; parent MFA is opt-in and strongly encouraged. | Keep separate student and parent policies. Confirm age-sensitive enrollment, guardian-linked recovery, and whether email/SMS OTP is permitted for these lower-risk account groups. | Student/parent enrollment and recovery |
| MFA-04 | Step-up actions | The security architecture names role grants, grade-lock override, fee waivers above a threshold, sacramental-record export, and refund approval. | Confirm thresholds, freshness window, and audit fields for each operation. Require a fresh factor challenge for privileged actions even when the user has an active SSO session. | Sensitive-operation enforcement |
| REC-01 | Privileged lost-factor recovery | Review recommends two independent approvers; existing security text also describes verified-channel recovery. | Require two authorized approvers who are not the account holder; revoke the lost factor and active sessions; notify previously verified channels; require new factor enrollment. No one-person self-reset for privileged accounts. | MFA recovery implementation and support runbook |
| REC-02 | Student/parent recovery | Existing policy describes registrar-assisted recovery tied to verified student/guardian relationships. | Keep registrar-assisted recovery scoped to verified school/guardian records. Never grant parent access merely from knowledge of a student's name, email, or ID. Record the evidence and approving staff member. | Student/parent recovery workflow |
| REC-03 | Emergency access | Existing architecture expects a break-glass path during staged migration. | Define account custody, eligible operators, required approvals, short expiry, alerting, permitted actions, and mandatory post-use review before production enforcement. | Production cutover |
| SESS-01 | Web session limits | Existing document proposes 10-minute access tokens and a 30-minute idle / 12-hour absolute web SSO session. | Treat these as proposals until the owner confirms usability and risk. Approve idle, absolute, refresh rotation/reuse handling, and per-role concurrent-session limits as one policy. | BFF/session store and user support |
| SESS-02 | Mobile session limits | Existing document proposes rotating refresh tokens and a 30-day maximum with device binding/remember-device behavior. | Approve a distinct mobile policy; require OS-protected credential storage, revocation per device, and clear lost-device handling. | SFC Connect OIDC integration |
| MSG-01 | Email/SMS service | No approved email/SMS provider or production messaging configuration is selected in this review. | Select only after confirming school ownership, verified sender/domain, deliverability, rate limits, bounce/abuse handling, privacy terms, data location, cost, and operational support. | OTP and recovery channels |
| CUT-01 | Local-login retirement | Current API still has local password login and 12-hour local JWTs. | Use an isolated pilot first; reconcile and link accounts; complete privileged MFA enrollment and recovery rehearsals; retain a monitored rollback path. Disable local sign-in only after signed go/no-go approval. | Production cutover |

## Conflicts to resolve before implementation

1. The feature catalog describes TOTP with email/SMS OTP fallback and says MFA is mandatory for admin/registrar/finance roles. The detailed security architecture names eight mandatory privileged role groups and allows TOTP as an alternative to WebAuthn. The security review recommends no email/SMS fallback that bypasses privileged MFA. These statements need one canonical, signed policy.
2. The feature catalog describes SSO as OIDC/SAML, while the technical delivery recommendation is OIDC Authorization Code + PKCE first. SAML should remain deferred unless an approved integration requires it.
3. The security architecture contains proposed web/mobile token and session lifetimes. These are target values, not the deployed 12-hour local JWT behavior. They must not be represented as implemented.
4. Recovery descriptions differ by role group. Privileged account recovery must be separate from ordinary verified-channel recovery for students/parents.

## Technical invariants that are not owner-selectable

These are required security properties, not product preferences:

- Validate OIDC signature, issuer, audience, expiry, state, nonce, PKCE verifier, and exact redirect URI.
- Identify an external account by issuer + subject (iss + sub), not email.
- Resolve active status, role, organization, campus, and resource permissions from trusted I-LEARN records on protected requests.
- Keep application RBAC, service ownership checks, tenant context, and PostgreSQL RLS as independent authorization layers.
- Do not enable JIT provisioning that silently grants a role or campus.
- Keep browser IdP tokens server-side behind a BFF; use an opaque HttpOnly, Secure, appropriately SameSite cookie and CSRF/origin protection.
- Rotate refresh credentials, detect reuse, support per-device and global revocation, and test logout and deactivation across clients.
- Audit factor enrollment, replacement/removal, recovery, role changes, step-up, session revocation, and privileged break-glass use.
- Do not permit production cutover until negative tests, recovery rehearsals, monitoring, backup/restore, support, and rollback evidence are approved.

## Approval record

All rows remain **PENDING**. Record the approving person's role, decision date, decision text, and any conditions in a signed ADR or an approved change request before using this register as implementation authorization.

| Decision group | Status | Approver | Date | Reference |
|---|---|---|---|---|
| IdP hosting / realm / linking | PENDING | — | — | — |
| Role-to-MFA policy | PENDING | — | — | — |
| Recovery and break-glass | PENDING | — | — | — |
| Email/SMS service | PENDING | — | — | — |
| Web/mobile session policy | PENDING | — | — | — |
| Local-login cutover | PENDING | — | — | — |

## Source documents reviewed

- apps/api/prisma/schema.prisma — canonical Role enum.
- docs/03-feature-catalog-and-modules.md — M2 scope and 11 role templates.
- docs/05-security-compliance-and-integrations.md — identity, MFA, recovery, and session policy.
- docs/security/MFA-SSO-ARCHITECTURE-REVIEW-2026-12-13.md — implementation evidence and staged architecture review.

**Change safety:** documentation only. No provider, account, session, production secret, schema, or runtime authentication behavior is changed by this register.
