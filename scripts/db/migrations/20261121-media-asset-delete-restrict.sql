-- I-LEARN media reference integrity
-- Prevent deleting a MediaAsset row while any first-class record references it.
-- This is deliberately independent of Prisma db push: production schema changes
-- must use a reviewed SQL migration on the direct Neon connection, not db push.
--
-- Safe to retry. Existing FK constraints on the listed columns are replaced
-- only when they do not already enforce ON DELETE RESTRICT. Existing rows are
-- validated when each FK is added; any orphaned reference aborts the migration.
-- This migration does not modify RLS policies or indexes.

DO $$
DECLARE
  relation RECORD;
  existing_fk RECORD;
  source_attnum SMALLINT;
  expected_constraint TEXT;
BEGIN
  FOR relation IN
    SELECT *
    FROM (VALUES
      ('Person', 'photoAssetId'),
      ('User', 'photoAssetId'),
      ('Election', 'bannerAssetId'),
      ('ElectionCandidate', 'photoAssetId'),
      ('AdmissionWindow', 'bannerAssetId'),
      ('ApplicationDocument', 'assetId')
    ) AS refs(table_name, column_name)
  LOOP
    SELECT attribute.attnum
      INTO source_attnum
      FROM pg_attribute attribute
     WHERE attribute.attrelid = to_regclass(format('%I', relation.table_name))
       AND attribute.attname = relation.column_name
       AND NOT attribute.attisdropped;

    IF source_attnum IS NULL THEN
      RAISE EXCEPTION 'Expected media reference column %.% is missing',
        relation.table_name, relation.column_name;
    END IF;

    FOR existing_fk IN
      SELECT constraint_row.conname, constraint_row.confdeltype
        FROM pg_constraint constraint_row
       WHERE constraint_row.contype = 'f'
         AND constraint_row.conrelid = to_regclass(format('%I', relation.table_name))
         AND constraint_row.confrelid = '"MediaAsset"'::regclass
         AND constraint_row.conkey = ARRAY[source_attnum]::SMALLINT[]
    LOOP
      IF existing_fk.confdeltype <> 'r' THEN
        EXECUTE format(
          'ALTER TABLE %I DROP CONSTRAINT %I',
          relation.table_name,
          existing_fk.conname
        );
      END IF;
    END LOOP;

    IF NOT EXISTS (
      SELECT 1
        FROM pg_constraint constraint_row
       WHERE constraint_row.contype = 'f'
         AND constraint_row.conrelid = to_regclass(format('%I', relation.table_name))
         AND constraint_row.confrelid = '"MediaAsset"'::regclass
         AND constraint_row.conkey = ARRAY[source_attnum]::SMALLINT[]
         AND constraint_row.confdeltype = 'r'
    ) THEN
      expected_constraint := relation.table_name || '_' || relation.column_name || '_fkey';
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES "MediaAsset" ("id") ON DELETE RESTRICT ON UPDATE CASCADE',
        relation.table_name,
        expected_constraint,
        relation.column_name
      );
    END IF;
  END LOOP;
END
$$;
