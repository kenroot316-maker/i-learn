# M1–M2 Initial Implementation Review

**Baseline branch:** `test/11-role-tenant-qa`  
**Reviewed source:** current PR #39 head before this documentation update  
**Scope:** M1 Tenancy & Organization Management; M2 Identity, Access & RBAC  
**Review result:** No module declared fully Complete. Statuses are reflected in `docs/FEATURE-TRACEABILITY-MATRIX.md`.

## 1. M1 — Tenancy & Organization Management

| Requirement | Finding | Status |
|---|---|---|
| M1.1 Organization provisioning & onboarding wizard | `tenancy.controller.ts` provides SUPER_ADMIN-only POST/GET organizations. Creation directly writes the Organization row; no multi-step onboarding orchestration, default campus/AY/brand/first-admin transaction, or creation audit call was found in the controller. `network-tenancy.mjs` verifies basic create/list only. | Partially complete |
| M1.2 Campus registry & profile | Create/list/detail/update endpoints exist. Campus schema contains organizationId, name, slug, levelTypes, Faith toggle, featureFlags, admissionCode. It does not contain the catalog's DepEd/CHED institution/school codes, address or contact channels. Campus update is audited; createCampus has no audit call. | Partially complete |
| M1.3 Academic year & term configuration | AcademicYear and Term schema models exist. Academic service provides list/create years and create terms; creates are audited and date order is validated. The reviewed service does not enforce Basic Ed's four-quarter structure or College's two-semester + optional summer structure. No complete academic-calendar configuration E2E evidence was established in this pass. | Partially complete |
| M1.4 Level & grade enablement per campus | Campus stores `levelTypes: AcademicLevelType[]` for JHS/SHS/COLLEGE. It does not store a per-campus enabled grade list. | Partially complete |
| M1.5 SHS strand & college program enablement | Program labels exist on application/section-related records, but no LevelProgram or equivalent per-campus allowed strand/program registry was found. The presence of free-form program labels is not equivalent to controlled enablement. | Partially complete |
| M1.6 Branding & white-labeling | No BrandingProfile model or organization/campus logo, theme, portal-subdomain or email/SMS identity configuration flow was found in the audited schema/API paths. | Missing |
| M1.7 Policy inheritance & campus overrides | Campus JSON featureFlags exist, but no organization-level policy defaults/inheritance and validated campus override engine was found. Feature flags are not equivalent to policy inheritance. | Missing |
| M1.8 Subscription & module licensing | No Subscription model, license entitlement service or module-license enforcement route was found in the audited schema/API. | Missing |
| M1.9 Tenant lifecycle & data retention workflow | No organization/campus suspension, offboarding, tenant export/deletion workflow or retention orchestration was found in the audited API/schema. | Missing |
| M1.10 Integration marketplace registry | No IntegrationRegistry model or approved third-party integration marketplace flow was found. | Missing |

### M1 source evidence reviewed

- `apps/api/prisma/schema.prisma`: Organization, Campus, AcademicYear and Term models. Campus has a limited levelTypes/featureFlags/Faith toggle configuration.
- `apps/api/src/modules/tenancy/tenancy.controller.ts`: organization and campus create/list/detail/update endpoints.
- `apps/api/src/modules/academic/academic.controller.ts` and `academic.service.ts`: year, term, section, subject, faculty and load operations.
- `scripts/verify/network-tenancy.mjs`: organization creation/listing, campus creation/listing/detail/update, role restrictions and organization-scoped network summary.
- `apps/web/src/app/(admin)/admin/campuses/page.tsx` and `campuses/[id]/page.tsx`: campus administration UI.

### M1 highest-priority gaps

1. Build an audited, transactional tenant onboarding workflow rather than treating organization creation as onboarding completion.
2. Decide and model campus identifiers/contact/branding and the controlled grade/strand/program registry.
3. Implement policy inheritance/overrides and licensing only after product policy and entitlement rules are agreed.
4. Add tenant suspension, export, retention and deletion runbooks with safeguards and approval.
5. Add audit assertions for organization/campus creation and test all lifecycle transitions using disposable organizations.

## 2. M2 — Identity, Access & RBAC

| Requirement | Finding | Status |
|---|---|---|
| M2.1 SSO via Keycloak (OIDC/SAML) | Reviewed login path performs local email lookup + bcrypt password comparison and signs a local JWT. No Keycloak/OIDC/SAML provider integration was found. | Missing |
| M2.2 MFA enforcement | No MFA enrollment, TOTP/OTP challenge, recovery code or mandatory-role MFA flow was found in the reviewed auth/schema paths. | Missing |
| M2.3 Password policies | Explicit password helper rejects the known demo default and enforces a minimum length; DTOs have length checks. No password history, periodic rotation, breached-password list or per-organization policy configuration was found. | Partially complete |
| M2.4 Role templates per campus | Eleven canonical role keys exist as an enum/list and endpoint guards use static `@Roles` metadata. No RoleTemplate, Permission or UserRoleAssignment policy model was found in Prisma. | Missing |
| M2.5 Fine-grained RBAC | Static role guards, tenant binding and RLS helpers provide useful coarse-grained controls. The reviewed RolesGuard checks only whether the user's role is in a static allowed-role list; no configurable module + action + data-scope permission engine was found. | Partially complete |
| M2.6 Delegated administration | CAMPUS_ADMIN can create/update non-network roles on its own campus and cannot create network roles or modify foreign-campus users. The controller does not enforce a rule that the administrator may grant only permissions/roles it itself holds; the declared CAMPUS_ASSIGNABLE list is not used to implement a role-template delegation model. | Partially complete |
| M2.7 Session management | JWT authVersion fingerprints password hash, role and campus; sessionGeneration invalidates tokens on relevant account transitions. There is no session/device table or API for device inventory, concurrent-session limits, idle timeout or selective remote logout. | Partially complete |
| M2.8 API keys & service accounts | No ApiKey/ServiceAccount schema model or scoped credential lifecycle endpoints were found. | Missing |
| M2.9 Account lifecycle & bulk provisioning | User create, update/deactivate and password reset flows exist; generated passwords are returned once. Bulk staff/student account import and graduation offboarding were not evidenced in the reviewed user API. | Partially complete |
| M2.10 Directory sync | No SCIM integration for Google Workspace or Microsoft Entra was found. | Missing |
| M2.11 Support impersonation | No dual-authorized, time-boxed, audited support impersonation workflow was found. | Missing |
| M2.12 Login anomaly & brute-force protection | Login has fixed-window IP/account limits and password-change throttling. The limiter is explicitly process-local, so it is not a distributed control across Vercel instances/restarts. No impossible-travel or adaptive MFA system was found. | Partially complete |

### M2 source evidence reviewed

- `apps/api/src/modules/auth/auth.controller.ts`: local email/password login, password change and login throttles.
- `apps/api/src/modules/auth/jwt-auth.guard.ts`: re-reads current account, rejects inactive accounts and stale authVersion, then binds tenant context.
- `apps/api/src/modules/auth/roles.guard.ts` and `roles.decorator.ts`: static role allow-list checks.
- `apps/api/src/common/tenant-context.ts`: role-based tenant selection; campus-scoped roles fail closed without a campus and cannot select another campus.
- `apps/api/src/common/with-tenant.ts`: transaction-scoped Postgres `app.tenant_id` for RLS.
- `apps/api/src/modules/users/users.controller.ts`: campus/network directory scope, user create/update/reset and audit events.
- `apps/api/src/modules/users/passwords.ts`: crypto-generated one-time passwords and limited explicit-password checks.
- `apps/api/src/common/rate-limiter.ts`: process-local fixed-window limiter.
- `scripts/verify/user-profile-security.mjs`: tests campus directory isolation, campus admin role restrictions, generated credentials and session-generation behavior.
- `scripts/verify/network-tenancy.mjs`: tests cross-campus and cross-organization boundaries.

### M2 highest-priority gaps

1. Agree identity-provider direction (local auth vs Keycloak/other OIDC provider) before implementing SSO.
2. Add MFA and recovery before production use by admin, registrar and finance roles.
3. Replace static role allow-lists with a tested permission/action/data-scope model, including grant ceilings and separation of duties.
4. Decide whether true server-side sessions/device controls are required; current authVersion invalidates all prior tokens but does not provide session inventory.
5. Move login throttling to a shared/distributed store or edge control before multi-instance production.
6. Define password policy, lifecycle and breach-response requirements.

## 3. Important distinction

The reviewed implementation has meaningful tenancy safeguards: account revalidation, role-based network scope, campus mismatch rejection, RLS transaction context and dedicated cross-campus negative tests. These are valuable foundations. They do not mean the full original M1/M2 specifications are complete.

No code, schema, production data, environment variables, credentials or production deployment were modified during this review.
