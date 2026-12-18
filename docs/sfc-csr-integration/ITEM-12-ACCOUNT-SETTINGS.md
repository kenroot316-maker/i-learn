# Item #12 — Account Settings Page (H5): implementation record

**Status:** implemented on `feat/sfc-csr-parity-integration`; awaiting owner review and merge.
**Legacy reference:** SFC-CSR/AASS `apps/web/src/app/(account)/settings/page.tsx` (the (account) route group gate + role-filtered sections), `apps/web/src/components/version.ts` (the one version stamp, audit 46-b §2.5), `apps/web/src/components/portal/shell.tsx` UserMenu (the gear → Settings entry).
**Tracked by:** matrix H5 (P3 — "i-learn has /account incl. self-service password, settings page absent").

## What landed (commit ledger)

| Commit | Contents |
|---|---|
| `d01a2bb` | Web: `apps/web/src/components/version.ts` (new — the one version stamp, `v0.1.0` in step with `apps/web/package.json`) + `apps/web/src/app/(account)/settings/page.tsx` (new — the four-section settings page) |
| `003b743` | Web: `shell.tsx` UserMenu gains the Settings entry (gear icon, `/settings`) above Profile — the same position and order legacy's UserMenu uses; every other byte of the shell untouched |

## Design decisions (ported from legacy, adapted honestly)

1. **The route wears the (account) gate** — the same contract /account established: one page for every role, rendering inside whichever portal shell the signed-in role belongs to (the layout's `AccountGate` resolves the shell; the page itself never reasons about role gating).
2. **Security section is a pointer, not a second form** (NAMED ADAPTATION vs legacy, which hosts the password form on settings itself): i-learn's self-service password change lives on `/account` and its API contract is session-destroying — `PATCH /auth/password` ends the caller's token the moment the hash changes, and the page redirects to sign-in. Hosting that form on TWO pages would mean keeping two copies of the same validation and flow in sync; the settings card states exactly where the form lives and links there. The card is real navigation with a real description of the posture, not a stub.
3. **Campus settings is SUPER_ADMIN-only** (legacy parity): per-campus links into `/admin/campuses/:id` with the Faith Formation badge and level-type count. The courtesy filter mirrors the API's 403 the way the sidebar does — the hidden-link-must-never-be-the-boundary rule stands; the API gates the editor.
4. **Profile & contact pointer** with the legacy's role-filtered sub: for STUDENT/PARENT the identity fields are registrar-owned, and the sub says so.
5. **About card** — version stamp (from the new single-source `version.ts`, the same audit-46-b §2.5 principle: one answer to "which build is this"), signed-in email, role label, active campus — all from the session, nothing invented.
6. **PORT ADAPTATION (named): the Appearance card is deliberately not ported.** Legacy's light/dark/follow-system switcher runs on `next-themes`; this repo's Lucerne design system ships light-only (no `darkMode` tokens in tailwind.config, no theme provider in the tree). A theme switch here would offer a choice with nothing behind it — a dishonest control. It lands with the dark-mode design work, not before.
7. **The version constant is honest about being new:** `v0.1.0` matches `apps/web/package.json` exactly — legacy's `v2.3.0` lineage is the OTHER product's history; carrying it over would misstate this build's identity.

## Verification performed

- Every primitive the page uses was verified against this repo before the push: `PageHeader` (portal/shell), `Card`/`CardHeader`/`Badge`/`Button` (components/ui — BadgeTone includes `purple`), `Icon` names `gear`/`chevronRight` (components/icons), `roleLabel` (lib/portals), `useSession` exposing `user`/`activeCampus`/`campuses` with `faithFormationEnabled`/`levelTypes` (lib/session).
- The shell push reproduces the fetched branch file byte-for-byte with exactly one insertion (the Settings link); the drawer scroll-lock effect, CampusChip switcher, suspension banner dismissal persistence and PageHeader wrap lesson all ride unchanged.
- Route check: `(account)` is a route group (no path segment), so the page mounts at `/settings` — the exact href legacy's UserMenu uses.

## Not verified here (honest limits)

- No browser pass yet: the page renders through the session gate, so the visual states (empty campuses list for a fresh super-admin, non-staff sub text) need the verify matrix's route shots once the branch reaches a non-production environment. Added to the §4 owed-routes awareness via the matrix citation commit.

## Rollback

Both commits are purely additive (two new files, one menu entry). Reverting them restores the pre-item-#12 tree byte-for-byte; nothing touched the API, the schema, or production.
