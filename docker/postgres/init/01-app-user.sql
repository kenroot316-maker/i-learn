-- Runs once on first container initialization (docker-entrypoint-initdb.d),
-- inside the freshly created "aass" database, as the POSTGRES_USER superuser.
--
-- The API and the Prisma CLI connect as aass_app: it owns the schema (so it can
-- run migrations) but is NOT a superuser, which means Row-Level Security
-- policies actually apply to it (superusers always bypass RLS).
CREATE ROLE aass_app LOGIN PASSWORD 'aass_app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE;
ALTER DATABASE aass OWNER TO aass_app;
ALTER SCHEMA public OWNER TO aass_app;
GRANT ALL ON SCHEMA public TO aass_app;
