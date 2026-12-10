-- First-initialization script for a new local Docker database volume.
-- Existing PostgreSQL volumes are not changed by this file.
--
-- aass_owner is only the one-time bootstrap administrator supplied by Docker.
-- aass_migrator owns the application schema objects and performs schema/RLS DDL.
-- aass_app is the API runtime login: DML only, non-owner, and subject to FORCE RLS.
CREATE ROLE aass_migrator LOGIN PASSWORD 'aass_migrator_pw'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
CREATE ROLE aass_app LOGIN PASSWORD 'aass_app_pw'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;

ALTER DATABASE aass OWNER TO aass_migrator;
ALTER SCHEMA public OWNER TO aass_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE aass TO aass_app;
GRANT USAGE ON SCHEMA public TO aass_app;

ALTER DEFAULT PRIVILEGES FOR ROLE aass_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aass_app;
ALTER DEFAULT PRIVILEGES FOR ROLE aass_migrator IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO aass_app;
