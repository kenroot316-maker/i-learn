-- READ-ONLY production role/ownership preflight.
-- SELECT statements only. No DDL or DML. Run before designing a migration.

SELECT 'database' AS section, current_database() AS item,
       jsonb_build_object(
         'connected_role', current_user,
         'database_owner', pg_get_userbyid(d.datdba),
         'schema_owner', (SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='public')
       ) AS details
FROM pg_database d WHERE d.datname=current_database();

SELECT 'roles' AS section, rolname AS item,
       jsonb_build_object(
         'login',rolcanlogin,'superuser',rolsuper,'createdb',rolcreatedb,
         'createrole',rolcreaterole,'replication',rolreplication,
         'bypassrls',rolbypassrls,'inherit',rolinherit
       ) AS details
FROM pg_roles
WHERE rolname IN ('i_learn_owner','i_learn_app','i_learn_migrator','aass_app','aass_migrator')
ORDER BY rolname;

SELECT 'object_ownership' AS section, pg_get_userbyid(c.relowner) AS item,
       jsonb_build_object('object_count',count(*),
         'tables',count(*) FILTER (WHERE c.relkind IN ('r','p')),
         'sequences',count(*) FILTER (WHERE c.relkind='S'),
         'views',count(*) FILTER (WHERE c.relkind IN ('v','m'))
       ) AS details
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p','S','v','m','f')
GROUP BY c.relowner ORDER BY item;

SELECT 'rls' AS section, 'public schema' AS item,
       jsonb_build_object(
         'tables_with_rls',count(*) FILTER (WHERE c.relrowsecurity),
         'tables_with_force_rls',count(*) FILTER (WHERE c.relforcerowsecurity),
         'policies',(SELECT count(*) FROM pg_policies WHERE schemaname='public')
       ) AS details
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p');

SELECT 'runtime_privileges' AS section, 'i_learn_app' AS item,
       jsonb_build_object(
         'connect',has_database_privilege('i_learn_app',current_database(),'CONNECT'),
         'schema_usage',has_schema_privilege('i_learn_app','public','USAGE'),
         'schema_create',has_schema_privilege('i_learn_app','public','CREATE'),
         'student_select',to_regclass('public."Student"') IS NOT NULL AND has_table_privilege('i_learn_app','public."Student"','SELECT'),
         'student_insert',to_regclass('public."Student"') IS NOT NULL AND has_table_privilege('i_learn_app','public."Student"','INSERT'),
         'student_update',to_regclass('public."Student"') IS NOT NULL AND has_table_privilege('i_learn_app','public."Student"','UPDATE'),
         'student_delete',to_regclass('public."Student"') IS NOT NULL AND has_table_privilege('i_learn_app','public."Student"','DELETE'),
         'student_truncate',to_regclass('public."Student"') IS NOT NULL AND has_table_privilege('i_learn_app','public."Student"','TRUNCATE')
       ) AS details;

SELECT 'role_memberships' AS section, pg_get_userbyid(member) AS item,
       jsonb_build_object('granted_role',pg_get_userbyid(roleid),
         'admin',admin_option,'inherit',inherit_option,'set',set_option) AS details
FROM pg_auth_members
WHERE member IN (SELECT oid FROM pg_roles WHERE rolname IN ('i_learn_owner','i_learn_app','i_learn_migrator'))
   OR roleid IN (SELECT oid FROM pg_roles WHERE rolname IN ('i_learn_owner','i_learn_app','i_learn_migrator'))
ORDER BY item;


-- Inventory non-public schemas too: ownership transfer must not silently
-- omit helper schemas, routines, types, or objects outside public.
SELECT 'schema_ownership' AS section, n.nspname AS item,
       jsonb_build_object('owner',pg_get_userbyid(n.nspowner),
         'owner_oid',n.nspowner) AS details
FROM pg_namespace n
WHERE n.nspname NOT IN ('pg_catalog','information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
ORDER BY n.nspname;

SELECT 'non_relation_ownership' AS section, object_kind || ':' || owner_name AS item,
       jsonb_build_object('object_count',count(*)) AS details
FROM (
  SELECT 'routine'::text AS object_kind, pg_get_userbyid(p.proowner) AS owner_name
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname NOT IN ('pg_catalog','information_schema')
    AND n.nspname NOT LIKE 'pg_toast%'
  UNION ALL
  SELECT 'type', pg_get_userbyid(t.typowner)
  FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
  WHERE n.nspname NOT IN ('pg_catalog','information_schema')
    AND n.nspname NOT LIKE 'pg_toast%'
    AND t.typtype <> 'p'
) owned
GROUP BY object_kind, owner_name
ORDER BY item;

-- Default ACLs are role-specific; capture them before assigning ownership or
-- setting defaults for the new migration identity.
SELECT 'default_privileges' AS section, r.rolname AS item,
       jsonb_build_object('schema',n.nspname,'object_type',d.defaclobjtype,
         'acl',d.defaclacl) AS details
FROM pg_default_acl d
JOIN pg_roles r ON r.oid=d.defaclrole
LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace
WHERE r.rolname IN ('i_learn_owner','i_learn_app','i_learn_migrator')
ORDER BY item, details->>'schema', details->>'object_type';

-- Aggregate runtime table and sequence grants, rather than relying only on
-- the Student sentinel above.
SELECT 'runtime_object_privileges' AS section, 'i_learn_app' AS item,
       jsonb_build_object(
         'tables',count(*) FILTER (WHERE c.relkind IN ('r','p')),
         'tables_with_select',count(*) FILTER (WHERE c.relkind IN ('r','p') AND has_table_privilege('i_learn_app',c.oid,'SELECT')),
         'tables_with_insert',count(*) FILTER (WHERE c.relkind IN ('r','p') AND has_table_privilege('i_learn_app',c.oid,'INSERT')),
         'tables_with_update',count(*) FILTER (WHERE c.relkind IN ('r','p') AND has_table_privilege('i_learn_app',c.oid,'UPDATE')),
         'tables_with_delete',count(*) FILTER (WHERE c.relkind IN ('r','p') AND has_table_privilege('i_learn_app',c.oid,'DELETE')),
         'tables_with_truncate',count(*) FILTER (WHERE c.relkind IN ('r','p') AND has_table_privilege('i_learn_app',c.oid,'TRUNCATE')),
         'sequences',count(*) FILTER (WHERE c.relkind='S'),
         'sequences_with_usage',count(*) FILTER (WHERE c.relkind='S' AND has_sequence_privilege('i_learn_app',c.oid,'USAGE')),
         'sequences_with_select',count(*) FILTER (WHERE c.relkind='S' AND has_sequence_privilege('i_learn_app',c.oid,'SELECT')),
         'sequences_with_update',count(*) FILTER (WHERE c.relkind='S' AND has_sequence_privilege('i_learn_app',c.oid,'UPDATE'))
       ) AS details
FROM pg_class c
JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname NOT IN ('pg_catalog','information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
  AND c.relkind IN ('r','p','S');
