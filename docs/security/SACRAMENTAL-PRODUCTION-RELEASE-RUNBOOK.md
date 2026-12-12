# Sacramental records — production release runbook

**Release status: BLOCKED — implementation is validated in isolated CI, but production security and governance approvals are not complete.**

This runbook is the operational companion to [Sacramental data security and controlled migration](SACRAMENTAL-DATA-SECURITY.md). It defines the evidence and decisions required before this feature may be enabled against real school records. It does not grant approval, select a legal retention period, or authorize a production change.

## 1. Current technical baseline

The current implementation and isolated validation establish the following:

- Sacramental payload fields (student link, sacrament type, parish/church, date, officiant and notes) are encrypted using AES-256-GCM with a fresh 12-byte IV and authenticated associated data containing the record ID and campus ID.
- The encrypted envelope carries a version, algorithm and key ID. Blind-index values are campus-bound HMAC values derived from configured key material.
- The API currently receives a keyring through server-side environment variables: `SACRAMENT_DATA_ENCRYPTION_KEYS` and `SACRAMENT_DATA_ENCRYPTION_ACTIVE_KEY_ID`. Each key is canonical base64 for exactly 32 random bytes; key IDs must match `[A-Za-z0-9._-]{1,64}`.
- The application does **not** currently call a KMS/HSM, unwrap keys from a managed key service, or manage key custody, escrow, recovery or rotation scheduling. Key material is available to the API process from its environment.
- One configured keyring and active key ID apply to an API environment. Campus ID is authenticated in the ciphertext and included in blind-index derivation, but the implementation does not currently provision a separate cryptographic keyring per campus. The school/network security owner must explicitly accept this environment-wide key scope or require a separately reviewed per-campus key design before production.
- The application role is restricted by tenant RLS and must not own `AuditLog`, hold table DDL or `TRUNCATE` privileges in production, or inherit a role able to alter that table. The separate migration/database-owner identity retains table ownership. CI grants `TRUNCATE` only in disposable fixtures to exercise the statement trigger; it checks that the runtime role cannot disable the sacramental trigger and that UPDATE/DELETE/TRUNCATE attempts are blocked. A sufficiently privileged database owner can still disable or replace those triggers. This is not a cryptographic tamper-evident audit service.
- Only FFC is currently authorized for individual sacramental-record endpoints and sacramental summary disclosure. Student and parent self-service do not return sacramental details. This is the implemented technical boundary, not an approved school disclosure policy.
- Certificate/document storage and a school-approved retention/deletion schedule are not delivered by this change.

Routine database maintenance and the sacramental schema change are deliberately separated: `npm run db:rls` applies only tenant RLS policies and indexes. The sacramental column changes and audit triggers in `003-sacrament-security.sql` require the explicit `--include-sacrament-security` option (or `npm run db:rls:sacramental`) after a separate migration review and target approval. Do not run that opt-in merely to refresh tenant policies.

Do not treat successful CI as evidence that production secrets, backups, policy, storage or database controls have been provisioned.

## 2. Go/no-go gate register

Every item below must have an accountable owner, evidence and explicit approval. A blank or verbal-only approval is a **NO-GO**.

| Gate | Required evidence | Status |
|---|---|---|
| Production key-management service and custodian | Approved KMS/HSM or equivalent secret-management design; named accountable custodian and access approvers | BLOCKED |
| Key scope and environment separation | Written decision on environment-wide versus per-campus keys; distinct non-test key material for every environment | BLOCKED |
| Key recovery and backup custody | Documented escrow/recovery procedure; successful restore/decryption rehearsal | BLOCKED |
| Rotation and compromise response | Completed rotation drill, old-key retirement criteria and incident procedure | BLOCKED |
| Student/guardian disclosure policy | Written, approved policy and role/purpose matrix | BLOCKED |
| Retention, correction and deletion | Approved schedule, legal-hold handling and backup-expiry rules | BLOCKED |
| Certificate/document storage | Approved restricted-storage design and access/deletion tests | BLOCKED |
| Runtime database role separation | API role is not owner of `AuditLog`, has no DDL or `TRUNCATE` privileges in production, and has no inherited role that can disable/replace audit triggers; separate migration/table-owner identity | BLOCKED |
| Independent audit protection | Independent, access-separated audit retention, alerting and review procedure | BLOCKED |
| Database rollout and rollback | Reviewed migration, backup/restore evidence, rehearsed backfill and rollback plan | BLOCKED |
| Production change authorization | Named approvers, maintenance window and signed go/no-go record | BLOCKED |

## 3. Key custody, provisioning and rotation

### 3.1 Decisions required before provisioning

The security owner and school/network authority must record:

1. Which managed service protects the production key material and which human/service identities may administer or use it.
2. Whether the current single keyring per API environment is acceptable for all campuses, or whether per-campus isolation is required.
3. Who can create, activate, disable, recover and retire a key. Separate routine application deployment access from key-administration access.
4. How key access is logged, reviewed and alerted on.
5. How keys are backed up or escrowed separately from database backups, and who can authorize recovery.
6. The routine rotation cadence, emergency rotation trigger and old-key retirement window.
7. What recovery-time and recovery-point objectives the school accepts.

The present code contract accepts raw 32-byte data keys in the process environment. A KMS/HSM design that wraps keys or performs cryptographic operations directly requires a separately reviewed integration; do not claim that this integration exists merely because an environment variable is populated.

### 3.2 Provisioning rules

- Generate production key material using the approved cryptographically secure key-generation process. Generate exactly 32 random bytes and encode them as canonical base64 for the current application contract.
- Never generate a production key in a CI job, paste it into chat, commit it, store it in a repository file, place it in a `NEXT_PUBLIC_*` variable, or print it in application logs.
- Use distinct key material for production, preview/staging and disposable CI. The CI key shown in workflow configuration is synthetic and must never be reused outside tests.
- Keep the key ID stable and non-secret. Keep every old key ID and key value required to decrypt retained ciphertext or calculate blind-index candidates.
- Record key ID, environment, custodian, creation/activation/retirement timestamps and approvals in the approved key inventory. The inventory must not contain key material.
- Validate configuration with synthetic records before authorizing real records. A missing active key, missing historical key or malformed keyring is a release blocker; production reads must fail closed.

### 3.3 Routine rotation sequence

1. Create a new key using the approved key-management service and add it to the keyring while retaining every key still referenced by ciphertext or blind indexes.
2. Change the active key ID only after deployment configuration is reviewed. New writes then use the new key.
3. Run a dry-run of the backfill tool against a disposable, production-like database using a direct, non-pooled connection. Review only its counts and sanitized output.
4. Apply the rotation to that disposable database and run verification. Confirm authenticated decryption, same-campus student resolution, no legacy plaintext columns and no records left on a retired key.
5. Rehearse restore from a backup containing old ciphertext using the retained old keyring. Verify that the restored dataset remains decryptable.
6. Only after the rehearsal passes may a separate production change request be prepared. It must specify the exact database host, database name and port, backup point, operator, approver, maintenance window, expected counts, stop conditions and rollback path. The backfill script requires `--allow-production`, `NODE_ENV=production`, and all three `SACRAMENT_BACKFILL_EXPECTED_HOST`, `SACRAMENT_BACKFILL_EXPECTED_DATABASE` and `SACRAMENT_BACKFILL_EXPECTED_PORT` values to match the direct non-pooled `DATABASE_URL` exactly.
7. Retire an old key only after every retained database, snapshot, backup and approved retention/restore window that may contain its ciphertext has expired or been re-encrypted and verified.

**Important:** changing the active key does not automatically make old backups decryptable with the new key. Removing an old key before backup expiry can permanently destroy access to otherwise intact records.

### 3.4 Disposable-only rehearsal commands

These commands are for an isolated loopback PostgreSQL database only, with the synthetic test keyring configured and the API package already built:

```bash
# Dry run — default behavior; no rows are changed.
NODE_ENV=test node scripts/db/backfill-sacraments.mjs

# Apply only to the disposable loopback test database.
NODE_ENV=test node scripts/db/backfill-sacraments.mjs --apply --allow-disposable

# Verify decryptability, active key usage, legacy-column cleanup and same-campus links.
NODE_ENV=test node scripts/db/backfill-sacraments.mjs --verify
```

The script rejects non-loopback disposable targets, pooled hostnames and production apply without its separate explicit guards. A production apply must match the expected hostname, database name and port; a matching hostname alone is not sufficient. These command examples do not authorize a production run. Do not adapt them to a production URL in this runbook.

## 4. Backup, recovery and restore rehearsal

The school must approve recovery objectives and a separate key-escrow process before launch. A database backup without the matching historical keyring is not a recoverable sacramental dataset.

The rehearsal must use a disposable restore target and synthetic or specifically approved masked data:

1. Restore a database backup into an isolated environment with outbound production integrations disabled.
2. Recover the keyring version(s) corresponding to the backup timestamp from the approved key-management/escrow process.
3. Confirm that the application can read the restored encrypted envelopes without exposing plaintext in logs or reports.
4. Run the backfill tool in `--verify` mode and confirm all decrypted student references resolve inside the same campus.
5. Verify tenant RLS and the FFC-only disclosure boundary using the role matrix.
6. Record elapsed recovery time, failures, missing keys, operator/approver identities and corrective actions. Do not attach decrypted sacramental values to the evidence report.
7. Destroy the disposable restore environment according to the approved test-data handling procedure.

A rehearsal is not complete if it only proves that PostgreSQL starts or that the API health endpoint returns HTTP 200.

## 5. Student and guardian disclosure policy

The current implementation is deliberately restrictive: FFC can access individual sacramental records and the FFC overview; campus/network administrators do not receive sacramental counts or categories; student and parent portals omit sacramental details.

The school must approve a policy before any further disclosure path is implemented. At minimum, the policy must decide:

- Which school office is the record owner and which staff role may create, correct, view, export or delete records.
- Whether a student may request a copy, what identity checks apply, who approves the request and how the disclosure is recorded.
- Whether and under what verified authority a parent/guardian may request information, including how conflicting custody/guardianship records are handled.
- Whether a parish or external religious office may receive information, the permitted purpose, minimum fields and approval/recording process.
- What happens when a student transfers, withdraws, reaches adulthood, requests correction, disputes a record or revokes a previously granted permission.
- How access is suspended when an FFC staff member changes role or leaves the school.
- Which exceptional disclosures require a written approval and how those approvals are retained.

Do not infer these decisions from the current FFC-only technical role restriction. Any policy change must be translated into explicit API authorization, UI disclosure, audit events and role-based tests before release.

## 6. Retention, correction and deletion

No retention duration is selected by this engineering change. The authorized school records owner and privacy/legal adviser must approve the schedule. Do not invent a duration or treat indefinite retention as the default.

Complete a schedule with these fields for each record class:

| Record class | Retention trigger | Approved period | Legal/administrative hold | Disposal method | Backup expiry |
|---|---|---|---|---|---|
| Sacramental register | To be approved | TBD | To be approved | To be approved | TBD |
| Correction/amendment history | To be approved | TBD | To be approved | To be approved | TBD |
| Access and mutation audit | To be approved | TBD | To be approved | To be approved | TBD |
| Issued certificates/documents | To be approved | TBD | To be approved | To be approved | TBD |

The current audit trigger is append-only for sacramental audit entries under the application role. A future retention/deletion process must reconcile that constraint with approved record lifecycle requirements; do not bypass triggers or delete audit data ad hoc. Any approved purge requires a documented, separately authorized procedure and matching backup-expiry handling.

## 7. Certificate and supporting-document storage

Restricted certificate/document storage is **not implemented by this change**. Until an independently reviewed storage feature exists, do not attach sacramental certificates, parish scans, or supporting evidence to a general-purpose media route or public bucket.

Before implementing it, require:

- Private storage with encryption at rest and an approved key boundary.
- Campus and record-level authorization on upload, preview, download and deletion.
- Short-lived, scoped download access; no public object URLs or permanent links.
- MIME/type and content validation, size limits, malware scanning where appropriate, and metadata minimization.
- Audit events for access and export that do not copy document contents or sensitive metadata.
- Approved retention, legal hold, deletion and backup-expiry behavior.
- Tests proving that another campus, another student, an unauthorized role and an expired link cannot retrieve the document.

## 8. Independent audit and privileged access

The current SQL triggers protect sacramental audit rows from ordinary application-role UPDATE/DELETE/TRUNCATE operations. They do not protect against a database owner or administrator with enough privileges to alter functions, triggers, permissions or backups.

Production approval therefore requires a separately controlled audit destination or equivalent tamper-evident design, with:

- Write credentials unavailable to the I-LEARN application and routine database operators.
- Restricted read/export privileges and documented reviewer access.
- Alerts for privileged database changes, trigger/function changes, unusual record access and bulk export.
- Retention and integrity verification independent of the primary database.
- A review process with recorded findings and escalation ownership.

Do not describe the current database trigger alone as immutable or tamper-proof.

## 9. Migration and production change control

The new schema and encryption behavior must not be deployed against a database with legacy sacramental rows until the exact migration/backfill sequence has been reviewed and rehearsed.

Before a production change request can be approved, attach:

- The reviewed schema diff and migration ordering.
- A verified backup/restore point and evidence that the matching old and new key versions are recoverable.
- A dry-run report from a disposable, production-like database with representative row counts.
- A successful apply/verify rehearsal and role/tenant regression report.
- A maintenance window, exact target hostname, named operator and independent approver.
- Stop conditions for count mismatch, cross-campus student resolution failure, decryption failure, missing key, nonzero plaintext rows or unexpected writes.
- A rollback/forward-recovery decision. Do not assume that reverting application code reverses encrypted data or schema changes.

This runbook does not authorize production Neon access, schema changes, backfills, deployments or account changes.

## 10. Required sign-off record

Complete this record outside source control using the school's approved change-management process. Do not commit names, signatures, secrets or private approval documents to this repository.

| Approval | Accountable role | Approver / reference | Date | Evidence reference |
|---|---|---|---|---|
| Data ownership and disclosure policy | School-authorized records owner | TBD | TBD | TBD |
| Privacy and retention review | Authorized privacy/legal adviser | TBD | TBD | TBD |
| Key custody and recovery | Security/key custodian | TBD | TBD | TBD |
| Infrastructure and database recovery | Infrastructure/DB owner | TBD | TBD | TBD |
| Independent audit controls | Independent security reviewer | TBD | TBD | TBD |
| Production migration and backfill | Authorized change approver | TBD | TBD | TBD |
| Final go/no-go | School/network production owner | TBD | TBD | TBD |

## 11. Validation evidence for this implementation

Latest isolated validation snapshot for draft PR #62, head commit `8f2ea5728bc2dc54ca8d906f412b8f23b0b38288` (10 December 2026):

- [I-LEARN CI run 48579268662](https://github.com/kenroot316-maker/i-learn/actions/runs/48579268662) completed both jobs successfully. The verification job passed typechecking across all workspaces, 35 API test suites / 521 tests, and shared, API and web production builds. The production dependency gate (`npm audit --omit=dev --audit-level=high`) reported zero vulnerabilities.
- The seeded integration/browser job used a disposable PostgreSQL 17 database. The admission/RLS probe reported 47 passed, 0 failed, 0 skipped. Its feature matrices passed with zero failures: Elections 57, Tasks 132, Attendance 111, Admissions 72, Finance 59, Academic/grading 101, Faith Formation 67, Family communications 63, Account/profile security 65, Network/tenancy 42, and the 11-role/tenant/academic-level matrix 182.
- Browser evidence: 57 static routes listed, 57 present on disk, 0 missing and 0 stale; the Chrome rendering pass reported 39/39 routes clean; 8/8 modal checks were usable; the phone-width sweep reported 73/73 route visits without horizontal overflow at 400px. Dynamic detail routes were included in the Chrome screenshot pass.
- [Isolated Role and Tenant QA run 48579268648](https://github.com/kenroot316-maker/i-learn/actions/runs/48579268648) completed successfully: 182 passed, 0 failed across all 11 roles, campus isolation and JHS/SHS/College.
- [Sacramental Data Privacy QA run 48579268834](https://github.com/kenroot316-maker/i-learn/actions/runs/48579268834) completed successfully: Faith Formation integration 67 passed, 0 failed. The assertions include omission of sacramental fields from student self-service and parent child-detail payloads, denial of unauthorized sacramental endpoints, and rejection of runtime-role attempts to mutate, truncate or disable the sacramental audit safeguards.
- The full dependency audit still reports 19 advisories in the complete dependency tree (1 low and 18 moderate, in development tooling); these are non-blocking for the production dependency gate but remain technical-debt items to review separately. The production-only audit reported zero vulnerabilities.
- The CI key is synthetic and all test databases are disposable. These successful runs do **not** validate production key custody, key recovery/rotation, approved disclosure or retention policies, restricted certificate/document storage, independent audit retention, production database privileges, or a production migration/backfill/rollback rehearsal.

Keep the pull request in draft until code review and non-production release gates are satisfied. Production remains blocked until every approval in Section 10 is recorded and the exact production change is separately authorized.
