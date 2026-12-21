# Sacramental data security and controlled migration

**Status:** implementation under isolated CI validation; not approved for production use.

## Scope

This change protects the contents of `SacramentRecord` while retaining campus-scoped access and the existing Faith Formation workflows.

The encrypted payload contains:

- student ID
- sacrament type
- church/parish name
- sacrament date
- officiant
- notes

The campus ID remains a plaintext tenant key so PostgreSQL row-level security can continue to scope records. A keyed HMAC blind index supports campus-scoped student lookups without storing the student ID in a searchable plaintext column. As with any blind index, equality of the same student’s records within a campus can be observed by someone who can inspect the index; the key is required to produce candidate lookup values.

The payload is encrypted with AES-256-GCM. Each record gets a fresh random IV and an authentication tag. Associated authenticated data binds the ciphertext to both the record ID and campus ID, so moving a ciphertext to another record or campus causes authentication to fail.

## Disclosure boundary

- Only the FFC role can list, create, update, or delete individual sacramental records.
- Campus administrators and super administrators retain access to the non-sacramental Faith Formation operations and overview, but their overview does not include sacrament totals or categories.
- The FFC overview decrypts records only to produce its own campus summary; the detailed register remains an FFC-only endpoint.
- Student self-service continues to omit sacramental details. Parent self-service does not receive them either.
- Read and mutation actions are audited without copying sacrament type, parish, date, officiant, notes, or student identity into audit metadata.

This is a conservative technical access boundary. It is **not** the school’s final approved disclosure policy. No student/guardian disclosure workflow or consent preference is introduced by this change.

## Key configuration

The API expects two server-only environment variables:

- `SACRAMENT_DATA_ENCRYPTION_KEYS`: JSON object mapping key IDs to canonical base64 values for exactly 32 random bytes.
- `SACRAMENT_DATA_ENCRYPTION_ACTIVE_KEY_ID`: the key ID used for new encryption and new blind-index hashes.

Example shape only; the literal below is a public synthetic test fixture and is rejected in production. GitHub Actions generates a new random key for each disposable run:

```text
SACRAMENT_DATA_ENCRYPTION_KEYS={"ci-test-v1":"YWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWE="}
SACRAMENT_DATA_ENCRYPTION_ACTIVE_KEY_ID=ci-test-v1
```

For any real environment, create a new cryptographically random 32-byte key (for example, from an approved secret-generation tool), store it in the hosting platform’s server-side Secret store, and never commit it to Git, expose it with a `NEXT_PUBLIC_*` variable, or reuse a test key. The active key ID is metadata; the key material is secret. Each GitHub Actions job creates its own random, run-scoped key in the runner environment and does not use the published sample value.

The current implementation reads key material from the application environment. It does not yet integrate an external KMS/HSM, envelope-key service, or managed key lifecycle service. Approval of the key custodian, access policy, backup/recovery process, and rotation cadence is required before production use.

The API also refuses the published disposable CI key ID (`ci-test-v1`) and its known synthetic key material whenever `NODE_ENV=production`, including when the same key material is presented under a different ID. This is a narrow fail-closed tripwire against accidental promotion of the test fixture; it does not replace production key custody, KMS/HSM integration, or independent configuration review.

### Key rotation

1. Add the new key to the keyring while retaining every key ID still used by stored ciphertext or blind indexes.
2. Change the active key ID so new writes use the new key.
3. Run the guarded backfill/rotation tool against the intended database using a direct, non-pooled connection.
4. Run its verification mode and confirm every record decrypts with the active key, its student resolves within the same campus, and no legacy plaintext columns remain.
5. Keep old keys until backups, restores, and every environment that may contain old ciphertext have been accounted for. Remove an old key only after an approved retention/restore window has expired.

Never remove an old key merely because the current live rows have been rotated. Historical backups may still require it.

## Schema and SQL safeguards

The Prisma model moves the old `studentId` column to a nullable legacy-only scalar while the migration is pending, adds `encryptedData` and `studentLookupHash`, and makes legacy sacrament detail columns nullable. New writes put the student identity inside the ciphertext and set the old student/detail columns to NULL.

`scripts/db/003-sacrament-security.sql`:

- adds encrypted payload and blind-index columns if absent;
- removes the old student foreign-key constraint and permits legacy columns to become NULL;
- creates the campus/blind-index lookup index; and
- adds row-level triggers that reject UPDATE/DELETE of audit rows whose action starts with `sacrament.`, plus a statement-level TRUNCATE guard so bulk deletion cannot bypass the row trigger.

This SQL is a separate schema/security operation, not part of routine tenant-policy maintenance. The default `npm run db:rls` applies only `001-rls.sql` and `002-indexes.sql`; it does **not** alter the sacramental table or install sacramental audit triggers. Apply this file only through the explicit `--include-sacrament-security` flag (or `npm run db:rls:sacramental`) after reviewing and approving the target database and migration plan.

For an isolated disposable database, the selected plan can be previewed and then applied with:

```bash
node scripts/db/apply-rls.mjs --dry-run --include-sacrament-security
node scripts/db/apply-rls.mjs --include-sacrament-security
```

The trigger functions explicitly permit a PostgreSQL superuser to bypass the guard for controlled maintenance. Non-superuser UPDATE/DELETE of sacramental audit rows and TRUNCATE of the audit table are rejected while the triggers remain enabled. The runtime application role must **not** own `AuditLog`, receive table DDL or `TRUNCATE` privileges in production, or inherit a role that can alter the table; PostgreSQL table ownership permits `ALTER TABLE ... DISABLE TRIGGER`. Keep table ownership with a separate migration/database-owner identity. CI grants `TRUNCATE` only in disposable fixtures to exercise the statement trigger; CI verifies that the runtime role's DML/TRUNCATE attempts are rejected and that it cannot disable the trigger. These triggers remain defense in depth, not an immutable or cryptographic tamper-evident log: a database owner or another sufficiently privileged principal may still disable or replace them. An independent, access-separated audit destination is required for production.

## Legacy-data backfill

`scripts/db/backfill-sacraments.mjs` is dry-run by default and prints counts only. It never prints record contents.

- Dry run: `node scripts/db/backfill-sacraments.mjs`
- Apply in an isolated database after schema application: `NODE_ENV=test node scripts/db/backfill-sacraments.mjs --apply --allow-disposable`
- Verify: `node scripts/db/backfill-sacraments.mjs --verify`

It requires `DATABASE_URL`, rejects pooled hostnames, validates that each student belongs to the record’s campus, uses a conditional update to avoid overwriting a concurrently changed row, and verifies authenticated decryption after an apply. Every apply needs explicit target authorization: local disposable runs require `--allow-disposable`, `NODE_ENV=test`, and a loopback database hostname; GitHub Actions test jobs are recognized only when `GITHUB_ACTIONS=true`, `NODE_ENV=test`, and the database hostname is loopback. Production apply requires `--allow-production`, `NODE_ENV=production`, and `SACRAMENT_BACKFILL_EXPECTED_HOST` to match the direct connection hostname. These checks are guardrails, not a substitute for change approval, backup, a maintenance window, and review of the exact target database.

**No production schema migration or backfill was run as part of this branch work.** The CI jobs use disposable PostgreSQL databases only.

## Production operator runbook

The operational go/no-go register, key custody and rotation procedure, recovery rehearsal, disclosure-policy decisions, retention template, restricted certificate-storage requirements, independent audit controls and required sign-offs are maintained in [Sacramental records — production release runbook](SACRAMENTAL-PRODUCTION-RELEASE-RUNBOOK.md). The runbook is a blocker checklist, not production authorization.

## Production rollout gates

Do not deploy this branch by itself to an environment that still has the old schema or lacks the encryption secrets. The updated API expects the new columns and fails closed when a production sacrament row is plaintext or the required key is missing.

Before any production rollout, the school’s authorized operators must approve all of the following:

1. A reviewed, reversible database migration plan and verified backup/restore point.
2. Provisioning and custody of production-only encryption key material using the approved secret-management service.
3. A dry-run of the backfill against a production-like isolated Neon branch with representative data.
4. A reviewed apply plan, maintenance window, and verification report for the real database.
5. A written disclosure policy defining who may access sacramental information, including student and guardian rules.
6. A retention/deletion schedule and access-review process.
7. Restricted certificate/document storage, which is not implemented by this change.
8. An approved KMS/HSM or equivalent key-management design, key recovery plan, and independent audit expectations.

Until these gates are complete, this work remains an implementation candidate, not production-release approval.
