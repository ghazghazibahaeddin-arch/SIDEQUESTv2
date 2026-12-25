-- SIDEQUEST NETWORK — Complete Player Pass & Managed Hosting Migration (0008)
-- Adds granular Player Pass privacy controls, Managed Hosting Provider capabilities,
-- Hosting Plans, Client Portal tenancy (client_user_id), persistent server health/backup state,
-- and persistent Managed Operation execution logs with full RLS.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS player_pass_privacy jsonb DEFAULT '{"showBio":true,"showRoles":true,"showOAuthAccounts":true,"showPortfolioLinks":true,"showCommunities":true,"showCredentials":true,"showContributionLedger":true,"showProjectsAndAssets":true}'::jsonb NOT NULL;

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS hosting_capabilities jsonb DEFAULT '{"regions":[],"slaTarget":"","supportHours":"","websiteUrl":""}'::jsonb NOT NULL;

ALTER TABLE public.managed_clients
  ADD COLUMN IF NOT EXISTS client_user_id integer REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS plan_id integer,
  ADD COLUMN IF NOT EXISTS health_status text DEFAULT 'unknown' NOT NULL,
  ADD COLUMN IF NOT EXISTS last_health_at timestamp,
  ADD COLUMN IF NOT EXISTS last_backup_at timestamp,
  ADD COLUMN IF NOT EXISTS last_backup_status text DEFAULT '' NOT NULL,
  ADD COLUMN IF NOT EXISTS maintenance_banner text DEFAULT '' NOT NULL;

CREATE TABLE IF NOT EXISTS public.managed_hosting_plans (
  id serial PRIMARY KEY,
  provider_org_id integer REFERENCES public.organizations(id) ON DELETE CASCADE,
  owner_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  tier text DEFAULT 'pro' NOT NULL,
  cpu_spec text DEFAULT '4 vCPU' NOT NULL,
  ram_gb integer DEFAULT 16 NOT NULL,
  storage_gb integer DEFAULT 120 NOT NULL,
  backup_frequency text DEFAULT 'Daily 04:00 UTC' NOT NULL,
  monthly_label text DEFAULT 'Custom SLA' NOT NULL,
  features jsonb DEFAULT '[]'::jsonb NOT NULL,
  is_active boolean DEFAULT true NOT NULL,
  created_at timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS managed_hosting_plans_owner_idx
  ON public.managed_hosting_plans (owner_id, provider_org_id);

CREATE TABLE IF NOT EXISTS public.managed_operations (
  id serial PRIMARY KEY,
  client_id integer NOT NULL REFERENCES public.managed_clients(id) ON DELETE CASCADE,
  server_id integer REFERENCES public.servers(id) ON DELETE SET NULL,
  requested_by_user_id integer REFERENCES public.users(id) ON DELETE SET NULL,
  operation text NOT NULL,
  delivery_id text DEFAULT '' NOT NULL,
  execution_state text DEFAULT 'queued_local' NOT NULL,
  executed boolean DEFAULT false NOT NULL,
  agent_mode text DEFAULT 'unconfigured' NOT NULL,
  output text DEFAULT '' NOT NULL,
  error_message text DEFAULT '' NOT NULL,
  artifacts jsonb DEFAULT '[]'::jsonb NOT NULL,
  duration_ms integer,
  created_at timestamp DEFAULT now() NOT NULL,
  completed_at timestamp
);

CREATE INDEX IF NOT EXISTS managed_operations_client_idx
  ON public.managed_operations (client_id, created_at DESC);

-- Enable Row Level Security on new tables
ALTER TABLE public.managed_hosting_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.managed_operations ENABLE ROW LEVEL SECURITY;

-- Update managed_clients policy so assigned client_user_id & org members can view their own managed client
DROP POLICY IF EXISTS managed_clients_owner ON public.managed_clients;
CREATE POLICY managed_clients_owner ON public.managed_clients
  FOR ALL TO authenticated
  USING (
    owner_id = public.current_sq_user_id()
    OR client_user_id = public.current_sq_user_id()
    OR (
      provider_org_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.organization_members om
        WHERE om.organization_id = managed_clients.provider_org_id
          AND om.user_id = public.current_sq_user_id()
      )
    )
    OR public.is_sq_staff()
  )
  WITH CHECK (
    owner_id = public.current_sq_user_id()
    OR (
      provider_org_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.organization_members om
        WHERE om.organization_id = managed_clients.provider_org_id
          AND om.user_id = public.current_sq_user_id()
      )
    )
    OR public.is_sq_staff()
  );

-- Hosting plans: public active plans readable for discovery, provider team & owner can mutate
DROP POLICY IF EXISTS managed_hosting_plans_read ON public.managed_hosting_plans;
CREATE POLICY managed_hosting_plans_read ON public.managed_hosting_plans
  FOR SELECT TO anon, authenticated
  USING (is_active = true OR owner_id = public.current_sq_user_id() OR public.is_sq_staff());

DROP POLICY IF EXISTS managed_hosting_plans_write ON public.managed_hosting_plans;
CREATE POLICY managed_hosting_plans_write ON public.managed_hosting_plans
  FOR ALL TO authenticated
  USING (
    owner_id = public.current_sq_user_id()
    OR (
      provider_org_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.organization_members om
        WHERE om.organization_id = managed_hosting_plans.provider_org_id
          AND om.user_id = public.current_sq_user_id()
      )
    )
    OR public.is_sq_staff()
  )
  WITH CHECK (
    owner_id = public.current_sq_user_id()
    OR (
      provider_org_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.organization_members om
        WHERE om.organization_id = managed_hosting_plans.provider_org_id
          AND om.user_id = public.current_sq_user_id()
      )
    )
    OR public.is_sq_staff()
  );

-- Managed operations log: scoped strictly to the tenant provider, assigned client user, or staff
DROP POLICY IF EXISTS managed_operations_scoped ON public.managed_operations;
CREATE POLICY managed_operations_scoped ON public.managed_operations
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.managed_clients mc
      WHERE mc.id = managed_operations.client_id
        AND (
          mc.owner_id = public.current_sq_user_id()
          OR mc.client_user_id = public.current_sq_user_id()
          OR (
            mc.provider_org_id IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM public.organization_members om
              WHERE om.organization_id = mc.provider_org_id
                AND om.user_id = public.current_sq_user_id()
            )
          )
        )
    )
    OR public.is_sq_staff()
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.managed_clients mc
      WHERE mc.id = managed_operations.client_id
        AND (
          mc.owner_id = public.current_sq_user_id()
          OR mc.client_user_id = public.current_sq_user_id()
          OR (
            mc.provider_org_id IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM public.organization_members om
              WHERE om.organization_id = mc.provider_org_id
                AND om.user_id = public.current_sq_user_id()
            )
          )
        )
    )
    OR public.is_sq_staff()
  );

-- Add managed_operations to Realtime publication when present
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'managed_operations'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.managed_operations;
    END IF;
  END IF;
END $$;
