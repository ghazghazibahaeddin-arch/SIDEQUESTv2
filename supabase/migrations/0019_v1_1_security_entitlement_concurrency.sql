-- SIDEQUEST NETWORK — Migration 0019: V1.1 Security, RLS, Entitlement & Concurrency Hardening
-- Requires migrations 0001 through 0018 applied in order.
-- Safe to run repeatedly (idempotent DDL where supported by PostgreSQL 15+).
--
-- ============================================================================
-- PREFLIGHT AUDIT QUERIES (run manually on staging BEFORE applying):
-- ============================================================================
--   SELECT connection_id, count(*) FROM public.obs_stream_sessions WHERE status = 'live' GROUP BY 1 HAVING count(*) > 1;
--   SELECT user_id, count(*) FROM public.obs_overlay_presets WHERE is_active = true GROUP BY 1 HAVING count(*) > 1;
--   SELECT asset_project_id, count(*) FROM public.blender_asset_versions WHERE is_current = true GROUP BY 1 HAVING count(*) > 1;
--   SELECT community_id, user_id, count(*) FROM public.community_members GROUP BY 1, 2 HAVING count(*) > 1;
--   SELECT id, name, visibility FROM public.resources WHERE visibility NOT IN ('public', 'private', 'paid');
--   SELECT id, name, visibility FROM public.communities WHERE visibility NOT IN ('public', 'invite_only', 'private');
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Harden SECURITY DEFINER identity/role helpers (active accounts + search_path)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_sq_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE (u.supabase_user_id = auth.uid() OR u.uid = auth.uid()::text)
      AND u.account_status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.current_sq_user_id()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id
  FROM public.users u
  WHERE (u.supabase_user_id = auth.uid() OR u.uid = auth.uid()::text)
    AND u.account_status = 'active'
  ORDER BY (u.supabase_user_id = auth.uid()) DESC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_sq_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE (u.supabase_user_id = auth.uid() OR u.uid = auth.uid()::text)
      AND u.account_status = 'active'
      AND (
        u.roles ? 'SIDEQUEST Administrator'
        OR u.roles ? 'SIDEQUEST Moderator'
      )
  );
$$;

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
    WHERE (u.supabase_user_id = auth.uid() OR u.uid = auth.uid()::text)
      AND u.account_status = 'active'
      AND (u.roles ? 'SIDEQUEST Administrator')
  );
$$;

REVOKE ALL ON FUNCTION public.is_sq_active_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_sq_active_user() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.current_sq_user_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_sq_user_id() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_sq_staff() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_sq_staff() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_sq_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_sq_admin() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Block self-escalation on public.users via direct PostgREST authenticated updates
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_user_privilege_self_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Trusted backend connections (postgres / service_role) are unrestricted
  IF current_setting('role', true) IN ('service_role', 'postgres', 'none', '') THEN
    RETURN NEW;
  END IF;

  IF NOT public.is_sq_admin() THEN
    IF NEW.roles IS DISTINCT FROM OLD.roles
       OR NEW.account_status IS DISTINCT FROM OLD.account_status
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.supabase_user_id IS DISTINCT FROM OLD.supabase_user_id
       OR NEW.uid IS DISTINCT FROM OLD.uid THEN
      RAISE EXCEPTION 'Forbidden: cannot modify privileged user columns directly';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_prevent_privilege_escalation ON public.users;
CREATE TRIGGER trg_users_prevent_privilege_escalation
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_user_privilege_self_escalation();

DROP POLICY IF EXISTS users_update_self ON public.users;
CREATE POLICY users_update_self ON public.users
  FOR UPDATE TO authenticated
  USING (id = public.current_sq_user_id() AND public.is_sq_active_user())
  WITH CHECK (id = public.current_sq_user_id() AND public.is_sq_active_user());

-- ---------------------------------------------------------------------------
-- 3. Replace unsafe USING (true) RLS policies with fail-closed scoped policies
-- ---------------------------------------------------------------------------
-- resources: public catalog only, or owner/org-member/staff
DROP POLICY IF EXISTS resources_public_read ON public.resources;
CREATE POLICY resources_public_read ON public.resources
  FOR SELECT TO anon, authenticated
  USING (
    visibility = 'public'
    OR developer_id = public.current_sq_user_id()
    OR (organization_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = resources.organization_id
        AND om.user_id = public.current_sq_user_id()
    ))
    OR public.is_sq_staff()
  );

-- resource_releases: inherit visibility from parent resource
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
          OR (r.organization_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.organization_members om
            WHERE om.organization_id = r.organization_id
              AND om.user_id = public.current_sq_user_id()
          ))
        )
    )
    OR public.is_sq_staff()
  );

-- compatibility_tests: inherit visibility from parent resource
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
          OR (r.organization_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.organization_members om
            WHERE om.organization_id = r.organization_id
              AND om.user_id = public.current_sq_user_id()
          ))
        )
    )
    OR public.is_sq_staff()
  );

-- resource_benchmarks: inherit visibility from parent resource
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
          OR (r.organization_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.organization_members om
            WHERE om.organization_id = r.organization_id
              AND om.user_id = public.current_sq_user_id()
          ))
        )
    )
    OR public.is_sq_staff()
  );

-- server_resources: strictly require public_diagnostics_opt_in = true OR owner/org-member/staff
DROP POLICY IF EXISTS server_resources_public_read ON public.server_resources;
CREATE POLICY server_resources_public_read ON public.server_resources
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = server_resources.server_id
        AND (
          (s.public_status_enabled = true AND s.public_diagnostics_opt_in = true)
          OR s.owner_id = public.current_sq_user_id()
          OR (s.organization_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.organization_members om
            WHERE om.organization_id = s.organization_id
              AND om.user_id = public.current_sq_user_id()
          ))
        )
    )
    OR public.is_sq_staff()
  );

-- incident_clusters: only public clusters or server owners/staff
DROP POLICY IF EXISTS incident_clusters_read ON public.incident_clusters;
CREATE POLICY incident_clusters_read ON public.incident_clusters
  FOR SELECT TO anon, authenticated
  USING (
    is_public = true
    OR (server_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = incident_clusters.server_id
        AND (
          s.owner_id = public.current_sq_user_id()
          OR (s.organization_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.organization_members om
            WHERE om.organization_id = s.organization_id
              AND om.user_id = public.current_sq_user_id()
          ))
        )
    ))
    OR public.is_sq_staff()
  );

-- campaigns: active window public only, or creator/staff
DROP POLICY IF EXISTS campaigns_read ON public.campaigns;
CREATE POLICY campaigns_read ON public.campaigns
  FOR SELECT TO anon, authenticated
  USING (
    (status = 'active' AND (start_date IS NULL OR start_date <= NOW()) AND (end_date IS NULL OR end_date >= NOW()))
    OR creator_id = public.current_sq_user_id()
    OR public.is_sq_staff()
  );

-- campaign_submissions: remove anonymous exposure of evidence_url / participant_user_id / notes
DROP POLICY IF EXISTS campaign_submissions_read ON public.campaign_submissions;
CREATE POLICY campaign_submissions_read ON public.campaign_submissions
  FOR SELECT TO authenticated
  USING (
    participant_user_id = public.current_sq_user_id()
    OR EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = campaign_submissions.campaign_id
        AND c.creator_id = public.current_sq_user_id()
    )
    OR public.is_sq_staff()
  );

-- ---------------------------------------------------------------------------
-- 4. One-time signed upload grants table for Blender extension
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.blender_upload_grants (
  nonce text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  asset_project_id integer NOT NULL REFERENCES public.asset_projects(id) ON DELETE CASCADE,
  version text NOT NULL,
  expires_at timestamp NOT NULL,
  consumed_at timestamp NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_blender_upload_grants_expires
  ON public.blender_upload_grants (expires_at);

ALTER TABLE public.blender_upload_grants ENABLE ROW LEVEL SECURITY;
-- Server-only table: intentionally NO anon/authenticated policies (deny PostgREST direct access).

-- ---------------------------------------------------------------------------
-- 5. Idempotency columns & unique indexes for FiveM /sqreport and community events
-- ---------------------------------------------------------------------------
ALTER TABLE public.issues
  ADD COLUMN IF NOT EXISTS client_event_id text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_issues_server_client_event
  ON public.issues (server_id, client_event_id)
  WHERE server_id IS NOT NULL AND client_event_id IS NOT NULL;

ALTER TABLE public.community_events
  ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_community_events_idempotency_key
  ON public.community_events (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 6. Widen webhook/eventsub processing states and add retry attempt counter
-- ---------------------------------------------------------------------------
ALTER TABLE public.billing_webhook_events
  ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0;

ALTER TABLE public.billing_webhook_events
  DROP CONSTRAINT IF EXISTS billing_webhook_events_processing_status_check;

ALTER TABLE public.billing_webhook_events
  ADD CONSTRAINT billing_webhook_events_processing_status_check
  CHECK (processing_status IN ('received', 'processing', 'processed', 'duplicate', 'ignored', 'failed', 'retryable', 'dead_letter'));

ALTER TABLE public.twitch_eventsub_events
  DROP CONSTRAINT IF EXISTS twitch_eventsub_events_status_check;

ALTER TABLE public.twitch_eventsub_events
  ADD CONSTRAINT twitch_eventsub_events_status_check
  CHECK (status IN ('received', 'processing', 'processed', 'failed', 'revoked'));

-- ---------------------------------------------------------------------------
-- 7. Dedupe existing rows (keep newest) and enforce partial unique concurrency guards
-- ---------------------------------------------------------------------------
-- 7a. OBS: at most one 'live' session per connection
WITH ranked_obs_live AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY connection_id ORDER BY started_at DESC, id DESC) AS rn
  FROM public.obs_stream_sessions
  WHERE status = 'live'
)
UPDATE public.obs_stream_sessions s
SET status = 'ended', ended_at = COALESCE(s.ended_at, NOW()), updated_at = NOW()
FROM ranked_obs_live r
WHERE s.id = r.id AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_obs_stream_sessions_one_live
  ON public.obs_stream_sessions (connection_id)
  WHERE status = 'live';

-- 7b. OBS: at most one active overlay preset per user
WITH ranked_obs_presets AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY updated_at DESC, id DESC) AS rn
  FROM public.obs_overlay_presets
  WHERE is_active = true
)
UPDATE public.obs_overlay_presets p
SET is_active = false, updated_at = NOW()
FROM ranked_obs_presets r
WHERE p.id = r.id AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_obs_overlay_presets_one_active
  ON public.obs_overlay_presets (user_id)
  WHERE is_active = true;

-- 7c. Blender: at most one current asset version per project
WITH ranked_blender_versions AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY asset_project_id ORDER BY created_at DESC, id DESC) AS rn
  FROM public.blender_asset_versions
  WHERE is_current = true
)
UPDATE public.blender_asset_versions v
SET is_current = false
FROM ranked_blender_versions r
WHERE v.id = r.id AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_blender_asset_versions_one_current
  ON public.blender_asset_versions (asset_project_id)
  WHERE is_current = true;

-- 7d. Communities: dedupe duplicate memberships and recompute authoritative member_count
WITH ranked_comm_members AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY community_id, user_id ORDER BY id ASC) AS rn
  FROM public.community_members
)
DELETE FROM public.community_members cm
USING ranked_comm_members r
WHERE cm.id = r.id AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_community_members_unique
  ON public.community_members (community_id, user_id);

UPDATE public.communities c
SET member_count = COALESCE(sub.cnt, 0)
FROM (
  SELECT community_id, COUNT(*)::int AS cnt
  FROM public.community_members
  WHERE status = 'active'
  GROUP BY community_id
) sub
WHERE c.id = sub.community_id;

UPDATE public.communities c
SET member_count = 0
WHERE NOT EXISTS (
  SELECT 1 FROM public.community_members cm
  WHERE cm.community_id = c.id AND cm.status = 'active'
);

COMMIT;

-- ============================================================================
-- ROLLBACK NOTES (execute carefully in maintenance window only if reverting):
-- ============================================================================
--   DROP INDEX IF EXISTS public.uq_community_members_unique;
--   DROP INDEX IF EXISTS public.uq_blender_asset_versions_one_current;
--   DROP INDEX IF EXISTS public.uq_obs_overlay_presets_one_active;
--   DROP INDEX IF EXISTS public.uq_obs_stream_sessions_one_live;
--   DROP INDEX IF EXISTS public.uq_community_events_idempotency_key;
--   DROP INDEX IF EXISTS public.uq_issues_server_client_event;
--   DROP TABLE IF EXISTS public.blender_upload_grants;
--   DROP TRIGGER IF EXISTS trg_users_prevent_privilege_escalation ON public.users;
--   DROP FUNCTION IF EXISTS public.prevent_user_privilege_self_escalation();
--   DROP FUNCTION IF EXISTS public.is_sq_active_user();
--   -- Do NOT re-introduce USING (true) policies on private/paid tables.
-- ============================================================================
