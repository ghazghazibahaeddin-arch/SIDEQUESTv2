-- SIDEQUEST NETWORK — Migration 0012: Simplified 7-Plan Whop Billing System
-- Additive & idempotent migration for Staging first. DO NOT run on Production without explicit approval + backup.
-- Requires Migration 0011_security_admin_billing_quotas.sql to be applied first.

-- 1. Link Whop customer/user ID on public.users (nullable, unique when set)
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS whop_user_id text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_whop_user_id
  ON public.users (whop_user_id)
  WHERE whop_user_id IS NOT NULL;

-- 2. Enforce 7-plan IDs on billing_catalog_items & billing_subscriptions
DO $$
BEGIN
  -- Relax/replace legacy tier CHECK on billing_catalog_items
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'billing_catalog_items_tier_check') THEN
    ALTER TABLE public.billing_catalog_items DROP CONSTRAINT billing_catalog_items_tier_check;
  END IF;
  ALTER TABLE public.billing_catalog_items
    ADD CONSTRAINT billing_catalog_items_tier_check
    CHECK (tier IN ('free', 'player_plus', 'creator', 'community', 'developer', 'server', 'business', 'starter', 'pro'));

  -- Relax/replace legacy tier CHECK on billing_subscriptions
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'billing_subscriptions_tier_check') THEN
    ALTER TABLE public.billing_subscriptions DROP CONSTRAINT billing_subscriptions_tier_check;
  END IF;
  ALTER TABLE public.billing_subscriptions
    ADD CONSTRAINT billing_subscriptions_tier_check
    CHECK (tier IN ('free', 'player_plus', 'creator', 'community', 'developer', 'server', 'business', 'starter', 'pro'));
END $$;

-- 3. Default provider to Whop on new rows
ALTER TABLE public.billing_subscriptions ALTER COLUMN provider SET DEFAULT 'whop';
ALTER TABLE public.billing_orders ALTER COLUMN provider SET DEFAULT 'whop';

-- 4. One PRIMARY subscription per workspace (non-negotiable rule)
DROP INDEX IF EXISTS public.uq_billing_sub_workspace;
CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_sub_workspace_primary
  ON public.billing_subscriptions (workspace_type, workspace_id);

-- 5. Disable top-ups & negative quota consumption at DB constraint level
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usage_ledger_delta_positive') THEN
    ALTER TABLE public.usage_ledger
      ADD CONSTRAINT usage_ledger_delta_positive CHECK (delta > 0);
  END IF;
END $$;

-- 6. Seed ONLY the 7 approved launch plans in billing_catalog_items (USD cents, provisional quotas)
DELETE FROM public.billing_catalog_items
WHERE price_id NOT IN ('free', 'player_plus', 'creator', 'community', 'developer', 'server', 'business');

INSERT INTO public.billing_catalog_items (
  price_id, user_type, tier, price_version, amount_minor, currency, billing_interval, is_per_seat, workspace_scope, quotas_json, active
) VALUES
  ('free', 'all', 'free', 2, 0, 'USD', 'month', false, 'personal',
    '{"servers":1,"resources":1,"releases":3,"downloads":50,"team_seats":1,"storage_bytes":104857600,"asset_projects":1,"campaigns":1,"obs_sessions":3,"communities":1,"community_members":50,"community_events":2,"tickets":5,"managed_ops":0,"api_calls":1000}'::jsonb, true),
  ('player_plus', 'Player', 'player_plus', 2, 299, 'USD', 'month', false, 'personal',
    '{"servers":1,"resources":2,"releases":6,"downloads":300,"team_seats":1,"storage_bytes":1073741824,"asset_projects":1,"campaigns":2,"obs_sessions":5,"communities":1,"community_members":100,"community_events":3,"tickets":30,"managed_ops":0,"api_calls":5000}'::jsonb, true),
  ('creator', 'Creator,Streamer', 'creator', 2, 900, 'USD', 'month', false, 'personal',
    '{"servers":1,"resources":2,"releases":10,"downloads":500,"team_seats":2,"storage_bytes":5368709120,"asset_projects":2,"campaigns":15,"obs_sessions":60,"communities":1,"community_members":250,"community_events":10,"tickets":50,"managed_ops":0,"api_calls":25000}'::jsonb, true),
  ('community', 'Community Owner,Community Moderator', 'community', 2, 1500, 'USD', 'month', false, 'community',
    '{"servers":2,"resources":2,"releases":10,"downloads":500,"team_seats":8,"storage_bytes":5368709120,"asset_projects":2,"campaigns":10,"obs_sessions":20,"communities":3,"community_members":1000,"community_events":40,"tickets":200,"managed_ops":0,"api_calls":40000}'::jsonb, true),
  ('developer', 'Developer,Developer Team Member,3D Artist,Asset Team Member', 'developer', 2, 1900, 'USD', 'month', false, 'organization',
    '{"servers":2,"resources":20,"releases":150,"downloads":5000,"team_seats":6,"storage_bytes":16106127360,"asset_projects":20,"campaigns":10,"obs_sessions":15,"communities":1,"community_members":250,"community_events":10,"tickets":150,"managed_ops":10,"api_calls":75000}'::jsonb, true),
  ('server', 'Server Owner,Server Staff,Server Administrator', 'server', 2, 2900, 'USD', 'month', false, 'server',
    '{"servers":5,"resources":15,"releases":100,"downloads":5000,"team_seats":12,"storage_bytes":21474836480,"asset_projects":10,"campaigns":15,"obs_sessions":30,"communities":2,"community_members":1000,"community_events":30,"tickets":400,"managed_ops":50,"api_calls":100000}'::jsonb, true),
  ('business', 'Managed Provider,Provider Support Agent,Enterprise Organization Owner', 'business', 2, 9900, 'USD', 'month', false, 'organization',
    '{"servers":25,"resources":100,"releases":500,"downloads":25000,"team_seats":30,"storage_bytes":107374182400,"asset_projects":100,"campaigns":50,"obs_sessions":150,"communities":10,"community_members":5000,"community_events":150,"tickets":2000,"managed_ops":500,"api_calls":500000}'::jsonb, true)
ON CONFLICT (price_id) DO UPDATE SET
  user_type = EXCLUDED.user_type,
  tier = EXCLUDED.tier,
  price_version = EXCLUDED.price_version,
  amount_minor = EXCLUDED.amount_minor,
  currency = EXCLUDED.currency,
  billing_interval = EXCLUDED.billing_interval,
  is_per_seat = EXCLUDED.is_per_seat,
  workspace_scope = EXCLUDED.workspace_scope,
  quotas_json = EXCLUDED.quotas_json,
  active = EXCLUDED.active,
  updated_at = now();

-- Rollback reference (manual only):
-- ALTER TABLE public.usage_ledger DROP CONSTRAINT IF EXISTS usage_ledger_delta_positive;
-- DROP INDEX IF EXISTS public.uq_billing_sub_workspace_primary;
-- DROP INDEX IF EXISTS public.uq_users_whop_user_id;
-- ALTER TABLE public.users DROP COLUMN IF EXISTS whop_user_id;
