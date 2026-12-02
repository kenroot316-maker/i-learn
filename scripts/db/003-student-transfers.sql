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
  source_student_status text;
  source_enrollment_student text;
  source_enrollment_campus text;
  source_enrollment_status text;
  target_section_campus text;
  target_section_year text;
  target_year_campus text;
  target_section_name text;
  target_year_code text;
  transition_ok boolean;
  tenant_id text;
BEGIN
  tenant_id := NULLIF(current_setting('app.tenant_id', true), '');
  IF tenant_id IS NULL THEN
    RAISE EXCEPTION 'StudentTransfer mutations require an active campus tenant';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'StudentTransfer rows are retained as the transfer ledger';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF tenant_id IS DISTINCT FROM NEW."sourceCampusId" THEN
      RAISE EXCEPTION 'A transfer request must be created in its source-campus context';
    END IF;
    IF NEW."status"::text <> 'REQUESTED' THEN
      RAISE EXCEPTION 'A new StudentTransfer must start in REQUESTED';
    END IF;

    IF length(btrim(coalesce(NEW."reason", ''))) = 0
      OR length(btrim(coalesce(NEW."requestedById", ''))) = 0
      OR length(btrim(coalesce(NEW."requestedByName", ''))) = 0
      OR length(btrim(coalesce(NEW."idempotencyKey", ''))) = 0
      OR length(btrim(coalesce(NEW."studentNameSnapshot", ''))) = 0
      OR length(btrim(coalesce(NEW."sourceCampusNameSnapshot", ''))) = 0
      OR length(btrim(coalesce(NEW."destinationCampusNameSnapshot", ''))) = 0
      OR length(btrim(coalesce(NEW."sourceSectionNameSnapshot", ''))) = 0
      OR length(btrim(coalesce(NEW."sourceAcademicYearCodeSnapshot", ''))) = 0
      OR length(btrim(coalesce(NEW."sourceLevelSnapshot", ''))) = 0
    THEN
      RAISE EXCEPTION 'StudentTransfer request details, campus and source-placement snapshots are required';
    END IF;

    IF NEW."sourceReleasedAt" IS NOT NULL
      OR NEW."sourceReleasedById" IS NOT NULL
      OR NEW."sourceReleasedByName" IS NOT NULL
      OR NEW."sourceReleasedByRole" IS NOT NULL
      OR NEW."sourceDecisionNote" IS NOT NULL
      OR NEW."destinationAcceptedAt" IS NOT NULL
      OR NEW."destinationAcceptedById" IS NOT NULL
      OR NEW."destinationAcceptedByName" IS NOT NULL
      OR NEW."destinationAcceptedByRole" IS NOT NULL
      OR NEW."destinationDecisionNote" IS NOT NULL
      OR NEW."targetSectionId" IS NOT NULL
      OR NEW."targetAcademicYearId" IS NOT NULL
      OR NEW."targetSectionNameSnapshot" IS NOT NULL
      OR NEW."targetAcademicYearCodeSnapshot" IS NOT NULL
      OR NEW."guardianAcknowledgedAt" IS NOT NULL
      OR NEW."guardianAcknowledgedById" IS NOT NULL
      OR NEW."guardianAcknowledgedByName" IS NOT NULL
      OR NEW."guardianAcknowledgementNote" IS NOT NULL
      OR NEW."destinationEnrollmentId" IS NOT NULL
      OR NEW."finalizedAt" IS NOT NULL
      OR NEW."finalizedById" IS NOT NULL
      OR NEW."finalizedByName" IS NOT NULL
      OR NEW."finalizedByRole" IS NOT NULL
    THEN
      RAISE EXCEPTION 'A new StudentTransfer cannot contain decisions, destination placement, or finalization data';
    END IF;
  ELSE
    IF NEW."id" IS DISTINCT FROM OLD."id"
      OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
      OR NEW."studentId" IS DISTINCT FROM OLD."studentId"
      OR NEW."sourceCampusId" IS DISTINCT FROM OLD."sourceCampusId"
      OR NEW."destinationCampusId" IS DISTINCT FROM OLD."destinationCampusId"
      OR NEW."sourceEnrollmentId" IS DISTINCT FROM OLD."sourceEnrollmentId"
      OR NEW."requestedById" IS DISTINCT FROM OLD."requestedById"
      OR NEW."requestedByName" IS DISTINCT FROM OLD."requestedByName"
      OR NEW."requestedByRole" IS DISTINCT FROM OLD."requestedByRole"
      OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
      OR NEW."reason" IS DISTINCT FROM OLD."reason"
      OR NEW."effectiveDate" IS DISTINCT FROM OLD."effectiveDate"
      OR NEW."requestNote" IS DISTINCT FROM OLD."requestNote"
      OR NEW."studentNameSnapshot" IS DISTINCT FROM OLD."studentNameSnapshot"
      OR NEW."studentLrnSnapshot" IS DISTINCT FROM OLD."studentLrnSnapshot"
      OR NEW."sourceCampusNameSnapshot" IS DISTINCT FROM OLD."sourceCampusNameSnapshot"
      OR NEW."destinationCampusNameSnapshot" IS DISTINCT FROM OLD."destinationCampusNameSnapshot"
      OR NEW."sourceSectionNameSnapshot" IS DISTINCT FROM OLD."sourceSectionNameSnapshot"
      OR NEW."sourceAcademicYearCodeSnapshot" IS DISTINCT FROM OLD."sourceAcademicYearCodeSnapshot"
      OR NEW."sourceLevelSnapshot" IS DISTINCT FROM OLD."sourceLevelSnapshot"
      OR NEW."guardianConsentRequired" IS DISTINCT FROM OLD."guardianConsentRequired"
      OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    THEN
      RAISE EXCEPTION 'StudentTransfer request identity, consent basis, and provenance fields are immutable';
    END IF;

    IF NEW."status" IS DISTINCT FROM OLD."status" THEN
      transition_ok := CASE OLD."status"::text
        WHEN 'REQUESTED' THEN NEW."status"::text IN ('SOURCE_RELEASED', 'REJECTED', 'CANCELLED', 'EXPIRED')
        WHEN 'SOURCE_RELEASED' THEN NEW."status"::text IN ('DESTINATION_ACCEPTED', 'REJECTED', 'CANCELLED', 'EXPIRED')
        WHEN 'DESTINATION_ACCEPTED' THEN NEW."status"::text IN ('READY_TO_FINALIZE', 'CANCELLED', 'EXPIRED')
        WHEN 'READY_TO_FINALIZE' THEN NEW."status"::text IN ('CANCELLED', 'EXPIRED')
        ELSE false
      END;
      IF NOT transition_ok THEN
        RAISE EXCEPTION 'Invalid StudentTransfer state transition: % -> %', OLD."status", NEW."status";
      END IF;
    END IF;

    -- Completion is deliberately unavailable in this review-stage release.
    -- It needs its own atomic finalization procedure and a separate review.
    IF NEW."status"::text = 'COMPLETED' THEN
      RAISE EXCEPTION 'StudentTransfer completion requires a separately reviewed finalization procedure';
    END IF;

    IF NEW."destinationEnrollmentId" IS DISTINCT FROM OLD."destinationEnrollmentId"
      OR NEW."finalizedAt" IS DISTINCT FROM OLD."finalizedAt"
      OR NEW."finalizedById" IS DISTINCT FROM OLD."finalizedById"
      OR NEW."finalizedByName" IS DISTINCT FROM OLD."finalizedByName"
      OR NEW."finalizedByRole" IS DISTINCT FROM OLD."finalizedByRole"
    THEN
      RAISE EXCEPTION 'Destination enrollment and finalization fields are reserved for the separately reviewed finalization procedure';
    END IF;

    IF (
      NEW."sourceReleasedAt" IS DISTINCT FROM OLD."sourceReleasedAt"
      OR NEW."sourceReleasedById" IS DISTINCT FROM OLD."sourceReleasedById"
      OR NEW."sourceReleasedByName" IS DISTINCT FROM OLD."sourceReleasedByName"
      OR NEW."sourceReleasedByRole" IS DISTINCT FROM OLD."sourceReleasedByRole"
    ) AND NOT (OLD."status"::text = 'REQUESTED' AND NEW."status"::text = 'SOURCE_RELEASED') THEN
      RAISE EXCEPTION 'Source release stamps may only be written during source release';
    END IF;

    IF (
      NEW."destinationAcceptedAt" IS DISTINCT FROM OLD."destinationAcceptedAt"
      OR NEW."destinationAcceptedById" IS DISTINCT FROM OLD."destinationAcceptedById"
      OR NEW."destinationAcceptedByName" IS DISTINCT FROM OLD."destinationAcceptedByName"
      OR NEW."destinationAcceptedByRole" IS DISTINCT FROM OLD."destinationAcceptedByRole"
    ) AND NOT (OLD."status"::text = 'SOURCE_RELEASED' AND NEW."status"::text = 'DESTINATION_ACCEPTED') THEN
      RAISE EXCEPTION 'Destination acceptance stamps may only be written during destination acceptance';
    END IF;

    IF (
      NEW."targetSectionId" IS DISTINCT FROM OLD."targetSectionId"
      OR NEW."targetAcademicYearId" IS DISTINCT FROM OLD."targetAcademicYearId"
    ) AND NOT (OLD."status"::text = 'SOURCE_RELEASED' AND NEW."status"::text = 'DESTINATION_ACCEPTED') THEN
      RAISE EXCEPTION 'Destination placement may only be selected during destination acceptance';
    END IF;

    IF (
      NEW."guardianAcknowledgedAt" IS DISTINCT FROM OLD."guardianAcknowledgedAt"
      OR NEW."guardianAcknowledgedById" IS DISTINCT FROM OLD."guardianAcknowledgedById"
      OR NEW."guardianAcknowledgedByName" IS DISTINCT FROM OLD."guardianAcknowledgedByName"
      OR NEW."guardianAcknowledgementNote" IS DISTINCT FROM OLD."guardianAcknowledgementNote"
    ) AND NOT (OLD."status"::text = 'DESTINATION_ACCEPTED' AND NEW."status"::text = 'READY_TO_FINALIZE') THEN
      RAISE EXCEPTION 'Guardian acknowledgement may only be recorded while moving to READY_TO_FINALIZE';
    END IF;

    IF NEW."sourceDecisionNote" IS DISTINCT FROM OLD."sourceDecisionNote"
      AND NOT (
        (OLD."status"::text = 'REQUESTED' AND NEW."status"::text = 'SOURCE_RELEASED')
        OR (NEW."status"::text = 'CANCELLED' AND OLD."status"::text IN ('REQUESTED', 'SOURCE_RELEASED', 'DESTINATION_ACCEPTED', 'READY_TO_FINALIZE'))
      )
    THEN
      RAISE EXCEPTION 'Source decision note can only be set at release or updated for cancellation';
    END IF;

    IF NEW."destinationDecisionNote" IS DISTINCT FROM OLD."destinationDecisionNote"
      AND NOT (
        (OLD."status"::text = 'SOURCE_RELEASED' AND NEW."status"::text = 'DESTINATION_ACCEPTED')
        OR (NEW."status"::text = 'REJECTED' AND OLD."status"::text IN ('REQUESTED', 'SOURCE_RELEASED'))
        OR (NEW."status"::text = 'CANCELLED' AND OLD."status"::text IN ('REQUESTED', 'SOURCE_RELEASED', 'DESTINATION_ACCEPTED', 'READY_TO_FINALIZE'))
      )
    THEN
      RAISE EXCEPTION 'Destination decision note can only be set at acceptance, rejection, or cancellation';
    END IF;
    IF NEW."sourceDecisionNote" IS DISTINCT FROM OLD."sourceDecisionNote"
      AND tenant_id IS DISTINCT FROM OLD."sourceCampusId" THEN
      RAISE EXCEPTION 'Source decision notes must be written in the source-campus context';
    END IF;
    IF NEW."destinationDecisionNote" IS DISTINCT FROM OLD."destinationDecisionNote"
      AND tenant_id IS DISTINCT FROM OLD."destinationCampusId" THEN
      RAISE EXCEPTION 'Destination decision notes must be written in the destination-campus context';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    CASE
      WHEN OLD."status"::text = 'REQUESTED' AND NEW."status"::text = 'SOURCE_RELEASED' THEN
        IF tenant_id IS DISTINCT FROM OLD."sourceCampusId" THEN
          RAISE EXCEPTION 'Source release must be performed in the source-campus context';
        END IF;
      WHEN OLD."status"::text = 'SOURCE_RELEASED' AND NEW."status"::text = 'DESTINATION_ACCEPTED' THEN
        IF tenant_id IS DISTINCT FROM OLD."destinationCampusId" THEN
          RAISE EXCEPTION 'Destination acceptance must be performed in the destination-campus context';
        END IF;
      WHEN OLD."status"::text IN ('REQUESTED', 'SOURCE_RELEASED') AND NEW."status"::text = 'REJECTED' THEN
        IF tenant_id IS DISTINCT FROM OLD."destinationCampusId" THEN
          RAISE EXCEPTION 'Transfer rejection must be performed in the destination-campus context';
        END IF;
      WHEN OLD."status"::text = 'DESTINATION_ACCEPTED' AND NEW."status"::text = 'READY_TO_FINALIZE' THEN
        IF OLD."guardianConsentRequired" THEN
          IF tenant_id IS DISTINCT FROM OLD."sourceCampusId" THEN
            RAISE EXCEPTION 'Guardian acknowledgement must be recorded in the source-campus context';
          END IF;
        ELSIF tenant_id IS DISTINCT FROM OLD."destinationCampusId" THEN
          RAISE EXCEPTION 'Approval without guardian consent must be completed in the destination-campus context';
        END IF;
      WHEN NEW."status"::text IN ('CANCELLED', 'EXPIRED') THEN
        IF tenant_id NOT IN (OLD."sourceCampusId", OLD."destinationCampusId") THEN
          RAISE EXCEPTION 'Transfer cancellation or expiry requires a participating-campus context';
        END IF;
      ELSE
        RAISE EXCEPTION 'Unsupported student-transfer lifecycle transition';
    END CASE;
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

  IF NEW."status"::text IN ('REQUESTED', 'SOURCE_RELEASED', 'DESTINATION_ACCEPTED', 'READY_TO_FINALIZE')
    AND (source_status <> 'ACTIVE' OR destination_status <> 'ACTIVE')
  THEN
    RAISE EXCEPTION 'Both campuses must be ACTIVE for this transfer transition';
  END IF;

  IF TG_OP = 'INSERT'
    OR (OLD."status"::text = 'REQUESTED' AND NEW."status"::text = 'SOURCE_RELEASED')
  THEN
    SELECT "campusId", "status"::text INTO source_student_campus, source_student_status
      FROM public."Student" WHERE "id" = NEW."studentId";
    IF source_student_campus IS DISTINCT FROM NEW."sourceCampusId"
      OR source_student_status IS DISTINCT FROM 'ACTIVE'
    THEN
      RAISE EXCEPTION 'Student must be ACTIVE on the declared source campus';
    END IF;

    SELECT "studentId", "campusId", "status"::text
      INTO source_enrollment_student, source_enrollment_campus, source_enrollment_status
      FROM public."Enrollment" WHERE "id" = NEW."sourceEnrollmentId";
    IF source_enrollment_student IS DISTINCT FROM NEW."studentId"
      OR source_enrollment_campus IS DISTINCT FROM NEW."sourceCampusId"
      OR source_enrollment_status IS DISTINCT FROM 'ENROLLED'
    THEN
      RAISE EXCEPTION 'Source enrollment must be currently ENROLLED for this student and source campus';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."targetSectionId" IS NOT NULL OR NEW."targetAcademicYearId" IS NOT NULL THEN
      RAISE EXCEPTION 'Target section/year is selected during destination acceptance';
    END IF;
  ELSIF (
    NEW."targetSectionId" IS DISTINCT FROM OLD."targetSectionId"
    OR NEW."targetAcademicYearId" IS DISTINCT FROM OLD."targetAcademicYearId"
    OR NEW."targetSectionNameSnapshot" IS DISTINCT FROM OLD."targetSectionNameSnapshot"
    OR NEW."targetAcademicYearCodeSnapshot" IS DISTINCT FROM OLD."targetAcademicYearCodeSnapshot"
  ) THEN
    SELECT "campusId", "academicYearId", "name"
      INTO target_section_campus, target_section_year, target_section_name
      FROM public."Section" WHERE "id" = NEW."targetSectionId";
    SELECT "campusId", "code" INTO target_year_campus, target_year_code
      FROM public."AcademicYear" WHERE "id" = NEW."targetAcademicYearId";

    IF OLD."status"::text <> 'SOURCE_RELEASED'
      OR NEW."status"::text <> 'DESTINATION_ACCEPTED'
      OR NEW."targetSectionId" IS NULL
      OR NEW."targetAcademicYearId" IS NULL
      OR NEW."targetSectionNameSnapshot" IS NULL
      OR NEW."targetAcademicYearCodeSnapshot" IS NULL
      OR target_section_campus IS DISTINCT FROM NEW."destinationCampusId"
      OR target_year_campus IS DISTINCT FROM NEW."destinationCampusId"
      OR target_section_year IS DISTINCT FROM NEW."targetAcademicYearId"
      OR NEW."targetSectionNameSnapshot" IS DISTINCT FROM target_section_name
      OR NEW."targetAcademicYearCodeSnapshot" IS DISTINCT FROM target_year_code
    THEN
      RAISE EXCEPTION 'Target section, year and frozen display snapshots must match destination records during acceptance';
    END IF;
  END IF;

  IF NEW."status"::text IN ('SOURCE_RELEASED', 'DESTINATION_ACCEPTED', 'READY_TO_FINALIZE') THEN
    IF NEW."sourceReleasedAt" IS NULL
      OR NEW."sourceReleasedById" IS NULL
      OR NEW."sourceReleasedByName" IS NULL
      OR NEW."sourceReleasedByRole" IS NULL
      OR length(btrim(coalesce(NEW."sourceDecisionNote", ''))) = 0
    THEN
      RAISE EXCEPTION 'Source release timestamp, actor, and decision note are required';
    END IF;
  END IF;

  IF NEW."status"::text IN ('DESTINATION_ACCEPTED', 'READY_TO_FINALIZE') THEN
    IF NEW."destinationAcceptedAt" IS NULL
      OR NEW."destinationAcceptedById" IS NULL
      OR NEW."destinationAcceptedByName" IS NULL
      OR NEW."destinationAcceptedByRole" IS NULL
      OR length(btrim(coalesce(NEW."destinationDecisionNote", ''))) = 0
      OR NEW."targetSectionId" IS NULL
      OR NEW."targetAcademicYearId" IS NULL
      OR NEW."targetSectionNameSnapshot" IS NULL
      OR NEW."targetAcademicYearCodeSnapshot" IS NULL
    THEN
      RAISE EXCEPTION 'Destination acceptance actor, decision, placement and frozen snapshots are required';
    END IF;
  END IF;

  IF NEW."status"::text = 'READY_TO_FINALIZE' THEN
    IF NEW."guardianConsentRequired" AND (
      NEW."guardianAcknowledgedAt" IS NULL
      OR NEW."guardianAcknowledgedById" IS NULL
      OR NEW."guardianAcknowledgedByName" IS NULL
    ) THEN
      RAISE EXCEPTION 'Required guardian acknowledgement is missing';
    END IF;
    IF NOT NEW."guardianConsentRequired" AND (
      NEW."guardianAcknowledgedAt" IS NOT NULL
      OR NEW."guardianAcknowledgedById" IS NOT NULL
      OR NEW."guardianAcknowledgedByName" IS NOT NULL
      OR NEW."guardianAcknowledgementNote" IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Guardian acknowledgement must not be added when consent is not required';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS student_transfer_state_guard ON "StudentTransfer";
CREATE TRIGGER student_transfer_state_guard
  BEFORE INSERT OR UPDATE OR DELETE ON "StudentTransfer"
  FOR EACH ROW EXECUTE FUNCTION app.guard_student_transfer_state();

CREATE OR REPLACE FUNCTION app.guard_student_transfer_event_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  current_status text;
  requested_by_id text;
  source_released_by_id text;
  destination_accepted_by_id text;
  guardian_acknowledged_by_id text;
  guardian_consent_required boolean;
  previous_event_type text;
  expected_sequence integer;
  event_ok boolean;
BEGIN
  SELECT
    "status"::text,
    "requestedById",
    "sourceReleasedById",
    "destinationAcceptedById",
    "guardianAcknowledgedById",
    "guardianConsentRequired"
  INTO
    current_status,
    requested_by_id,
    source_released_by_id,
    destination_accepted_by_id,
    guardian_acknowledged_by_id,
    guardian_consent_required
  FROM public."StudentTransfer"
  WHERE "id" = NEW."transferId"
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'StudentTransferEvent requires an existing visible StudentTransfer';
  END IF;

  SELECT COALESCE(MAX("sequence"), 0) + 1 INTO expected_sequence
    FROM public."StudentTransferEvent"
    WHERE "transferId" = NEW."transferId";

  IF NEW."sequence" <> expected_sequence THEN
    RAISE EXCEPTION 'StudentTransferEvent sequence must be contiguous; expected %, received %',
      expected_sequence, NEW."sequence";
  END IF;

  IF length(btrim(coalesce(NEW."actorUserId", ''))) = 0
    OR length(btrim(coalesce(NEW."actorName", ''))) = 0
  THEN
    RAISE EXCEPTION 'StudentTransferEvent actor identity is required';
  END IF;

  SELECT "eventType"::text INTO previous_event_type
    FROM public."StudentTransferEvent"
    WHERE "transferId" = NEW."transferId"
    ORDER BY "sequence" DESC
    LIMIT 1;

  event_ok := CASE NEW."eventType"::text
    WHEN 'REQUESTED' THEN
      NEW."sequence" = 1
      AND NEW."fromStatus" IS NULL
      AND NEW."toStatus"::text = 'REQUESTED'
      AND current_status = 'REQUESTED'
      AND NEW."actorUserId" = requested_by_id
    WHEN 'SOURCE_RELEASED' THEN
      NEW."fromStatus"::text = 'REQUESTED'
      AND NEW."toStatus"::text = 'SOURCE_RELEASED'
      AND current_status = 'SOURCE_RELEASED'
      AND NEW."actorUserId" = source_released_by_id
    WHEN 'DESTINATION_ACCEPTED' THEN
      NEW."fromStatus"::text = 'SOURCE_RELEASED'
      AND NEW."toStatus"::text = 'DESTINATION_ACCEPTED'
      AND current_status = 'DESTINATION_ACCEPTED'
      AND NEW."actorUserId" = destination_accepted_by_id
    WHEN 'GUARDIAN_ACKNOWLEDGED' THEN
      guardian_consent_required
      AND NEW."fromStatus"::text = 'DESTINATION_ACCEPTED'
      AND NEW."toStatus"::text = 'DESTINATION_ACCEPTED'
      AND current_status = 'READY_TO_FINALIZE'
      AND NEW."actorUserId" = guardian_acknowledged_by_id
      AND previous_event_type = 'DESTINATION_ACCEPTED'
    WHEN 'READY_TO_FINALIZE' THEN
      NEW."fromStatus"::text = 'DESTINATION_ACCEPTED'
      AND NEW."toStatus"::text = 'READY_TO_FINALIZE'
      AND current_status = 'READY_TO_FINALIZE'
      AND (
        (guardian_consent_required
          AND previous_event_type = 'GUARDIAN_ACKNOWLEDGED'
          AND NEW."actorUserId" = guardian_acknowledged_by_id)
        OR
        (NOT guardian_consent_required
          AND previous_event_type = 'DESTINATION_ACCEPTED'
          AND NEW."actorUserId" = destination_accepted_by_id)
      )
    WHEN 'REJECTED' THEN
      NEW."fromStatus"::text IN ('REQUESTED', 'SOURCE_RELEASED')
      AND NEW."toStatus"::text = 'REJECTED'
      AND current_status = 'REJECTED'
    WHEN 'CANCELLED' THEN
      NEW."fromStatus"::text IN ('REQUESTED', 'SOURCE_RELEASED', 'DESTINATION_ACCEPTED', 'READY_TO_FINALIZE')
      AND NEW."toStatus"::text = 'CANCELLED'
      AND current_status = 'CANCELLED'
    WHEN 'EXPIRED' THEN
      NEW."fromStatus"::text IN ('REQUESTED', 'SOURCE_RELEASED', 'DESTINATION_ACCEPTED', 'READY_TO_FINALIZE')
      AND NEW."toStatus"::text = 'EXPIRED'
      AND current_status = 'EXPIRED'
    ELSE false
  END;

  IF NOT COALESCE(event_ok, false) THEN
    RAISE EXCEPTION 'StudentTransferEvent does not match the current transfer state and permitted lifecycle order';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS student_transfer_event_insert_guard ON "StudentTransferEvent";
CREATE TRIGGER student_transfer_event_insert_guard
  BEFORE INSERT ON "StudentTransferEvent"
  FOR EACH ROW EXECUTE FUNCTION app.guard_student_transfer_event_insert();

CREATE OR REPLACE FUNCTION app.require_student_transfer_state_event()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  expected_event_type text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    expected_event_type := 'REQUESTED';
    IF EXISTS (
      SELECT 1 FROM public."StudentTransferEvent"
      WHERE "transferId" = NEW."id"
        AND "sequence" = 1
        AND "eventType"::text = expected_event_type
        AND "fromStatus" IS NULL
        AND "toStatus"::text = 'REQUESTED'
    ) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'A new StudentTransfer must have its initial REQUESTED event before commit';
  END IF;

  IF NEW."status" IS NOT DISTINCT FROM OLD."status" THEN
    RETURN NEW;
  END IF;

  expected_event_type := CASE NEW."status"::text
    WHEN 'SOURCE_RELEASED' THEN 'SOURCE_RELEASED'
    WHEN 'DESTINATION_ACCEPTED' THEN 'DESTINATION_ACCEPTED'
    WHEN 'READY_TO_FINALIZE' THEN 'READY_TO_FINALIZE'
    WHEN 'REJECTED' THEN 'REJECTED'
    WHEN 'CANCELLED' THEN 'CANCELLED'
    WHEN 'EXPIRED' THEN 'EXPIRED'
    ELSE NULL
  END;

  IF expected_event_type IS NULL OR NOT EXISTS (
    SELECT 1 FROM public."StudentTransferEvent"
    WHERE "transferId" = NEW."id"
      AND "fromStatus"::text = OLD."status"::text
      AND "toStatus"::text = NEW."status"::text
      AND "eventType"::text = expected_event_type
  ) THEN
    RAISE EXCEPTION 'StudentTransfer state changes require a matching immutable lifecycle event before commit';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS student_transfer_state_event_required ON "StudentTransfer";
CREATE CONSTRAINT TRIGGER student_transfer_state_event_required
  AFTER INSERT OR UPDATE ON "StudentTransfer"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.require_student_transfer_state_event();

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
