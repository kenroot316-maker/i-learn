/**
 * Fail closed before schema/RLS DDL unless this connection is a dedicated,
 * least-privilege migration role and the runtime role is a separate DML-only
 * identity. The query is intentionally read-only.
 */
export const RUNTIME_ROLE_NAMES = Object.freeze(['aass_app', 'i_learn_app']);

export async function assertSafeMigrationIdentity(client) {
  const identityResult = await client.query(`
    SELECT
      current_user AS role_name,
      r.rolcanlogin,
      r.rolsuper,
      r.rolcreatedb,
      r.rolcreaterole,
      r.rolreplication,
      r.rolbypassrls,
      r.rolinherit,
      pg_get_userbyid(n.nspowner) AS public_schema_owner,
      has_schema_privilege(r.oid, n.oid, 'CREATE') AS can_create_public,
      (SELECT count(*)::int
         FROM pg_class c
         JOIN pg_namespace cn ON cn.oid = c.relnamespace
        WHERE cn.nspname = 'public'
          AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
          AND c.relowner <> r.oid) AS public_objects_not_owned,
      (SELECT count(*)::int
         FROM pg_proc p
         JOIN pg_namespace pn ON pn.oid = p.pronamespace
        WHERE pn.nspname = 'public'
          AND p.proowner <> r.oid) AS public_routines_not_owned,
      (SELECT count(*)::int
         FROM pg_type t
         JOIN pg_namespace tn ON tn.oid = t.typnamespace
        WHERE tn.nspname = 'public'
          AND t.typtype IN ('d', 'e')
          AND t.typowner <> r.oid) AS public_types_not_owned
    FROM pg_roles r
    LEFT JOIN pg_namespace n ON n.nspname = 'public'
    WHERE r.rolname = current_user
  `);
  const identity = identityResult.rows?.[0];
  const refuse = (reason) => {
    throw new Error('Refusing database migration: ' + reason);
  };

  if (!identity) refuse('could not resolve the connected PostgreSQL role.');
  if (!identity.rolcanlogin) refuse('the migration role is not a login.');
  const forbidden = [
    identity.rolsuper && 'SUPERUSER',
    identity.rolcreatedb && 'CREATEDB',
    identity.rolcreaterole && 'CREATEROLE',
    identity.rolreplication && 'REPLICATION',
    identity.rolbypassrls && 'BYPASSRLS',
    identity.rolinherit && 'INHERIT',
  ].filter(Boolean);
  if (forbidden.length) {
    refuse('the migration role has forbidden attributes: ' + forbidden.join(', ') + '.');
  }
  if (!identity.public_schema_owner || identity.public_schema_owner !== identity.role_name) {
    refuse('the connected role does not own the public schema.');
  }
  if (!identity.can_create_public) refuse('the connected role lacks CREATE on public.');
  if (Number(identity.public_objects_not_owned) !== 0) {
    refuse(identity.public_objects_not_owned + ' public tables/views/materialized views/sequences/foreign tables are not migration-owned.');
  }
  if (Number(identity.public_routines_not_owned) !== 0) {
    refuse(identity.public_routines_not_owned + ' public routines are not migration-owned.');
  }
  if (Number(identity.public_types_not_owned) !== 0) {
    refuse(identity.public_types_not_owned + ' public enum/domain types are not migration-owned.');
  }

  const runtimeResult = await client.query(`
    SELECT
      r.rolname,
      r.rolcanlogin,
      r.rolsuper,
      r.rolcreatedb,
      r.rolcreaterole,
      r.rolreplication,
      r.rolbypassrls,
      has_schema_privilege(r.oid, 'public', 'USAGE') AS can_use_public,
      has_schema_privilege(r.oid, 'public', 'CREATE') AS can_create_public,
      (SELECT count(*)::int
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
          AND c.relowner = r.oid) AS public_objects_owned,
      (SELECT count(*)::int
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
          AND (
            NOT has_table_privilege(r.oid, c.oid, 'SELECT')
            OR NOT has_table_privilege(r.oid, c.oid, 'INSERT')
            OR NOT has_table_privilege(r.oid, c.oid, 'UPDATE')
            OR NOT has_table_privilege(r.oid, c.oid, 'DELETE')
          )) AS public_tables_missing_dml,
      (SELECT count(*)::int
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
          AND has_table_privilege(r.oid, c.oid, 'TRUNCATE')) AS public_tables_with_truncate,
      (SELECT count(*)::int
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind = 'S'
          AND (
            NOT has_sequence_privilege(r.oid, c.oid, 'USAGE')
            OR NOT has_sequence_privilege(r.oid, c.oid, 'SELECT')
            OR NOT has_sequence_privilege(r.oid, c.oid, 'UPDATE')
          )) AS public_sequences_missing_privileges
    FROM pg_roles r
    WHERE r.rolname = ANY($1::text[])
  `, [RUNTIME_ROLE_NAMES]);
  const runtimeRoles = runtimeResult.rows ?? [];
  if (runtimeRoles.length === 0) {
    refuse('no recognized application runtime role (aass_app or i_learn_app) exists.');
  }

  for (const runtime of runtimeRoles) {
    if (runtime.rolname === identity.role_name) {
      refuse('the connected role is also the application runtime role ' + runtime.rolname + '.');
    }
    if (!runtime.rolcanlogin || runtime.rolsuper || runtime.rolcreatedb ||
        runtime.rolcreaterole || runtime.rolreplication || runtime.rolbypassrls) {
      refuse('runtime role ' + runtime.rolname + ' has unsafe PostgreSQL role attributes.');
    }
    if (!runtime.can_use_public) refuse('runtime role ' + runtime.rolname + ' lacks USAGE on public.');
    if (runtime.can_create_public) refuse('runtime role ' + runtime.rolname + ' can CREATE in public.');
    if (Number(runtime.public_objects_owned) !== 0) {
      refuse('runtime role ' + runtime.rolname + ' still owns public database objects.');
    }
    if (Number(runtime.public_tables_missing_dml) !== 0) {
      refuse('runtime role ' + runtime.rolname + ' lacks required DML on ' + runtime.public_tables_missing_dml + ' public tables.');
    }
    if (Number(runtime.public_tables_with_truncate) !== 0) {
      refuse('runtime role ' + runtime.rolname + ' has TRUNCATE on ' + runtime.public_tables_with_truncate + ' public tables.');
    }
    if (Number(runtime.public_sequences_missing_privileges) !== 0) {
      refuse('runtime role ' + runtime.rolname + ' lacks sequence privileges on ' + runtime.public_sequences_missing_privileges + ' public sequences.');
    }

    const forward = await client.query(
      "SELECT pg_has_role($1, $2, 'MEMBER') AS member",
      [identity.role_name, runtime.rolname],
    );
    const reverse = await client.query(
      "SELECT pg_has_role($1, $2, 'MEMBER') AS member",
      [runtime.rolname, identity.role_name],
    );
    if (forward.rows?.[0]?.member || reverse.rows?.[0]?.member) {
      refuse('migration and runtime roles must not be members of one another (' + runtime.rolname + ').');
    }
  }

  return {
    migrationRole: identity.role_name,
    runtimeRoles: runtimeRoles.map((role) => role.rolname),
  };
}
