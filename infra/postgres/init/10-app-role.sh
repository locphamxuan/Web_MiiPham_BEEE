#!/bin/sh
# Least-privilege login for the running API ("b2b_app"). The owner account ($POSTGRES_USER) is used only for migrations.
# - Runs automatically on the first start of an empty Postgres volume (docker-entrypoint-initdb.d).
# - Existing database: docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod \
#     exec postgres sh /docker-entrypoint-initdb.d/10-app-role.sh
# b2b_app can read/write rows only: no DDL, no TRUNCATE, cannot rewrite the audit trail or migration history.
# BYPASSRLS is required because every table has RLS enabled without policies (that is what locks out the Supabase Data API).
set -eu
: "${APP_DB_PASSWORD:?APP_DB_PASSWORD is required}"
psql -v ON_ERROR_STOP=1 -v app_password="$APP_DB_PASSWORD" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
SELECT format('CREATE ROLE b2b_app LOGIN BYPASSRLS PASSWORD %L', :'app_password')
  WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'b2b_app') \gexec
SELECT format('ALTER ROLE b2b_app LOGIN BYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', :'app_password') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO b2b_app', current_database()) \gexec
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO b2b_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO b2b_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO b2b_app;
-- Tables created by future migrations (run as the owner) get the same grants.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO b2b_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO b2b_app;
DO $$
BEGIN
  IF to_regclass('public."AuditLog"') IS NOT NULL THEN EXECUTE 'REVOKE UPDATE, DELETE, TRUNCATE ON public."AuditLog" FROM b2b_app'; END IF;
  IF to_regclass('public."StatusHistory"') IS NOT NULL THEN EXECUTE 'REVOKE UPDATE, DELETE, TRUNCATE ON public."StatusHistory" FROM b2b_app'; END IF;
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN EXECUTE 'REVOKE ALL ON public._prisma_migrations FROM b2b_app'; END IF;
END $$;
SQL
echo "b2b_app role ready"
