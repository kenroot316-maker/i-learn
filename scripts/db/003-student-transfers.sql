-- Student transfer and multi-campus guardian access foundation.
-- Apply AFTER Prisma has created the CampusStatus / StudentTransfer tables.
-- Never run this file against production until isolated schema/API/forced-RLS
-- validation and a separate migration/release plan have been approved.

BEGIN;

CREATE SCHEMA IF NOT EXISTS app;

ALTER TABLE "GuardianCampusAccess" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GuardianCampusAccess" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS guardian_campus_access_tenant_isolation ON "GuardianCampusAccess";
CREATE POLICY guardian_campus_access_tenant_isolation ON "GuardianCampusAccess"
  USING ("campusId" = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK ("campusId" = NULLIF(current_setting('app.tenant_id', true), ''));

-- Guardian retains home-campus ownership. An active membership makes that
-- exact Guardian visible in a second campus. The membership policy above is
-- campus-only and does not query Guardian, so the policy does not recurse.
ALTER TABLE "Guardian" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Guardian" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Guardian_tenant_isolation" ON "Guardian";
DROP POLICY IF EXISTS guardian_tenant_isolation ON "Guardian";
CREATE POLICY guardian_tenant_isolation ON "Guardian"
  USING (
    "campusId" = NULLIF(current_setting('app.tenant_id', true), '')
    OR EXISTS (
      SELECT 1 FROM "GuardianCampusAccess" gca
      WHERE gca."guardianId" = "Guardian"."id"
        AND gca."campusId" = NULLIF(current_setting('app.tenant_id', true), '')
        AND gca."revokedAt" IS NULL
    )
  )
  WITH CHECK ("campusId" = NULLIF(current_setting('app.tenant_id', true), ''));

-- Only the workflow aggregate is visible to source and destination tenants.
-- Student/User and all academic/finance/attendance/task tables remain on their
-- original single-campus policies in this foundation.
ALTER TABLE "StudentTransfer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StudentTransfer" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS student_transfer_source_destination_access ON "StudentTransfer";
CREATE POLICY student_transfer_source_destination_access ON "StudentTransfer"
  USING (
    "sourceCampusId" = NULLIF(current_setting('app.tenant_id', true), '')
    OR "destinationCampusId" = NULLIF(current_setting('app.tenant_id', true), '')
  )
  WITH CHECK (
    "sourceCampusId" = NULLIF(current_setting('app.tenant_id', true), '')
    OR "destinationCampusId" = NULLIF(current_setting('app.tenant_id', true), '')
  );

ALTER TABLE "StudentTransferEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StudentTransferEvent" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS student_transfer_event_parent_access ON "StudentTransferEvent";
CREATE POLICY student_transfer_event_parent_access ON "StudentTransferEvent"
  USING (EXISTS (
    SELECT 1 FROM "StudentTransfer" st
    WHERE st."id" = "StudentTransferEvent"."transferId"
      AND (
        st."sourceCampusId" = NULLIF(current_setting('app.tenant_id', true), '')
        OR st."destinationCampusId" = NULLIF(current_setting('app.tenant_id', true), '')
      )
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "StudentTransfer" st
    WHERE st."id" = "StudentTransferEvent"."transferId"
      AND (
        st."sourceCampusId" = NULLIF(current_setting('app.tenant_id', true), '')
        OR st."destinationCampusId" = NULLIF(current_setting('app.tenant_id', true), '')
      )
  ));

ALTER TABLE "StudentTransferPacket" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StudentTransferPacket" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS student_transfer_packet_parent_access ON "StudentTransferPacket";
CREATE POLICY student_transfer_packet_parent_access ON "StudentTransferPacket"
  USING (EXISTS (
    SELECT 1 FROM "StudentTransfer" st
    WHERE st."id" = "StudentTransferPacket"."transferId"
      AND (
        st."sourceCampusId" = NULLIF(current_setting('app.tenant_id', true), '')
        OR st."destinationCampusId" = NULLIF(current_setting('app.tenant_id', true), '')
      )
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "StudentTransfer" st
    WHERE st."id" = "StudentTransferPacket"."transferId"
      AND (
        st."sourceCampusId" = NULLIF(current_setting('app.tenant_id', true), '')
        OR st."destinationCampusId" = NULLIF(current_setting('app.tenant_id', true), '')
      )
  ));

-- Database-enforced workflow invariants.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'StudentTransfer_distinct_campuses_check'
      AND conrelid = 'public."StudentTransfer"'::regclass
  ) THEN
    ALTER TABLE "StudentTransfer"
      ADD CONSTRAINT "StudentTransfer_distinct_campuses_check"
      CHECK ("sourceCampusId" <> "destinationCampusId");
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'StudentTransfer_target_section_year_pair_check'
      AND conrelid = 'public."StudentTransfer"'::regclass
  ) THEN
    ALTER TABLE "StudentTransfer"
      ADD CONSTRAINT "StudentTransfer_target_section_year_pair_check"
      CHECK (("targetSectionId" IS NULL) = ("targetAcademicYearId" IS NULL));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'StudentTransfer_idempotency_not_blank_check'
      AND conrelid = 'public."StudentTransfer"'::regclass
  ) THEN
    ALTER TABLE "StudentTransfer"
      ADD CONSTRAINT "StudentTransfer_idempotency_not_blank_check"
      CHECK (length(btrim("idempotencyKey")) > 0);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "StudentTransfer_one_open_per_student_key"
  ON "StudentTransfer" ("studentId")
  WHERE "status" IN ('REQUESTED', 'SOURCE_RELEASED', 'DESTINATION_ACCEPTED', 'READY_TO_FINALIZE');

CREATE OR REPLACE FUNCTION app.guard_student_transfer_state()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  source_org text;
  destination_org text;
  source_status text;
  destination_status text;
  source_student_campus text;
  source_enrollment_student text;
  source_enrollment_campus text;
  target_section_campus text;
  target_section_year text;
  target_year_campus text;
  transition_ok boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'StudentTransfer rows are retained as the transfer ledger';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
      OR NEW."studentId" IS DISTINCT FROM OLD."studentId"
      OR NEW."sourceCampusId" IS DISTINCT FROM OLD."sourceCampusId"
      OR NEW."destinationCampusId" IS DISTINCT FROM OLD."destinationCampusId"
      OR NEW."sourceEnrollmentId" IS DISTINCT FROM OLD."sourceEnrollmentId"
      OR NEW."requestedById" IS DISTINCT FROM OLD."requestedById"
      OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
    THEN
      RAISE EXCEPTION 'StudentTransfer identity and provenance fields are immutable';
    END IF;

    IF NEW."status" IS DISTINCT FROM OLD."status" THEN
      transition_ok := CASE OLD."status"::text
        WHEN 'REQUESTED' THEN NEW."status"::text IN ('SOURCE_RELEASED', 'REJECTED', 'CANCELLED', 'EXPIRED')
        WHEN 'SOURCE_RELEASED' THEN NEW."status"::text IN ('DESTINATION_ACCEPTED', 'REJECTED', 'CANCELLED', 'EXPIRED')
        WHEN 'DESTINATION_ACCEPTED' THEN NEW."status"::text IN ('READY_TO_FINALIZE', 'CANCELLED', 'EXPIRED')
        WHEN 'READY_TO_FINALIZE' THEN NEW."status"::text IN ('COMPLETED', 'CANCELLED', 'EXPIRED')
        ELSE false
      END;
      IF NOT transition_ok THEN
        RAISE EXCEPTION 'Invalid StudentTransfer state transition: % -> %', OLD."status", NEW."status";
      END IF;
    END IF;
  END IF;

  IF NEW."sourceCampusId" = NEW."destinationCampusId" THEN
    RAISE EXCEPTION 'Source and destination campuses must differ';
  END IF;

  SELECT "organizationId", "status"::text INTO source_org, source_status
    FROM public."Campus" WHERE "id" = NEW."sourceCampusId";
  SELECT "organizationId", "status"::text INTO destination_org, destination_status
    FROM public."Campus" WHERE "id" = NEW."destinationCampusId";

  IF source_org IS NULL OR destination_org IS NULL
    OR source_org <> destination_org
    OR source_org <> NEW."organizationId"
  THEN
    RAISE EXCEPTION 'Student transfers are limited to campuses in the same organization';
  END IF;

  IF NEW."status"::text IN ('REQUESTED', 'SOURCE_RELEASED', 'DESTINATION_ACCEPTED', 'READY_TO_FINALIZE', 'COMPLETED')
    AND (source_status <> 'ACTIVE' OR destination_status <> 'ACTIVE')
  THEN
    RAISE EXCEPTION 'Both campuses must be ACTIVE for this transfer transition';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT "campusId" INTO source_student_campus
      FROM public."Student" WHERE "id" = NEW."studentId";
    IF source_student_campus IS DISTINCT FROM NEW."sourceCampusId" THEN
      RAISE EXCEPTION 'Student must belong to the declared source campus at request time';
    END IF;

    SELECT "studentId", "campusId" INTO source_enrollment_student, source_enrollment_campus
      FROM public."Enrollment" WHERE "id" = NEW."sourceEnrollmentId";
    IF source_enrollment_student IS DISTINCT FROM NEW."studentId"
      OR source_enrollment_campus IS DISTINCT FROM NEW."sourceCampusId"
    THEN
      RAISE EXCEPTION 'Source enrollment must belong to this student and source campus';
    END IF;
  END IF;

  IF NEW."targetSectionId" IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      -- Request creation may pre-fill a target only when the source transaction
      -- can also see the destination rows; the service normally leaves it empty.
      RAISE EXCEPTION 'Target section/year is selected during destination acceptance';
    ELSIF NEW."targetSectionId" IS DISTINCT FROM OLD."targetSectionId"
      OR NEW."targetAcademicYearId" IS DISTINCT FROM OLD."targetAcademicYearId"
    THEN
      SELECT "campusId", "academicYearId" INTO target_section_campus, target_section_year
        FROM public."Section" WHERE "id" = NEW."targetSectionId";
      SELECT "campusId" INTO target_year_campus
        FROM public."AcademicYear" WHERE "id" = NEW."targetAcademicYearId";

      IF target_section_campus IS DISTINCT FROM NEW."destinationCampusId"
        OR target_year_campus IS DISTINCT FROM NEW."destinationCampusId"
        OR target_section_year IS DISTINCT FROM NEW."targetAcademicYearId"
      THEN
        RAISE EXCEPTION 'Target section and academic year must belong to the destination campus';
      END IF;
    END IF;
  END IF;

  IF NEW."status"::text IN ('READY_TO_FINALIZE', 'COMPLETED') THEN
    IF NEW."sourceReleasedAt" IS NULL OR NEW."destinationAcceptedAt" IS NULL
      OR NEW."targetSectionId" IS NULL OR NEW."targetAcademicYearId" IS NULL
    THEN
      RAISE EXCEPTION 'Source release, destination acceptance, target section, and target academic year are required';
    END IF;
    IF NEW."guardianConsentRequired" AND NEW."guardianAcknowledgedAt" IS NULL THEN
      RAISE EXCEPTION 'Required guardian acknowledgement is missing';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS student_transfer_state_guard ON "StudentTransfer";
CREATE TRIGGER student_transfer_state_guard
  BEFORE INSERT OR UPDATE OR DELETE ON "StudentTransfer"
  FOR EACH ROW EXECUTE FUNCTION app.guard_student_transfer_state();

CREATE OR REPLACE FUNCTION app.reject_immutable_transfer_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; UPDATE and DELETE are forbidden', TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS student_transfer_event_immutable ON "StudentTransferEvent";
CREATE TRIGGER student_transfer_event_immutable
  BEFORE UPDATE OR DELETE ON "StudentTransferEvent"
  FOR EACH ROW EXECUTE FUNCTION app.reject_immutable_transfer_mutation();

DROP TRIGGER IF EXISTS student_transfer_packet_immutable ON "StudentTransferPacket";
CREATE TRIGGER student_transfer_packet_immutable
  BEFORE UPDATE OR DELETE ON "StudentTransferPacket"
  FOR EACH ROW EXECUTE FUNCTION app.reject_immutable_transfer_mutation();

COMMIT;
