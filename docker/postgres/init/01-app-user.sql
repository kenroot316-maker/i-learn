-- Runs once on first container initialization as the POSTGRES_USER bootstrap
-- administrator (aass_owner). It creates two distinct database identities.
--
-- aass_migrator owns the database/schema and performs schema pushes, seed
-- operations, and RLS/index sidecars. It is not a superuser and has no
-- BYPASSRLS.
--
-- aass_app is the API runtime identity: DML only, no schema/table ownership,
-- no DDL, no role membership in aass_migrator, and no BYPASSRLS. FORCE RLS
-- policies apply to this non-owner role. Never pass the migration URL to API.
CREATE ROLE aass_migrator LOGIN PASSWORD 'aass_migrator_pw'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
CREATE ROLE aass_app LOGIN PASSWORD 'aass_app_pw'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;

ALTER DATABASE aass OWNER TO aass_migrator;
ALTER SCHEMA public OWNER TO aass_migrator;
CREATE SCHEMA IF NOT EXISTS app AUTHORIZATION aass_migrator;
ALTER SCHEMA app OWNER TO aass_migrator;
REVOKE CREATE ON SCHEMA app FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE aass TO aass_app;
GRANT USAGE ON SCHEMA public TO aass_app;

ALTER DEFAULT PRIVILEGES FOR ROLE aass_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aass_app;
ALTER DEFAULT PRIVILEGES FOR ROLE aass_migrator IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO aass_app;
