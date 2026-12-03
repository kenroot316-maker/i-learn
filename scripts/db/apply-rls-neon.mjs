/**
 * Neon RLS applier — applies RLS policies, indexes, and the student-transfer
 * sidecar through the dedicated migration connection.
 *
 * MIGRATION_DATABASE_URL must be the direct Neon connection (sslmode=require),
 * never the pooled runtime DATABASE_URL. The migration credential must not be
 * configured in the Vercel API runtime environment.
 *
 * Usage:
 *   MIGRATION_DATABASE_URL='postgresql://…neon…/neondb?sslmode=require' \
 *     node scripts/db/apply-rls-neon.mjs
 *
 * File 003 is executed in one Prisma interactive transaction so its SQL
 * BEGIN/COMMIT wrapper remains atomic.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const migrationUrl = process.env.MIGRATION_DATABASE_URL;
if (!migrationUrl || !migrationUrl.startsWith('postgresql')) {
  console.error('apply-rls-neon: set MIGRATION_DATABASE_URL to the direct Neon migration connection URL.');
  process.exit(1);
}

/** Split SQL text into statements; $-quoted blocks (DO $$…$$) stay intact. */
function splitStatements(sql) {
  const out = [];
  let current = '';
  let inDollar = false;
  for (let i = 0; i < sql.length; i += 1) {
    const two = sql.slice(i, i + 2);
    if (two === '$$') {
      inDollar = !inDollar;
      current += '$$';
      i += 1;
      continue;
    }
    if (two === '--' && !inDollar) {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      current += '\n';
      continue;
    }
    if (sql[i] === ';' && !inDollar) {
      if (current.trim()) out.push(current.trim());
      current = '';
      continue;
    }
    current += sql[i];
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

const { PrismaClient } = await import('@prisma/client').then((m) => m);
const prisma = new PrismaClient({ datasources: { db: { url: migrationUrl } } });

/**
 * Refuse to apply RLS/transfer DDL through a runtime or privileged owner login.
 * The dedicated migration login must be a non-BYPASSRLS, non-superuser role
 * that owns the existing public application tables and can create in public.
 * This intentionally blocks the current production i_learn_owner until a
 * separately reviewed, least-privilege migration identity is provisioned.
 */
async function assertSafeMigrationIdentity() {
  const rows = await prisma.$queryRawUnsafe(`
    SELECT
      current_user AS role_name,
      r.rolsuper,
      r.rolcreatedb,
      r.rolcreaterole,
      r.rolreplication,
      r.rolbypassrls,
      has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_public,
      (SELECT count(*)::int
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
          AND c.relowner <> r.oid) AS objects_not_owned
    FROM pg_roles r
    WHERE r.rolname = current_user
  `);
  const identity = rows[0];
  if (!identity) throw new Error('Could not resolve the connected migration role.');
  const forbidden = [
    identity.rolsuper && 'SUPERUSER',
    identity.rolcreatedb && 'CREATEDB',
    identity.rolcreaterole && 'CREATEROLE',
    identity.rolreplication && 'REPLICATION',
    identity.rolbypassrls && 'BYPASSRLS',
  ].filter(Boolean);
  if (forbidden.length) {
    throw new Error(
      `Refusing migration as ${identity.role_name}: role has forbidden attributes: ${forbidden.join(', ')}. Provision a dedicated non-BYPASSRLS migration role first.`,
    );
  }
  if (!identity.can_create_public) {
    throw new Error(`Refusing migration as ${identity.role_name}: missing CREATE on public schema.`);
  }
  if (Number(identity.objects_not_owned) !== 0) {
    throw new Error(
      `Refusing migration as ${identity.role_name}: ${identity.objects_not_owned} public tables/views/sequences are not owned by this role. Complete and verify the ownership rehearsal first.`,
    );
  }

  const runtimeRoles = await prisma.$queryRawUnsafe(`
    SELECT rolname
    FROM pg_roles
    WHERE rolname IN ('i_learn_app', 'aass_app')
  `);
  for (const { rolname } of runtimeRoles) {
    if (rolname === identity.role_name) {
      throw new Error(`Refusing migration: connected role ${rolname} is an application runtime identity.`);
    }
    const membership = await prisma.$queryRawUnsafe(
      'SELECT pg_has_role(current_user, $1, \'MEMBER\') AS is_member',
      rolname,
    );
    if (membership[0]?.is_member) {
      throw new Error(`Refusing migration: connected role is a member of runtime role ${rolname}.`);
    }
  }

  console.log(
    `apply-rls-neon: migration identity ${identity.role_name} passed least-privilege and ownership preflight.`,
  );
}

const files = [
  'scripts/db/001-rls.sql',
  'scripts/db/002-indexes.sql',
  'scripts/db/003-student-transfers.sql',
];
let applied = 0;
try {
  await assertSafeMigrationIdentity();
  for (const file of files) {
    const full = path.join(root, file);
    const statements = splitStatements(readFileSync(full, 'utf8'));
    console.log(`apply-rls-neon: ${file} → ${statements.length} statement(s)`);

    if (file.endsWith('003-student-transfers.sql')) {
      const transactionalStatements = statements.filter(
        (statement) => !/^(BEGIN|COMMIT)\s*;?$/i.test(statement),
      );
      await prisma.$transaction(async (tx) => {
        for (const statement of transactionalStatements) {
          const label = statement.replace(/\s+/g, ' ').slice(0, 72);
          try {
            await tx.$executeRawUnsafe(statement);
            applied += 1;
          } catch (err) {
            console.error(`apply-rls-neon: FAILED on: ${label}…`);
            throw err;
          }
        }
      }, { maxWait: 30_000, timeout: 120_000 });
      continue;
    }

    for (const statement of statements) {
      const label = statement.replace(/\s+/g, ' ').slice(0, 72);
      try {
        await prisma.$executeRawUnsafe(statement);
        applied += 1;
      } catch (err) {
        console.error(`apply-rls-neon: FAILED on: ${label}…`);
        throw err;
      }
    }
  }
  const [{ count }] = await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS count FROM pg_policies WHERE schemaname = 'public'`,
  );
  console.log(`apply-rls-neon: ${applied} statements applied — pg_policies now: ${count}`);
  if (Number(count) < 43) {
    console.error('apply-rls-neon: expected ≥43 policies — verify before deploying.');
    process.exit(1);
  }
} finally {
  await prisma.$disconnect();
}
console.log('apply-rls-neon: DONE');
