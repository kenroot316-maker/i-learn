-- Sacramental record encryption storage and append-only audit guard.
-- Run only after reviewing the schema diff on an isolated database branch.
-- This file is idempotent and does not encrypt or rewrite existing records.

ALTER TABLE "SacramentRecord"
  ADD COLUMN IF NOT EXISTS "encryptedData" TEXT;
ALTER TABLE "SacramentRecord"
  ADD COLUMN IF NOT EXISTS "studentLookupHash" TEXT;
ALTER TABLE "SacramentRecord"
  ALTER COLUMN "studentId" DROP NOT NULL;
ALTER TABLE "SacramentRecord"
  ALTER COLUMN "type" DROP NOT NULL;
ALTER TABLE "SacramentRecord"
  DROP CONSTRAINT IF EXISTS "SacramentRecord_studentId_fkey";

CREATE INDEX IF NOT EXISTS "SacramentRecord_campusId_studentLookupHash_idx"
  ON "SacramentRecord" ("campusId", "studentLookupHash");

CREATE OR REPLACE FUNCTION prevent_sacrament_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Only a superuser may bypass the append-only guard for controlled
  -- database maintenance. Do not grant this bypass to the table owner:
  -- some deployments use the application role as table owner, and that role
  -- must still be unable to alter or delete sacramental audit entries.
  IF EXISTS (
       SELECT 1 FROM pg_roles
       WHERE rolname = current_user AND rolsuper
     ) THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."action" LIKE 'sacrament.%'
     OR (TG_OP = 'UPDATE' AND NEW."action" LIKE 'sacrament.%') THEN
    RAISE EXCEPTION 'sacramental audit records are append-only'
      USING ERRCODE = '55000';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sacrament_audit_append_only ON "AuditLog";
CREATE TRIGGER sacrament_audit_append_only
  BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_sacrament_audit_mutation();

-- Row-level triggers do not fire for TRUNCATE, so guard the statement explicitly.
CREATE OR REPLACE FUNCTION prevent_sacrament_audit_truncate()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
       SELECT 1 FROM pg_roles
       WHERE rolname = current_user AND rolsuper
     ) THEN
    RETURN NULL;
  END IF;

  RAISE EXCEPTION 'sacramental audit records are append-only'
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS sacrament_audit_truncate_guard ON "AuditLog";
CREATE TRIGGER sacrament_audit_truncate_guard
  BEFORE TRUNCATE ON "AuditLog"
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_sacrament_audit_truncate();
