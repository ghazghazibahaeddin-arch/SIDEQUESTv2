-- SIDEQUEST NETWORK — Migration 0023: Tenant Context & Security Hardening (Prompt 1/3)
-- Additive, idempotent, forward-only migration. Does NOT modify previously published migrations (0001–0022).
--
-- Fixes:
-- 1) Hardens public.is_sq_org_resource_reader(p_org_id integer, p_user_id integer) so authenticated
--    PostgREST callers cannot probe another user's organization membership/ownership by passing an
--    arbitrary p_user_id. Preserves function name and SET search_path = public for existing callers
--    and /api/health/dependencies verification.
-- 2) Adds zero-argument-user self-scoped helper public.is_sq_org_resource_reader_self(p_org_id integer)
--    and re-points RLS SELECT policies on resources, resource_releases, compatibility_tests, and
--    resource_benchmarks to use it.
-- 3) Re-asserts strict revocations on rate_limit_counters / consume_rate_limit / webhook_deliveries.
-- 4) Adds a NOT VALID CHECK constraint on public.organizations.type officially permitting 'asset_studio'
--    alongside the other 5 allowed types, without breaking any legacy rows before manual validation.
-- 5) Adds tenant-scoping indexes for organizations/memberships/subscriptions lookups.
--
-- ROLLBACK SQL (run manually ONLY if rolling back 0023):
--   DROP POLICY IF EXISTS resources_public_read ON public.resources;
--   DROP POLICY IF EXISTS resource_releases_public_read ON public.resource_releases;
--   DROP POLICY IF EXISTS compatibility_tests_public_read ON public.compatibility_tests;
--   DROP POLICY IF EXISTS resource_benchmarks_public_read ON public.resource_benchmarks;
--   -- Re-apply the 4 policies and original is_sq_org_resource_reader body from 0022_security_hardening.sql
--   DROP FUNCTION IF EXISTS public.is_sq_org_resource_reader_self(integer);
--   ALTER TABLE public.organizations DROP CONSTRAINT IF EXISTS chk_organizations_allowed_type;
--   DROP INDEX IF EXISTS public.idx_billing_subscriptions_workspace_status;
--   DROP INDEX IF EXISTS public.idx_organization_members_user_org;

-- 1. Harden public.is_sq_org_resource_reader(p_org_id, p_user_id) against arbitrary user probing
CREATE OR REPLACE FUNCTION public.is_sq_org_resource_reader(p_org_id integer, p_user_id integer)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    -- Enforce caller self-check for non-service roles (PostgREST / authenticated JWT)
    WHEN p_org_id IS NULL OR p_user_id IS NULL THEN false
    WHEN COALESCE(current_setting('role', true), '') NOT IN ('service_role', 'postgres')
      AND (public.current_sq_user_id() IS NULL OR p_user_id <> public.current_sq_user_id())
      THEN false
    ELSE (
      EXISTS (
        SELECT 1
        FROM public.organizations o
        WHERE o.id = p_org_id
          AND o.owner_id = p_user_id
      )
      OR EXISTS (
        SELECT 1
        FROM public.organization_members om
        WHERE om.organization_id = p_org_id
          AND om.user_id = p_user_id
          AND LOWER(COALESCE(om.role, '')) NOT IN ('viewer', 'readonly', 'read_only', 'guest', 'member')
      )
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.is_sq_org_resource_reader(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_sq_org_resource_reader(integer, integer) TO authenticated, service_role;

-- 2. Add self-scoped helper that binds strictly to public.current_sq_user_id()
CREATE OR REPLACE FUNCTION public.is_sq_org_resource_reader_self(p_org_id integer)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_org_id IS NULL OR public.current_sq_user_id() IS NULL THEN false
    ELSE public.is_sq_org_resource_reader(p_org_id, public.current_sq_user_id())
  END;
$$;

REVOKE ALL ON FUNCTION public.is_sq_org_resource_reader_self(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_sq_org_resource_reader_self(integer) TO authenticated, service_role;

-- Re-point resource RLS policies to public.is_sq_org_resource_reader_self(organization_id)
DROP POLICY IF EXISTS resources_public_read ON public.resources;
CREATE POLICY resources_public_read ON public.resources
  FOR SELECT TO anon, authenticated
  USING (
    visibility = 'public'
    OR developer_id = public.current_sq_user_id()
    OR (
      organization_id IS NOT NULL
      AND public.is_sq_org_resource_reader_self(organization_id)
    )
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS resource_releases_public_read ON public.resource_releases;
CREATE POLICY resource_releases_public_read ON public.resource_releases
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.resources r
      WHERE r.id = resource_releases.resource_id
        AND (
          r.visibility = 'public'
          OR r.developer_id = public.current_sq_user_id()
          OR (
            r.organization_id IS NOT NULL
            AND public.is_sq_org_resource_reader_self(r.organization_id)
          )
        )
    )
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS compatibility_tests_public_read ON public.compatibility_tests;
CREATE POLICY compatibility_tests_public_read ON public.compatibility_tests
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.resources r
      WHERE r.id = compatibility_tests.resource_id
        AND (
          r.visibility = 'public'
          OR r.developer_id = public.current_sq_user_id()
          OR (
            r.organization_id IS NOT NULL
            AND public.is_sq_org_resource_reader_self(r.organization_id)
          )
        )
    )
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS resource_benchmarks_public_read ON public.resource_benchmarks;
CREATE POLICY resource_benchmarks_public_read ON public.resource_benchmarks
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.resources r
      WHERE r.id = resource_benchmarks.resource_id
        AND (
          r.visibility = 'public'
          OR r.developer_id = public.current_sq_user_id()
          OR (
            r.organization_id IS NOT NULL
            AND public.is_sq_org_resource_reader_self(r.organization_id)
          )
        )
    )
    OR public.is_sq_staff()
  );

-- 3. Re-assert server-only revocations for rate limiting & webhook delivery deduplication
DO $$
BEGIN
  IF to_regclass('public.rate_limit_counters') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.rate_limit_counters FROM PUBLIC, anon, authenticated;
  END IF;
  IF to_regclass('public.webhook_deliveries') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.webhook_deliveries FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

DO $$
BEGIN
  IF to_regprocedure('public.consume_rate_limit(text,text,text,text,integer,bigint)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.consume_rate_limit(text, text, text, text, integer, bigint) FROM PUBLIC, anon, authenticated;
  END IF;
  IF to_regprocedure('public.cleanup_expired_rate_limit_counters()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.cleanup_expired_rate_limit_counters() FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

-- 4. Officially allow 'asset_studio' on public.organizations.type (additive NOT VALID constraint)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_organizations_allowed_type'
      AND conrelid = 'public.organizations'::regclass
  ) THEN
    ALTER TABLE public.organizations
      ADD CONSTRAINT chk_organizations_allowed_type
      CHECK (
        type IN (
          'server_network',
          'dev_studio',
          'asset_studio',
          'creator_team',
          'managed_provider',
          'community_org'
        )
      ) NOT VALID;
  END IF;
END $$;

-- 5. Supporting tenant-scoping indexes (safe IF NOT EXISTS)
CREATE INDEX IF NOT EXISTS idx_billing_subscriptions_workspace_status
  ON public.billing_subscriptions (workspace_type, workspace_id, status);

CREATE INDEX IF NOT EXISTS idx_organization_members_user_org
  ON public.organization_members (user_id, organization_id);
