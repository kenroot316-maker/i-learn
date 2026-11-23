-- I-LEARN browser push registrations (Firebase Cloud Messaging).
-- This is intentionally a standalone SQL table: the centrally-owned Prisma
-- schema and base RLS file are frozen. The API accesses this table with
-- parameterized raw SQL inside withTenant(), and this migration adds its own
-- matching campus RLS policy.
--
-- Do not apply to a shared or production database without the normal owner
-- review and migration approval.

CREATE TABLE IF NOT EXISTS "NotificationInstallation" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "campusId" TEXT NOT NULL REFERENCES "Campus" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "fid" VARCHAR(128) NOT NULL UNIQUE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "NotificationInstallation_campusId_userId_idx"
  ON "NotificationInstallation" ("campusId", "userId");

ALTER TABLE "NotificationInstallation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "NotificationInstallation" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notificationinstallation_tenant_isolation
  ON "NotificationInstallation";

CREATE POLICY notificationinstallation_tenant_isolation
  ON "NotificationInstallation"
  USING (
    "campusId" = NULLIF(current_setting('app.tenant_id', true), '')
  )
  WITH CHECK (
    "campusId" = NULLIF(current_setting('app.tenant_id', true), '')
  );
