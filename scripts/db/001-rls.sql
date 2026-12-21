-- Tenant isolation via PostgreSQL Row-Level Security.
-- Applied as the aass_owner superuser after `prisma db push`:
--   C:/pgsql/pgsql/bin/psql.exe -U aass_owner -d aass -h localhost -v ON_ERROR_STOP=1 -f scripts/db/001-rls.sql
-- (root package.json `db:rls` runs exactly this on the verified local-Postgres path)
--
-- The runtime connection (aass_app) owns the tables but is not a superuser, so
-- FORCE ROW LEVEL SECURITY makes these policies binding for the application.
-- Every tenant-owned table gets the same pattern: a "campusId" column compared
-- against the `app.tenant_id` session setting, which the API sets per
-- transaction (see apps/api/src/common/with-tenant.ts).
-- See docs/04 §2 (multi-tenancy) and docs/05 §3 (data protection).

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'Student',
    'Guardian',
    'Section',
    'Subject',
    'SectionSubject',
    'Enrollment',
    -- Enrollment seasons (Wave 6 parity). Both carry campusId and take the
    -- standard pattern. EnrollmentPeriod is unique per [campusId, academicYearId]
    -- (no nullable columns in the unique), EnrollmentEvent has no unique at all
    -- (append-only ledger), so the nullable-unique trap has nothing to bite on.
    'EnrollmentPeriod',
    'EnrollmentEvent',
    'AttendanceRecord',
    'Grade',
    'FeeItem',
    'Assessment',
    'Payment',
    'SacramentRecord',
    'FormationEvent',
    'RetreatAttendance',
    'ServiceHourLog',
    'MediaAsset',
    -- Elections (M16). All seven carry campusId and take the standard pattern.
    -- Note ElectionBallot is scoped by campusId ONLY: it deliberately has no
    -- voter column, so RLS is its sole link back to a tenant. Do not add one.
    'Election',
    'ElectionPosition',
    'ElectionCandidate',
    'ElectionOfficer',
    'ElectionVoter',
    'ElectionBallot',
    'ElectionReaction',
    -- Academic tasks (M17). All six carry campusId and take the standard pattern.
    -- The nullable-unique trap does NOT recur here: every unique in these tables
    -- (TaskQuestion[taskId,order], TaskOption[questionId,order],
    -- TaskSubmission[taskId,studentId,attempt], TaskAnswer[submissionId,questionId],
    -- TaskStudentOverride[taskId,studentId]) is on non-nullable columns, so each
    -- one constrains exactly as written and needs no partial index.
    'Task',
    -- Course-page materials (S22). One table, standard pattern — it carries
    -- campusId and every read/write flows through withTenant like the rest of
    -- the tasks family. No unique constraints, so the nullable-unique trap
    -- has nothing to bite on.
    'LearningMaterial',
    -- College structure (P39). All three carry campusId and take the standard
    -- pattern. Department.code / Course.code are unique per campus (nullable
    -- columns are absent from both uniques), ClassOfficer has no unique at all
    -- (a slate is replaced wholesale, delete-then-create inside one tx), so
    -- the nullable-unique trap has nothing to bite on here either.
    'Department',
    'Course',
    'ClassOfficer',
    -- Outbound outreach (Track A, item #11 H2): the campus template store and
    -- the authored-batch delivery log. All three carry campusId and take the
    -- standard pattern. OutboundMessage's batchId is a PLAIN string (no FK) —
    -- RLS is the only tenant boundary the delivery ledger has, by the same
    -- convention as the plain-string governance tables above. OutboundBatch
    -- keeps the last QUEUED depth of the whole tenant honest per campus.
    'NotificationTemplate',
    'OutboundBatch',
    'OutboundMessage',
    -- Item #14 (C14/C12): the NFC card registry behind gate scanning (C14)
    -- and the registrar's transferee credit evaluation (C12). All three carry
    -- campusId and take the standard pattern; RLS is the only tenant boundary
    -- they need — the service-level facts (oversight-ring writes on cards,
    -- one sheet per learner on evaluations) sit behind it, never instead of it.
    'IdCard',
    'TransfereeEvaluation',
    'TransfereeCredit',
    -- Finance plans + discounts (Track B §3, G2/G3). All four carry campusId
    -- and take the standard pattern. PaymentPlan unique is [campusId, code]
    -- and Discount unique is [campusId, name] (no nullable columns in either);
    -- AssessmentInstallment unique is [assessmentId, seq] (assessmentId is
    -- non-nullable) and AssessmentDiscount has no unique at all — the
    -- nullable-unique trap has nothing to bite on in any of the four.
    'PaymentPlan',
    'AssessmentInstallment',
    'Discount',
    'AssessmentDiscount',
    'TaskQuestion',
    'TaskOption',
    'TaskSubmission',
    'TaskAnswer',
    'TaskStudentOverride',
    -- Attendance 2.0 (Phase 2). All three carry campusId and take the standard
    -- pattern. AttendanceScan is an append-only ledger but is scoped like
    -- everything else — the operator of one campus must not read another's scans.
    'AttendanceSession',
    'AttendanceScan',
    'StaffAttendance',
    -- Admissions (M4). All five carry campusId and take the standard pattern.
    --
    -- The ORDER of resolution is the whole security design here: the campus code
    -- lives on `Campus`, which deliberately has NO RLS (it is already read
    -- outside any tenant by tenancy.controller.ts), so a code resolves to a
    -- campusId with no tenant set — and every read or write of these five tables
    -- afterwards runs inside withTenant(thatCampusId). That is why the code sits
    -- on Campus and not on AdmissionWindow: a code on an RLS-scoped table could
    -- not be looked up before a tenant was known, and a non-RLS lookup table
    -- would have been a second thing to keep secure. There is no new hole.
    --
    -- The standard pattern is also what makes the applicant side safe: an
    -- applicant's tracking code only ever selects ONE row, and it is resolved
    -- inside withTenant, so a wrong code returns the same 404 as a code for a
    -- campus the caller has no business in.
    'AdmissionWindow',
    'AdmissionRequirement',
    'Application',
    'ApplicationDocument',
    'AdmissionEvent',
    -- Governance 2.0 (Rebuild v2). All three carry campusId and take the
    -- standard pattern. They are deliberately plain-string tables (no FK
    -- relations), so RLS is the only tenant boundary they have — do not rely
    -- on a join path to scope them.
    'ClassRecordReview',
    'GradeUnlockRequest',
    'ExcuseLetter',
    -- PO backlog (Rebuild v2.1). PaymentAllocation carries a denormalized
    -- campusId (AssessmentItem has none) so it takes the standard pattern;
    -- Notification is campus-scoped and per-user.
    'PaymentAllocation',
    'Notification'
  ]LOOP
    EXECUTE format('ALTER TABLE "%s" ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE "%s" FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON "%s"', t || '_tenant_isolation', t);
    EXECUTE format(
      'CREATE POLICY %I ON "%s"
         USING ("campusId" = NULLIF(current_setting(''app.tenant_id'', true), ''''))
         WITH CHECK ("campusId" = NULLIF(current_setting(''app.tenant_id'', true), ''''))',
      t || '_tenant_isolation', t
    );
  END LOOP;
END $$;

-- Term/AcademicYear carry campusId too (denormalized on Term) — same pattern.
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['Term', 'AcademicYear']
  LOOP
    EXECUTE format('ALTER TABLE "%s" ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE "%s" FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON "%s"', t || '_tenant_isolation', t);
    EXECUTE format(
      'CREATE POLICY %I ON "%s"
         USING ("campusId" = NULLIF(current_setting(''app.tenant_id'', true), ''''))
         WITH CHECK ("campusId" = NULLIF(current_setting(''app.tenant_id'', true), ''''))',
      t || '_tenant_isolation', t
    );
  END LOOP;
END $$;

-- Announcements: campus-scoped rows follow the tenant; NULL campusId means
-- network-wide (readable by every tenant, writable only outside tenant scope).
ALTER TABLE "Announcement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Announcement" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS announcement_tenant_isolation ON "Announcement";
CREATE POLICY announcement_tenant_isolation ON "Announcement"
  USING ("campusId" IS NULL OR "campusId" = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK ("campusId" IS NULL OR "campusId" = NULLIF(current_setting('app.tenant_id', true), ''));

-- Audit log: same visibility rule as announcements (network rows have NULL campus).
ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS auditlog_tenant_isolation ON "AuditLog";
CREATE POLICY auditlog_tenant_isolation ON "AuditLog"
  USING ("campusId" IS NULL OR "campusId" = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK ("campusId" IS NULL OR "campusId" = NULLIF(current_setting('app.tenant_id', true), ''));

-- User: deliberately NOT the standard pattern above. Two differences, both forced
-- by how accounts are actually read:
--
--   1. An unset app.tenant_id is admitted. Login (auth.controller.ts) resolves an
--      account by email *before* any campus is known, and the users directory
--      queries outside withTenant. A fail-closed policy would return zero rows
--      there and authentication would stop working entirely. Consequence to be
--      honest about: a future endpoint that skips withTenant still sees every
--      campus's users, so this is a second layer over the conventional path, not
--      a replacement for the scoping in UsersController.scopeWhere.
--   2. NULL campusId is readable, because network-scoped accounts (SUPER_ADMIN,
--      HR_OFFICER) legitimately have none, and four relations resolve to User
--      from inside a tenant transaction (adviser, faculty, Payment.receivedBy,
--      Grade.lockedBy, ServiceHourLog.reviewedBy) — excluding NULL rows would
--      silently render those names blank.
--
-- WITH CHECK is stricter than USING on purpose: a tenant-pinned session may only
-- write rows belonging to its own campus, so it cannot mint a network-wide
-- account. No code path creates users inside withTenant, so this costs nothing.
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "User" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_tenant_isolation ON "User";
CREATE POLICY user_tenant_isolation ON "User"
  USING (
    NULLIF(current_setting('app.tenant_id', true), '') IS NULL
    OR "campusId" IS NULL
    OR "campusId" = NULLIF(current_setting('app.tenant_id', true), '')
  )
  WITH CHECK (
    NULLIF(current_setting('app.tenant_id', true), '') IS NULL
    OR "campusId" = NULLIF(current_setting('app.tenant_id', true), '')
  );

-- AssessmentItem is reached via its Assessment parent (no campusId column of its
-- own): scope it through the parent row instead.
ALTER TABLE "AssessmentItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AssessmentItem" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS assessmentitem_tenant_isolation ON "AssessmentItem";
CREATE POLICY assessmentitem_tenant_isolation ON "AssessmentItem"
  USING ("assessmentId" IN (SELECT "id" FROM "Assessment" WHERE "campusId" = NULLIF(current_setting('app.tenant_id', true), '')))
  WITH CHECK ("assessmentId" IN (SELECT "id" FROM "Assessment" WHERE "campusId" = NULLIF(current_setting('app.tenant_id', true), '')));
