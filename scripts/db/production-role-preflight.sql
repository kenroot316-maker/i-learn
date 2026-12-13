-- READ-ONLY production database role/ownership/RLS preflight.
-- Run against a disposable Neon clone first. This file contains SELECT only.
-- Do not paste passwords, connection strings, tokens, or secret values into output.
-- Review session_matches_current_role and all runtime extra-privilege counts.
-- MAINTAIN is checked only on PostgreSQL 17+, where that privilege exists.

SELECT 'database' AS section, current_database() AS item,
       jsonb_build_object(
         'session_role', session_user,
         'connected_role', current_user,
         'session_matches_current_role', session_user = current_user,
         'database_owner', pg_get_userbyid(d.datdba),
         'public_schema_owner', (
           SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname = 'public'
         )
       ) AS details
FROM pg_database d
WHERE d.datname = current_database();

SELECT 'roles' AS section, rolname AS item,
       jsonb_build_object(
         'login', rolcanlogin,
         'superuser', rolsuper,
         'createdb', rolcreatedb,
         'createrole', rolcreaterole,
         'replication', rolreplication,
         'bypassrls', rolbypassrls,
         'inherit', rolinherit
       ) AS details
FROM pg_roles
WHERE rolname IN ('i_learn_owner', 'i_learn_app', 'i_learn_migrator', 'aass_migrator', 'aass_app')
ORDER BY rolname;

SELECT 'public_object_ownership' AS section, pg_get_userbyid(c.relowner) AS item,
       jsonb_build_object(
         'objects', count(*),
         'tables', count(*) FILTER (WHERE c.relkind IN ('r', 'p')),
         'sequences', count(*) FILTER (WHERE c.relkind = 'S'),
         'views', count(*) FILTER (WHERE c.relkind IN ('v', 'm')),
         'foreign_tables', count(*) FILTER (WHERE c.relkind = 'f')
       ) AS details
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
GROUP BY c.relowner
ORDER BY item;

SELECT 'public_rls' AS section, 'public tables' AS item,
       jsonb_build_object(
         'tables', count(*),
         'rls_enabled', count(*) FILTER (WHERE c.relrowsecurity),
         'rls_forced', count(*) FILTER (WHERE c.relforcerowsecurity),
         'policies', (SELECT count(*) FROM pg_policies WHERE schemaname = 'public')
       ) AS details
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p');

SELECT 'runtime_grants' AS section, r.rolname AS item,
       jsonb_build_object(
         'database_create', has_database_privilege(r.oid, current_database(), 'CREATE'),
         'schema_usage', has_schema_privilege(r.oid, 'public', 'USAGE'),
         'schema_create', has_schema_privilege(r.oid, 'public', 'CREATE'),
         'public_tables', (
           SELECT count(*)::integer
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
         ),
         'public_tables_with_truncate', (
           SELECT count(*)::integer
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
             AND has_table_privilege(r.oid, c.oid, 'TRUNCATE')
         ),
         'public_tables_with_references', (
           SELECT count(*)::integer
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
             AND has_table_privilege(r.oid, c.oid, 'REFERENCES')
         ),
         'public_tables_with_trigger', (
           SELECT count(*)::integer
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
             AND has_table_privilege(r.oid, c.oid, 'TRIGGER')
         ),
         'public_tables_with_maintain', CASE
           WHEN current_setting('server_version_num')::integer >= 170000 THEN (
             SELECT count(*)::integer
             FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
               AND has_table_privilege(r.oid, c.oid, 'MAINTAIN')
           )
           ELSE NULL
         END,
         'student_select', CASE WHEN to_regclass('public."Student"') IS NULL THEN NULL ELSE has_table_privilege(r.oid, 'public."Student"', 'SELECT') END,
         'student_insert', CASE WHEN to_regclass('public."Student"') IS NULL THEN NULL ELSE has_table_privilege(r.oid, 'public."Student"', 'INSERT') END,
         'student_update', CASE WHEN to_regclass('public."Student"') IS NULL THEN NULL ELSE has_table_privilege(r.oid, 'public."Student"', 'UPDATE') END,
         'student_delete', CASE WHEN to_regclass('public."Student"') IS NULL THEN NULL ELSE has_table_privilege(r.oid, 'public."Student"', 'DELETE') END,
         'student_truncate', CASE WHEN to_regclass('public."Student"') IS NULL THEN NULL ELSE has_table_privilege(r.oid, 'public."Student"', 'TRUNCATE') END,
         'student_references', CASE WHEN to_regclass('public."Student"') IS NULL THEN NULL ELSE has_table_privilege(r.oid, 'public."Student"', 'REFERENCES') END,
         'student_trigger', CASE WHEN to_regclass('public."Student"') IS NULL THEN NULL ELSE has_table_privilege(r.oid, 'public."Student"', 'TRIGGER') END,
         'student_maintain', CASE
           WHEN to_regclass('public."Student"') IS NULL THEN NULL
           WHEN current_setting('server_version_num')::integer >= 170000
             THEN has_table_privilege(r.oid, 'public."Student"', 'MAINTAIN')
           ELSE NULL
         END
       ) AS details
FROM pg_roles r
WHERE r.rolname IN ('i_learn_app', 'aass_app')
ORDER BY r.rolname;

SELECT 'role_memberships' AS section, pg_get_userbyid(member) AS item,
       jsonb_build_object(
         'granted_role', pg_get_userbyid(roleid),
         'admin_option', admin_option
       ) AS details
FROM pg_auth_members
WHERE member IN (
  SELECT oid FROM pg_roles WHERE rolname IN ('i_learn_owner', 'i_learn_app', 'i_learn_migrator', 'aass_app', 'aass_migrator')
)
OR roleid IN (
  SELECT oid FROM pg_roles WHERE rolname IN ('i_learn_owner', 'i_learn_app', 'i_learn_migrator', 'aass_app', 'aass_migrator')
)
ORDER BY item;
