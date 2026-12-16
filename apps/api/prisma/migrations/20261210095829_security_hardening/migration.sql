-- AlterEnum
ALTER TYPE "TokenPurpose" ADD VALUE 'ACCOUNT_CLAIM';

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lockedUntil" TIMESTAMP(3),
ADD COLUMN     "passwordChangedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "CustomerToken" ADD COLUMN     "payload" JSONB;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "lookupFailures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lookupLockedUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "StaffUser" ADD COLUMN     "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lockedUntil" TIMESTAMP(3),
ADD COLUMN     "passwordChangedAt" TIMESTAMP(3);

-- ─── Row Level Security ───────────────────────────────────────────────────────
-- Hosted Postgres such as Supabase exposes the public schema through an auto-generated REST API
-- (roles anon / authenticated, the anon key is public). Enabling RLS without policies denies those
-- roles everything. The API connects as the table owner (or a BYPASSRLS role) and is unaffected.
-- Every future table must also enable RLS (enforced by test/security.e2e.spec.ts).
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

-- Strip any grants the hosting platform gave its API roles (no-op on plain PostgreSQL).
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- ─── Least-privilege application role (optional) ─────────────────────────────
-- When a separate runtime role "b2b_app" exists (created by infra/postgres/prod-init.sh on the VPS),
-- it may read/write data but never alter the audit trail (BR-10: append-only).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'b2b_app') THEN
    GRANT USAGE ON SCHEMA public TO b2b_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO b2b_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO b2b_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON "AuditLog", "StatusHistory" FROM b2b_app;
    REVOKE ALL ON "_prisma_migrations" FROM b2b_app;
  END IF;
END $$;
