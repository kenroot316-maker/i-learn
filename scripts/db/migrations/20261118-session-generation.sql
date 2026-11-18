-- I-LEARN auth session generation
-- Additive, idempotent migration. Existing users start at generation 0.
-- Run this against the I-LEARN production database before deploying the API
-- revision that reads/writes User.sessionGeneration. Do not use prisma db push
-- against production; use this reviewed SQL through the Neon SQL editor or a
-- controlled migration session.

ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "sessionGeneration" INTEGER NOT NULL DEFAULT 0;
