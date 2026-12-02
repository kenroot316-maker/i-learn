# Parent multi-campus campus-selector follow-up

**Branch:** `feature/parent-multicampus-selector-2026-12-02`  
**Base:** `feature/student-transfer-foundation-2026-12-02`

## User-visible behavior
- Parents load campuses from `GET /portal/campuses`, not the broad tenancy directory.
- The endpoint returns the home campus plus active campuses with a persisted GuardianCampusAccess membership.
- When more than one campus is authorized, the existing campus chip becomes a selector in the parent portal.
- The selected parent campus persists across reloads. If a previously selected membership is revoked or the campus is no longer active, the UI clears only that stored tenant and returns the parent to their home campus.
- All campus switching remains server-authorized by JwtAuthGuard; the UI list is not itself an authorization boundary.

## Privacy safeguards
- The parent session continues to identify the account by its home-campus User row and authVersion.
- Alternate campus selection requires an active GuardianCampusAccess row and an ACTIVE Campus.
- Parent child lists explicitly scope GuardianStudent links to the selected Student.campusId. GuardianCampusAccess permits resolving the Guardian identity, not exposing source-campus siblings or unrelated students.
- Child detail still verifies an exact GuardianStudent link and Student RLS.
- Disposable family-communications CI inserts a temporary membership, checks authorized campus listing, performs a destination-context auth/portal request, proves source-campus children are not included, and removes the fixture in finally.

## Validation
- WSL runner workflow: Prisma validate, workspace type-check, API unit tests, and production build.
- Standard CI family privacy matrix: includes temporary GuardianCampusAccess membership checks against disposable PostgreSQL.
- No production migration, deployment, or user record changes.
