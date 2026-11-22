-- Preserve the organization that owned an audit event when it was written.
-- Campus events snapshot the campus organization; network events snapshot the
-- actor organization. Legacy development rows are backfilled from current
-- ownership once, then become stable against later user/campus transfers.
-- Safe to retry. Does not alter AuditLog RLS: tenant visibility remains campusId-based.

ALTER TABLE "AuditLog"
  ADD COLUMN IF NOT EXISTS "organizationId" TEXT;

UPDATE "AuditLog" AS audit
   SET "organizationId" = campus."organizationId"
  FROM "Campus" AS campus
 WHERE audit."campusId" = campus."id"
   AND audit."organizationId" IS NULL;

UPDATE "AuditLog" AS audit
   SET "organizationId" = actor."organizationId"
  FROM "User" AS actor
 WHERE audit."campusId" IS NULL
   AND audit."userId" = actor."id"
   AND audit."organizationId" IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'AuditLog_organizationId_fkey'
       AND conrelid = '"AuditLog"'::regclass
  ) THEN
    ALTER TABLE "AuditLog"
      ADD CONSTRAINT "AuditLog_organizationId_fkey"
      FOREIGN KEY ("organizationId")
      REFERENCES "Organization" ("id")
      ON DELETE SET NULL
      ON UPDATE CASCADE;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS "AuditLog_organizationId_createdAt_idx"
  ON "AuditLog" ("organizationId", "createdAt");
