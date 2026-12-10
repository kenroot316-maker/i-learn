-- Partial unique indexes — constraints Prisma's schema language cannot express.
--
-- Apply through scripts/db/apply-rls.mjs after the identity guard. The script
-- runs this file after 001-rls.sql using the direct migration connection.
-- prisma db push recreates tables and drops policies/indexes; reapply both
-- files after any approved schema push. All statements are idempotent.


-- ---------------------------------------------------------------------------
-- AttendanceSession — one roll-call window per class per day
-- ---------------------------------------------------------------------------
--
-- The trap this exists to close: `AttendanceSession.loadId` is NULLABLE (null =
-- a homeroom session), and Postgres treats NULLs as distinct in a unique index.
-- So the `@@unique([sectionId, loadId, date])` declared in schema.prisma does not
-- constrain the homeroom case at all — a section could open two homeroom sessions
-- for the same day and both would insert. This is the same trap already
-- documented against `AttendanceRecord` in attendance.service.ts; the service
-- therefore reads before it writes and never uses `upsert` here.
--
-- Two indexes, because the two cases need different keys:

-- Homeroom: a session with no load. One per section per day, full stop.
CREATE UNIQUE INDEX IF NOT EXISTS "AttendanceSession_homeroom_section_date_key"
  ON "AttendanceSession" ("sectionId", "date")
  WHERE "loadId" IS NULL;

-- Subject: a session tied to a specific class-hour. One per load per day.
-- This overlaps the index Prisma generates from the `@@unique` above (which does
-- constrain correctly here, because no key column is NULL). It is kept anyway so
-- the guarantee is self-contained: if the `@@unique` declaration — which
-- schema.prisma labels as documentation — is ever removed, this index still
-- holds the line.
CREATE UNIQUE INDEX IF NOT EXISTS "AttendanceSession_load_date_key"
  ON "AttendanceSession" ("sectionId", "loadId", "date")
  WHERE "loadId" IS NOT NULL;
