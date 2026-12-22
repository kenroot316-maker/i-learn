# Security re-audit #78 — items 1–4 executed (2026-12-22)

## Re-audit complete — items 1–4 executed, fixes landed on `dev`

**Scope:** read-only audit per this issue; per item 5, fixes landed on the dev branch only (no prod changes). Final CI: **[run 50985958181 — SUCCESS](https://github.com/kenroot316-maker/i-learn/actions/runs/50985958181)** on dev tip `e8d164b` (both jobs green: typecheck + 675 API tests + production builds; seeded-PostgreSQL feature matrices + real-browser checks).

### Item 1 — SUPER_ADMIN special-case enumeration: 27 branches audited
14 intended (matrix-consistent), 10 intended-but-undocumented (now documented), 3 suspect → **fixed** (one class: missing organization fence):
1. `audit.service.ts readVisible()` — the SA/HR network branch enumerated `campus.findMany()` unfiltered and honored `filters.campusId` for any campus → now org-clamped (mirroring `networkCampuses`); `filters.campusId` outside the org returns `[]` (fail-closed).
2. `announcements.controller.ts` — SA campus targeting on create/suspension now validated (400 `Campus not found.` / 400 `Campus belongs to a different organization.`, mirroring `assertFlagsCopySource`).
3. Announcements delete probe loop — clamped to the caller's organization.
Specs: NEW `audit.service.spec.ts` (8 tests) + `announcements.controller.spec.ts` +7 tests.

The 10 undocumented grants now have matrix rows/lines (Users network directory+transfer, Tasks oversight read, Outreach rings incl. flush, Elections MANAGER_ROLES, Media admin set, College STRUCTURE_WRITE, Excuses SA-submit testing path). `docs/PERMISSION-MATRIX.md` re-synced +114/−5: new sections College / Materials / Notifications inbox / Outreach / Early-warning + 23 route-level rows; corrections where the doc was wrong (media ADMIN_ROLES = SA,CA,REG,PRIN,DEAN; attendance `staff/me` has no `@Roles`).

### Item 2 — superadmin cannot bypass campus tenant isolation: **PASS**
Proof chain: `x-tenant-id` is captured request-only; the tenant store's `campusId` has exactly two writers, both in `bindTenantToUser` (tenant-context.ts:70/84); campus-bound users are pinned (foreign header → 403); a campus role without a campus is refused (fail-closed); only `['SUPER_ADMIN','HR_OFFICER']` may switch tenants. 247 `requireTenantCampusId()` sites; RLS fails closed on an empty GUC (`NULLIF(current_setting('app.tenant_id', true), '')`); the 3 guard-free surfaces resolve the tenant server-side (enrollment slug / admission code / HMAC-signed media token). Bypass hunt: zero tenant-table Prisma calls outside `withTenant` (63 hits, all shared/null-campus tables). Dynamic evidence: tenancy walls + `sqlAsApp` RLS proofs across 20 matrices (incl. admissions-rls "no tenant → every table fails closed", network-learners UPDATE 0 / 42501 proofs).

### Item 3 — shared tables (Campus, Organization, Person, GuardianStudent): **PASS**
Every `GuardianStudent` join (12 sites) is predicated on an in-tenant identity; `Person` is never an access primitive (matched only to attach campus-scoped Guardian rows; 409 on cross-campus guardian); Campus/Organization reached only via sanctioned §3 reads. New endpoints verified per-site: college officers (`assertEnrolledIn` in-tenant), outreach consent (explicit campus predicate), profiles (in-tenant gate), portal children (explicit-link check), enrollment directory/transferee, network learners (org-clamped + SECURITY DEFINER revalidation).

### Item 4 — self-service password change: **PASS** (code + unit specs), test gap found and closed
`PATCH /auth/password` enforces current-password re-auth (bcrypt), 5/5-min throttle, AuditLog `user.password_changed` `{method:'self-service'}`, authVersion token invalidation — 7 unit specs. Gap: no dynamic matrix exercised the flow → added a final section to `scripts/verify/user-profile-security.mjs`: wrong-current → 401, rotation → 200, owner-SQL audit-row assertion, pre-rotation token → 401, second rotation → token invalidation, fresh sign-in proof.

### RLS plan addendum — verified complete (earlier pass)
All integration tables registered in `scripts/db/001-rls.sql` (lines 28-29/61/67-69/76-78/84-86/93-96/123-127); `apply-rls.mjs --dry-run` + apply run in CI.

### Commits on dev (in order)
- `36b7a79` — org fence fixes + specs
- `04195d8` — PERMISSION-MATRIX.md re-sync
- `62e1a44` — dynamic password-change checks
- `a836abd` — verify fix: finish the password matrix with a second rotation (the seeded default `ChangeMe_123` is policy-blocked as a new password — `explicitPasswordError` — so no API restore path exists; the workflow reseeds anyway)
- `f3779d0` — verify fix: reseeding now restores the documented credential on every seeded account (`passwordHash` added to update payloads — matrices must be order-independent)
- `e8d164b` — verify fix: `campus.flags.copied` is a network-plane governance row (`campusId` null, like `organization.renamed`) so its actor can still see it under the new org fence

### Observations (no action, recorded)
- `GET /tenancy/campuses` is any-authenticated (campus pickers) — consistent with §3 shared tenant-unit table; now documented in the matrix.
- `profiles.requireCampus()` throws 404 vs 400 elsewhere — cosmetic.
- `campus.updated` audit rows stay campus-scoped (enroll-funnel proves them inside the tenant); if an SA patches a foreign-org campus the row is actor-blind — acceptable, noted.
- Rate limiting remains process-local (documented; an ingress limiter is a future item).

---
_Posted as a repo document because the automation PAT has Contents access only (no Issues:Write); paste this file into [issue #78](https://github.com/kenroot316-maker/i-learn/issues/78) if a comment there is preferred._
