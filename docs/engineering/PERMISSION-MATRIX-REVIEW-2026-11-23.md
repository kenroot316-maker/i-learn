# Permission-matrix source review — 2026-11-23

This is a focused source-review addendum for the maintainer of
`docs/PERMISSION-MATRIX.md`. It is deliberately **not** a replacement role
matrix. The main matrix identifies the grades/permissions work package as its
maintainer; update that artifact in coordination with its owner.

Reviewed against feature branch
`feat/whole-school-operating-system-upgrade`, head
`292b36fe06a067ac0018873f2e11cf16d4d695e4`.

## Cross-cutting enforcement confirmed

- `JwtAuthGuard` resolves the current account from the database on every
  protected request, rejects inactive or session-invalid accounts, and binds
  tenant context from current account data.
- `RolesGuard` returns true when no route/class role metadata is declared.
  That is **not** a public route where `JwtAuthGuard` is also applied at the
  controller level; it means authenticated users of any role pass the coarse
  role gate, subject to service and tenant checks.
- Do not infer unrestricted access from the absence of `@Roles`: inspect
  controller guards and service-level ownership checks. Conversely, no
  `JwtAuthGuard` on the public admissions controller is deliberate; its
  reference/token credential model is documented in that controller.

## Suggested additions to the existing matrix

### 1. Notifications — `apps/api/src/modules/notifications/notifications.controller.ts`

Controller guards: `JwtAuthGuard, RolesGuard`.

| Action | Coarse route rule | Service / tenant restriction |
|---|---|---|
| `GET /notifications` | Any authenticated role (no `@Roles`) | Lists only caller's own rows in the active campus |
| `GET /notifications/unread-count` | Any authenticated role | Counts only caller's own unread rows in the active campus |
| `POST /notifications/push-installation` | Any authenticated role | Requires active campus account; registers FID for the JWT subject and active campus |
| `DELETE /notifications/push-installation` | Any authenticated role | Removes only the caller's own FID within the active campus |
| `POST /notifications/read-all` | Any authenticated role | Marks only caller's own unread rows read |
| `POST /notifications/:id/read` | Any authenticated role | Updates only a row matching id + campus + caller user id; foreign/unknown ids no-op |
| `POST /notifications/announce` | REGISTRAR, CAMPUS_ADMIN, SUPER_ADMIN | Fans an announcement to active users in the current campus; caller is audited |

Evidence: `notifications.controller.ts`, `notifications.service.ts`,
`notifications.dto.ts`, and `auth/roles.guard.ts`.

### 2. Finance student statements — `apps/api/src/modules/finance/finance.controller.ts`

Both routes already have the coarse role set
`FINANCE_ROLES + STUDENT + PARENT`:

- `GET /finance/students/:studentId/statement`
- `GET /finance/students/:studentId/statement/payments`

The `assertStatementAccess()` helper in
`finance/finance.allocations.ts` narrows STUDENT to the row whose
`Student.userId` is the caller, and PARENT to rows linked through
`GuardianStudent` to the caller's `Guardian.userId`. Both checks explicitly
bind the student and guardian records to the active campus and take key-share
locks during the access check. Finance roles (ACCOUNTING, CAMPUS_ADMIN,
SUPER_ADMIN) are campus-scoped by RLS and the controller role guard.

### 3. Administrative password reset — `apps/api/src/modules/users/users.controller.ts`

Route: `PATCH /users/:id/password`.

Coarse route roles: SUPER_ADMIN, HR_OFFICER, CAMPUS_ADMIN. Additional service
rules narrow that set:

- HR_OFFICER may reset users only within the HR account's organization.
- CAMPUS_ADMIN may reset users only within their own campus.
- A network-level target account can be reset only by SUPER_ADMIN.
- A caller cannot use this endpoint to reset their own password; self-service
  password changes use `PATCH /auth/password`.
- The plaintext is never stored, logged, or echoed for an explicitly supplied
  password; an automatically generated password is returned once.

The matrix's existing Users section lists list/create/update but does not list
this reset-password route.

## Notification delivery verification context

The isolated Preview test confirmed inbox notification rows for
Campus Admin, Student, Parent, and Faculty. A real browser push notification
was delivered to the user's available desktop browser. Each role also generated
a push-enabled audit event when enabling push, but the user had only one device
and reused one browser profile. Because one Firebase Installation ID is owned
by one account at a time, four independent concurrent browser installations
were not tested. This remains a deferred multi-device test, not a failure.

## Verification boundary

- This is a source review; it is not a live permission integration test.
- GitHub Actions for exact head
  `292b36fe06a067ac0018873f2e11cf16d4d695e4` failed before recording runner
  steps; the PostgreSQL/browser integration job was skipped. Therefore the
  reviewed permissions have not been revalidated by the full CI matrix on this
  exact head.
- No schema, RLS, permission behavior, accounts, or production resources were
  changed by this review.
