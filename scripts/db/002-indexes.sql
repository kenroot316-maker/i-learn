-- Partial unique indexes — the constraints Prisma's schema language cannot express.
--
-- Applied in the same psql invocation as 001-rls.sql (root package.json `db:rls`
-- passes both with two -f arguments, in this order), and for the same reason:
-- `prisma db push` recreates tables and drops everything that lives outside the
-- schema file. Re-run `npm run db:rls` after every push.
--
-- Everything here is IDEMPOTENT (IF NOT EXISTS), so re-running is safe.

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
