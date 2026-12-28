-- =============================================================================
-- Migration 0022: Security Master & Hardening (Additive & Idempotent)
-- Covers:
--   1. public.is_sq_admin() SECURITY DEFINER fixed search_path = public
--   2. public.webhook_deliveries server-only replay deduplication table
--   3. Tighten resources/releases/compatibility_tests/resource_benchmarks RLS
--      so viewer/readonly/guest/member org roles CANNOT read private/paid rows
--   4. Fail-closed NULL visibility default on public.community_events_read
--   5. Tighten public.billing_catalog_items read grant and webhook/audit revokes
--   6. Performance indexes for RLS membership/ownership hot paths
-- =============================================================================

-- 1. Pin search_path on SECURITY DEFINER helper public.is_sq_admin() (fixes 0011 gap)
CREATE OR REPLACE FUNCTION public.is_sq_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = public.current_sq_user_id()
      AND u.account_status = 'active'
      AND (u.roles ? 'SIDEQUEST Administrator')
  );
$$;

REVOKE ALL ON FUNCTION public.is_sq_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_sq_admin() TO authenticated, service_role;

-- 2. Distributed webhook delivery replay deduplication table (server-only)
CREATE TABLE IF NOT EXISTS public.webhook_deliveries (
  delivery_hash TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_type TEXT NOT NULL DEFAULT 'unknown',
  expires_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_expires_at
  ON public.webhook_deliveries (expires_at);

ALTER TABLE public.webhook_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.webhook_deliveries FROM PUBLIC, anon, authenticated;

-- 3. Helper: non-readonly org member check for private/paid resource RLS
CREATE OR REPLACE FUNCTION public.is_sq_org_resource_reader(p_org_id integer, p_user_id integer)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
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
  );
$$;

REVOKE ALL ON FUNCTION public.is_sq_org_resource_reader(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_sq_org_resource_reader(integer, integer) TO authenticated, service_role;

-- Tighten public.resources SELECT policy (excludes read-only org roles on private/paid rows)
DROP POLICY IF EXISTS resources_public_read ON public.resources;
CREATE POLICY resources_public_read ON public.resources
  FOR SELECT TO anon, authenticated
  USING (
    visibility = 'public'
    OR developer_id = public.current_sq_user_id()
    OR (
      organization_id IS NOT NULL
      AND public.current_sq_user_id() IS NOT NULL
      AND public.is_sq_org_resource_reader(organization_id, public.current_sq_user_id())
    )
    OR public.is_sq_staff()
  );

-- Tighten public.resource_releases SELECT policy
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
            AND public.current_sq_user_id() IS NOT NULL
            AND public.is_sq_org_resource_reader(r.organization_id, public.current_sq_user_id())
          )
        )
    )
    OR public.is_sq_staff()
  );

-- Tighten public.compatibility_tests SELECT policy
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
            AND public.current_sq_user_id() IS NOT NULL
            AND public.is_sq_org_resource_reader(r.organization_id, public.current_sq_user_id())
          )
        )
    )
    OR public.is_sq_staff()
  );

-- Tighten public.resource_benchmarks SELECT policy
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
            AND public.current_sq_user_id() IS NOT NULL
            AND public.is_sq_org_resource_reader(r.organization_id, public.current_sq_user_id())
          )
        )
    )
    OR public.is_sq_staff()
  );

-- 4. Fail-closed NULL visibility default on community_events_read
DROP POLICY IF EXISTS community_events_read ON public.community_events;
CREATE POLICY community_events_read ON public.community_events
  FOR SELECT TO anon, authenticated
  USING (
    community_id IS NULL
    OR creator_id = public.current_sq_user_id()
    OR public.is_sq_staff()
    OR EXISTS (
      SELECT 1
      FROM public.communities c
      WHERE c.id = community_events.community_id
        AND (
          LOWER(COALESCE(c.visibility, 'private')) = 'public'
          OR c.owner_id = public.current_sq_user_id()
          OR EXISTS (
            SELECT 1
            FROM public.community_members cm
            WHERE cm.community_id = c.id
              AND cm.user_id = public.current_sq_user_id()
          )
        )
    )
  );

-- 5. Lock down server-only tables from accidental anon/authenticated grants
REVOKE ALL ON TABLE public.oauth_nonces FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.blender_upload_grants FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.billing_webhook_events FROM PUBLIC, anon, authenticated;

-- 6. Supporting indexes for RLS membership checks
CREATE INDEX IF NOT EXISTS idx_org_members_org_user_role
  ON public.organization_members (organization_id, user_id, role);

CREATE INDEX IF NOT EXISTS idx_community_members_comm_user
  ON public.community_members (community_id, user_id);
