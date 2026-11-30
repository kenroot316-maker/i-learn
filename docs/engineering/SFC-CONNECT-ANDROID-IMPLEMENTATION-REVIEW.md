# SFC Connect Android Implementation Review

**Mobile repository:** [kenroot316-maker/sfc-connect-android](https://github.com/kenroot316-maker/sfc-connect-android)  
**Baseline branch/commit:** `main` / `0e835755a95d1ef1fdf319e947f49708fd0dc2c4`  
**Baseline date:** 2026-11-26  
**Latest successful Android CI run reviewed:** [#45797670462](https://github.com/kenroot316-maker/sfc-connect-android/actions/runs/45797670462)  
**Purpose:** assess the native companion against the accepted one-app/all-roles/shared-I-LEARN-backend requirements. This is a static source/build audit, not a physical-device or production sign-off.

## 1. What exists

The separate repository contains a native Kotlin + Jetpack Compose Android application. The current source tree has:

- 177 tracked files.
- 14 Retrofit API interfaces and 14 repository implementations.
- 15 ViewModels and 14 Compose screen files.
- 28 unit-test source files.
- No `app/src/androidTest` instrumentation test source.
- No Gradle wrapper (`gradlew` / `gradle/wrapper`).
- No Firebase/FCM, chat, WorkManager, Room database or push-messaging implementation in the source tree.

The app has QA and Live product flavors and is wired to the I-LEARN API through HTTPS. It does not connect directly to PostgreSQL, which is the correct architecture for a mobile client.

### 1.1 Actual environment wiring

The current `MainActivity` reads `BuildConfig.API_BASE_URL`, creates the authentication and public-admissions repositories when that URL is nonblank, and enables sign-in when the auth repository exists. After authentication, it builds role workspace repositories for communication, academic catalogue, student/parent portals, elections, admissions administration, tasks, attendance, grading, excuses and media.

Configured endpoints in `app/build.gradle.kts`:

- QA: `https://i-learn-qa-api.vercel.app/`
- Live: `https://i-learn-api.vercel.app/`

The Live flavor is capable of authenticating real school accounts. No automated production login or production transaction was performed in this audit.

**Documentation drift:** some older Android design/API documents still say sign-in is disabled and repositories are not injected. That statement is contradicted by the current `MainActivity` source. Update those documents to match the current code rather than using the old statements as current implementation status.

## 2. Role and dashboard coverage

The native app maps all 11 canonical role strings, but it does not yet provide 11 distinct dashboards.

| Role | Current home destination | Current mobile coverage |
|---|---|---|
| STUDENT | Student | Student workspace, tasks, elections, academic catalogue, inbox |
| FACULTY | Faculty | Faculty workspace, tasks, attendance, gradebook, excuses, academic catalogue, elections |
| PARENT | Parent | Linked children, child details, excuse letters, elections, inbox |
| SUPER_ADMIN | Generic Administration | Some task/gradebook/academic/admissions/election functions; no network control plane |
| CAMPUS_ADMIN | Generic Administration | Some task/gradebook/academic/admissions/election functions; no campus settings/user control plane |
| REGISTRAR | Generic Administration | Admissions desk is read-only; no mobile decision/provisioning workflow |
| PRINCIPAL | Generic Administration | Shared academic/task/gradebook/excuse functions; no dedicated leadership dashboard |
| DEAN | Generic Administration | Shared academic/task/gradebook/excuse functions; no dedicated College leadership dashboard |
| ACCOUNTING | Generic Administration | No cashier, finance administration or payment workflow |
| FFC | Generic Administration | No Faith Formation workspace |
| HR_OFFICER | Generic Administration | No employee/HR workspace |

The presentation layer recognizes all roles, but eight administrative roles share one generic `ADMINISTRATION` destination. Accounting, FFC and HR Officer have no domain-specific mobile workspace. UI role filtering is not a permission grant; the API must remain authoritative.

## 3. Mobile API coverage and gaps

| Domain | Native API coverage | Important missing parity |
|---|---|---|
| Authentication | Login and current-user validation | No password reset/change, refresh-token or server logout API in the mobile interface |
| Applicant admissions | Public campus lookup, draft create/save, submit, lookup/status, upload/defer/declare documents | Applicant side is meaningful; registrar admin API is GET-only and cannot decide, request changes, approve or reject |
| Academic catalogue | Read academic years, sections, subjects, faculty and loads | No mobile academic setup writes, curriculum management, sectioning or scheduling |
| Attendance | Read roster and mark attendance | No session open/close, scan/QR/RFID, attendance reports or staff attendance workflow |
| Grading | Read sheet, save scores and finalize | No review/lock/unlock-request approval or report-card publication controls |
| Tasks | Student/faculty task lists, detail/start/autosave/submit/history, faculty load picker/create/publish, grading queue/board/manual submission grading | No native quiz/question authoring, task edit/archive/duplicate, bulk actions, analytics or gradebook-push endpoint |
| Excuses | List, summary, mine, submit and decide | Good narrow workflow; broader family communication still absent |
| Elections | Voter list/ballot/cast/receipt verification; admin create/configure positions/candidates/officers, roll, results, audit, chain and lifecycle | Voter reactions are absent; no mobile E2E ballot QA or media upload workflow |
| Communication | In-app notification list/unread/read/read-all and announcement list | No FCM, SMS/email delivery, chat, compose/publish workflow or notification preferences |
| Student portal | Read profile, schedule, grades, attendance and finance | Read-only; no payment, profile changes or complete student records/faith/health features |
| Parent portal | Read linked children and child details | Read-only; no payment, messaging, booking or full family communication |
| Media | Upload | No general authorized file listing/download/document vault |
| Finance | Student/parent finance is read-only data | No cashier, assessment, payment, receipt, refund, reconciliation or online payment client |
| Faith Formation | None | No sacrament, retreat, service-hour or FFC workflow |
| HR | None | No employee profile, leave, qualification, evaluation or training workflow |
| Network/tenancy/user administration | None | No Super Admin network/campus/user/role/policy/audit mobile control plane |
| Calendar and messaging | None | No school calendar, parent-teacher booking or two-way messaging |

The mobile app is therefore a connected companion foundation, not full parity with the 15-module web platform.

## 4. Communication, real-time chat and push requirements

The current app has an in-app inbox backed by the Notifications and Announcements APIs. It does not implement:

- Firebase Cloud Messaging registration/token lifecycle or push delivery.
- Real-time chat transport (including Ably Chat).
- Message/thread persistence and unread/read receipts for conversations.
- Administrator-configurable who-can-message-whom policies.
- Class/section/department-specific messaging boundaries.
- Moderation, block/report, safeguarding escalation or quiet-hour controls.
- Parent/faculty two-way messaging.

The accepted messaging requirement remains **Missing / not implemented**. An in-app notification inbox is not a chat system and does not satisfy push notification delivery.

## 5. Offline, authentication and device security

### Existing safeguards

- Access token is encrypted with AES-GCM using a non-exportable Android Keystore key.
- Offline JSON snapshots are AES-GCM encrypted and account-namespaced.
- Offline session identity is cached for up to 24 hours.
- Sign-out clears the local token and account-scoped cache.
- Offline mode is read-only; the app explicitly tells users that school transactions require a live connection.
- Android manifest sets `allowBackup=false` and `usesCleartextTraffic=false`.
- Election receipts are stored in an account-scoped encrypted cache and have a 365-day local expiry.

### Remaining security/operational gaps

- No refresh-token or server-side logout interface; sign-out currently clears local state.
- No biometric re-authentication/app lock.
- No certificate pinning or device integrity attestation was found.
- No offline mutation queue, conflict resolution or idempotent replay workflow; read-only is safer than pretending queued writes exist.
- A cached offline identity/data snapshot can remain available for up to 24 hours after the last validated online session. This is an explicit offline policy and should be approved for sensitive roles/data.
- No crash reporting or mobile security telemetry was found.

## 6. Build, test and release status

The latest successful workflow reviewed is [Android CI #45797670462](https://github.com/kenroot316-maker/sfc-connect-android/actions/runs/45797670462), on main commit `0e835755a95d1ef1fdf319e947f49708fd0dc2c4`.

Its single Build and test job succeeded through:

- JDK 17+ and Android SDK setup.
- Gradle 8.13 installation/configuration.
- `testQaDebugUnitTest` and `testLiveDebugUnitTest`.
- `assembleQaDebug` and `assembleLiveDebug`.
- QA and Live debug artifact upload/verification steps.

This is good compile/unit-test/build evidence. It is **not** evidence of physical-device operation, real API login, cross-role API behavior, production sign-in or full mobile E2E.

Release gaps:

- CI builds debug variants only; no signed Live release APK/AAB was verified.
- No signing configuration/Play distribution pipeline was found.
- No Android instrumentation/UI test sources, Maestro/Appium tests or emulator/device matrix.
- No Gradle wrapper; CI installs Gradle using custom Windows PowerShell scripts.
- Artifact retention is seven days.
- No load/performance test for the planned 5,000–9,000 registered and 1,000–2,000 active-user scale.

## 7. Saved APK artifact inspection

Three APK files in the ChatGPT Library were materialized and inspected as ZIP/Dex contents:

| Saved file | Size | SHA-256 prefix | API URL found in DEX |
|---|---:|---|---|
| `app-debug.apk` (2026-11-25) | 12.9 MB | `c5855c54444b` | QA API |
| `app-debug(1).apk` (2026-11-26) | 19.9 MB | `5ebbf923713a` | QA API |
| `app-debug(2).apk` (2026-11-26) | 19.9 MB | `5ebbf923713a` | QA API |

The two newest saved APKs are byte-identical (same SHA-256). All three inspected APKs contain `https://i-learn-qa-api.vercel.app/`; none of these saved copies is verified as a Live/production-targeted APK. The Android workflow reports separate QA and Live artifact upload/verification steps as successful, but the workflow-artifact listing returned no artifact entries during this audit, so the Live artifact could not be independently materialized and inspected.

**Do not distribute the saved QA APKs as the production Live build.** A Live-targeted APK must be retrieved from a verifiable artifact and its embedded API URL/package metadata checked before release.

## 8. Self-hosted Android runner reliability

The Android workflow targets a Windows self-hosted runner with labels `[self-hosted, Windows, X64, sfc-android]`. A user-supplied Windows diagnostic captured on 2026-11-30 shows the service `actions.runner.kenroot316-maker-sfc-connect-android.sfc-connect-laptop` as Running/Automatic, but no active `Runner.Worker` process at the time of capture.

The runner log contains:
- TLS certificate validation errors: `RemoteCertificateNameMismatch` and `RemoteCertificateChainErrors`.
- DNS `HostNotFound` failures to `tokenghub.actions.githubusercontent.com`.
- Expired broker token/session and a session-invalid response.
- Connection resets and a 100-second broker timeout.

A Running Windows service is therefore not sufficient evidence that the runner is online and able to accept jobs. Resolve DNS, proxy/HTTPS inspection, certificate-chain and clock issues without disabling TLS validation. Reconfirm the runner's online state and host integrity before relying on it for release builds. This SFC Connect runner registration is named `sfc-connect-laptop`; its exact physical-host relationship to the separate I-LEARN WSL runner has not been independently established.

## 9. Completion priorities

1. Build dedicated workspaces for all 11 roles, especially Super Admin, Campus Admin, Registrar, Principal, Dean, Accounting, FFC and HR Officer.
2. Add missing Finance, Faith Formation, HR, network/tenancy/user administration, audit and report API clients/screens.
3. Complete registrar mobile admissions decisions and academic/attendance/grading governance workflows.
4. Implement server-authorized messaging policies, real-time chat and FCM push, or explicitly revise the accepted product scope.
5. Add secure mobile E2E/API tests in isolated QA, including role/campus negative cases and lost-response/idempotency behavior.
6. Add instrumentation tests, emulator/device matrix, signed release builds, artifact provenance and controlled distribution.
7. Load-test the agreed scale assumptions and validate offline/security behavior on actual devices.
8. Reconcile stale mobile documentation with current `MainActivity` and repository wiring.

**Overall mobile assessment:** substantial native app foundation and successful debug build/unit-test evidence; incomplete role/domain parity, messaging/push, device E2E and release readiness. Do not describe SFC Connect as a complete companion app yet.
