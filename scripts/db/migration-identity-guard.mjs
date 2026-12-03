/**
 * Validate the connected PostgreSQL identity before any migration DDL runs.
 * Exported separately so the guard can be unit-tested without connecting to Neon.
 */
export async function assertSafeMigrationIdentity(prisma) {
  const rows = await prisma.$queryRawUnsafe(`
    SELECT
      current_user AS role_name,
      r.rolsuper,
      r.rolcreatedb,
      r.rolcreaterole,
      r.rolreplication,
      r.rolbypassrls,
      has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_public,
      has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_database,
      (to_regnamespace('app') IS NOT NULL) AS app_schema_exists,
      CASE WHEN to_regnamespace('app') IS NULL THEN false
           ELSE has_schema_privilege(current_user, 'app', 'CREATE') END AS can_create_app,
      (SELECT count(*)::int
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'app'
          AND p.proowner <> r.oid) AS app_routines_not_owned,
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
  if (identity.app_schema_exists && !identity.can_create_app) {
    throw new Error(`Refusing migration as ${identity.role_name}: missing CREATE on existing app schema.`);
  }
  if (!identity.app_schema_exists && !identity.can_create_database) {
    throw new Error(`Refusing migration as ${identity.role_name}: missing CREATE on database to create app schema.`);
  }
  if (Number(identity.app_routines_not_owned) !== 0) {
    throw new Error(
      `Refusing migration as ${identity.role_name}: ${identity.app_routines_not_owned} app routines are not owned by this role.`,
    );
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
