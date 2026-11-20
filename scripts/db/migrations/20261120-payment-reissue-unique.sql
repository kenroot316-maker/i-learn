-- I-LEARN receipt reissue integrity
-- Enforce at most one replacement receipt for each original voided receipt.
-- PostgreSQL's default UNIQUE NULLS DISTINCT behavior intentionally permits
-- any number of ordinary payments whose reissueOfId is NULL.
--
-- This migration is safe to retry. It refuses to create the index if legacy
-- duplicate reissue links exist; resolve those records through the audited
-- finance workflow before retrying. Test on the isolated QA branch first.
-- Use the direct (non-pooled) connection for controlled schema migration.
--
-- Do not run this ad hoc against production. Include it in the approved,
-- coordinated production release after QA and exact-head verification.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "Payment"
    WHERE "reissueOfId" IS NOT NULL
    GROUP BY "reissueOfId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Cannot enforce unique Payment.reissueOfId: duplicate replacement links exist. Resolve them before retrying.';
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS "Payment_reissueOfId_key"
  ON "Payment" ("reissueOfId");
