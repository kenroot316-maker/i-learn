-- Network-level learner campus transfer (SFC-CSR parity, item #9).
-- Applied by scripts/db/apply-rls.mjs (third file, after 001-rls.sql and
-- 002-indexes.sql). Idempotent: CREATE OR REPLACE.
--
-- WHY THIS EXISTS
-- Student carries the STANDARD fail-closed RLS policy:
--     USING/WITH CHECK ("campusId" = NULLIF(current_setting('app.tenant_id',true),''))
-- so a session GUC names exactly one campus: a row from campus A is invisible
-- under GUC B (USING fails) and a rewritten row with campusId B fails WITH
-- CHECK under GUC A. Verified against Postgres 16:
--     UPDATE "Student" SET "campusId"=A WHERE "campusId"=B  -- GUC B → 42501
--     (no GUC)                                              → 0 rows matched
-- A cross-campus rewrite is therefore impossible for the aass_app connection
-- under ANY tenant GUC, and the super-admin "control the entire school" learner
-- transfer (POST /v1/users/network/learners/:id/transfer) would be dead code.
--
-- This function is the sanctioned narrow door: SECURITY DEFINER runs as the
-- table owner (bypasses RLS), and the body validates EVERY precondition the
-- API would have validated — student exists, target campus exists, same
-- organization — and moves ONE student row and nothing else. No policy is
-- weakened: every other read/write of Student still goes through RLS exactly
-- as before. Enrollment closing and the audit entry stay in the application
-- layer (UsersController), which owns the domain rules and the audit trail.
--
-- PORT NOTE (SFC-CSR parity, item #9): the legacy function also refused
-- ARCHIVED target campuses via Campus.status; this repo's Campus carries no
-- status column, so that guard has no schema basis here and is dropped. The
-- existence, cross-organization and same-campus guards remain — enforced both
-- here and in UsersController, and the API maps these exception messages to
-- honest 400/403/404 responses (see users.network-learners.ts).

CREATE OR REPLACE FUNCTION aass_network_transfer_student(p_student_id text, p_target_campus_id text)
RETURNS text                                     -- the campusId the row was moved FROM
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_source_campus text;
  v_target_org    text;
  v_student_org   text;
BEGIN
  SELECT "campusId" INTO v_source_campus FROM "Student" WHERE "id" = p_student_id;
  IF v_source_campus IS NULL THEN
    RAISE EXCEPTION 'learner_not_found' USING ERRCODE = 'P0004';
  END IF;

  SELECT "organizationId" INTO v_target_org FROM "Campus" WHERE "id" = p_target_campus_id;
  IF v_target_org IS NULL THEN
    RAISE EXCEPTION 'campus_not_found' USING ERRCODE = 'P0004';
  END IF;

  SELECT c."organizationId" INTO v_student_org
  FROM "Student" s JOIN "Campus" c ON c."id" = s."campusId"
  WHERE s."id" = p_student_id;
  IF v_student_org IS DISTINCT FROM v_target_org THEN
    RAISE EXCEPTION 'cross_organization' USING ERRCODE = 'P0004';
  END IF;

  IF v_source_campus = p_target_campus_id THEN
    RAISE EXCEPTION 'same_campus' USING ERRCODE = 'P0004';
  END IF;

  UPDATE "Student" SET "campusId" = p_target_campus_id WHERE "id" = p_student_id;
  RETURN v_source_campus;
END;
$$;

-- EXECUTE stays with PUBLIC by default; the endpoint calling it is already
-- SUPER_ADMIN-gated. Revoke nothing, grant nothing — keep the surface as it is.
