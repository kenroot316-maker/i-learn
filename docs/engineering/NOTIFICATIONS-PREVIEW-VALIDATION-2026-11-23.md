# Notifications Preview validation — 2026-11-23

## Scope

This note records the manual Firebase Web Push validation performed against the isolated PR #33 Preview environment. It is a bounded Preview test record, not a release approval.

- Git branch: `feat/whole-school-operating-system-upgrade`
- Frontend exact tested commit: `dd985fd6bfe2b5c64e0d97c74122ad2665d47555`
- Frontend Preview deployment: `dpl_2ExPN7rdB63MrM8vBF9JUxBUSMRw` — READY
- Frontend Preview: https://i-learn-2mxe0bsqv-aass-3547.vercel.app
- API Preview backing the branch alias: prior READY API deployment `dpl_9akm9MxrRzXHzWUywTQWta1Asa5w` (commit `e63e0e79c2b185fcae849c09ede184cbbe6e550e`); `/v1/health` returned HTTP 200 with database status `up` during this validation.
- Neon project: `i-learn-db`
- Isolated Neon branch: `pr33-fcm-integration-test` (`br-delicate-dream-azc3hweu`)
- Database: `i_learn`

No production deployment, production database, or shared preview-staging database was changed.

## Confirmed browser / delivery findings

1. The frontend initially failed because it imported and called `isWindowSupported`, which is not exported by the Firebase Messaging JavaScript module version in use.
2. The feature branch now imports and calls `isSupported()`. The exact-head frontend Preview build completed successfully; TypeScript compilation and Next.js production compilation completed.
3. The live Preview's `/firebase-messaging-client.js` contains `isSupported()` and no longer contains `isWindowSupported`.
4. A user signed in as the Preview Campus Administrator, enabled browser notifications, and confirmed that a test announcement produced a desktop notification.
5. The isolated database contains an FCM installation record and an audit event for each of the four test roles at different times: Campus Administrator, Student, Parent, and Faculty.
6. The in-app notification inbox contains test notification rows for all four roles.

Firebase's current documentation confirms:
- The FCM HTTP v1 Message target includes `fid`, the Firebase Installation ID.
- The FCM JavaScript Web SDK recommends retrieving and storing FIDs for targeted messages.
- `register()` reports the FID through `onRegistered()`.

References:
- https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages
- https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages/send
- https://firebase.google.com/docs/cloud-messaging/web/get-started
- https://firebase.google.com/docs/cloud-messaging/manage-tokens

## Multi-account / multi-device qualification

The test accounts in the isolated database are:

- `preview-admin@aass.local` — CAMPUS_ADMIN
- `preview-student@aass.local` — STUDENT
- `preview-parent@aass.local` — PARENT
- `preview-faculty@aass.local` — FACULTY

The user confirmed that the role-targeted test worked. The user has only one available device/browser and cannot test four independent browser profiles/devices at the same time.

The `NotificationInstallation` table uses a unique FID. When the same browser/FID is registered by another account in the same campus, the installation ownership is reassigned to the latest account. At the last database check, two current installation rows remained (Campus Administrator and Parent); Student and Faculty had earlier `notification.push-enabled` audit events but did not own a current installation row after the shared browser was reused.

Therefore:
- **Verified:** browser permission, Firebase client initialization, at least one real desktop push delivery, FID persistence, and in-app inbox delivery for all four roles.
- **Not yet verified:** four distinct browser installations receiving role-targeted pushes simultaneously, and the full multi-device lifecycle (device rotation, sign-out/account switch, disable/unregister) across independent devices.
- The lack of additional hardware is a deferred test limitation, not evidence of a product failure.

## CI / build status at this checkpoint

- Vercel frontend deployment for exact commit `dd985fd` is READY.
- The latest GitHub Actions run for exact commit `dd985fd` is `45090675688`. Its verification job failed without recorded step entries; the PostgreSQL/browser integration job was skipped. The job-logs endpoint returned NOT_FOUND because no job log blob was available.
- A retry of the failed verification job was requested. It ended with the same no-step failure; the integration job was skipped again.
- This is **not** a passing CI result, and it is **not** evidence that application tests failed. Typecheck/Jest/full CI and seeded PostgreSQL/browser workflows remain unverified by GitHub Actions.

## Release status

PR #33 remains draft, open, and unmerged. No Production release is approved by this validation note.

Before Production release, continue to require:
1. Recover executed GitHub Actions runner results and obtain exact-head typecheck, unit-test, build, PostgreSQL/RLS and browser-matrix evidence.
2. Complete independent multi-device push verification when separate devices or browser profiles are available.
3. Complete the unrelated governance, privacy, security and ownership decisions listed in `REMAINING-DEEP-AUDIT-2026-11-22.md`.
4. Build and verify frontend and API Preview deployments from the same final source head.
5. Obtain explicit release approval before any merge or Production deployment.
