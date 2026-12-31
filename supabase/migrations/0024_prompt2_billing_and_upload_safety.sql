-- ============================================================================
-- Migration 0024: Prompt 2 & 3 Hardening (Billing Pending Dedup, Webhook
-- Lease Generation Fencing, OBS Session Telemetry Counters & UUID)
-- Additive & forward-only; never modifies migrations 0001..0023.
-- ============================================================================

-- 1. Item #25: Prevent duplicate pending standalone developer bundle orders per buyer+bundle
CREATE UNIQUE INDEX IF NOT EXISTS ux_dev_orders_pending_buyer_product
  ON public.dev_product_orders (buyer_user_id, product_id)
  WHERE status = 'pending';

-- 2. Item #26: Prevent two competing pending SaaS plan checkouts for the same workspace
CREATE UNIQUE INDEX IF NOT EXISTS ux_billing_orders_pending_workspace_any_plan
  ON public.billing_orders (workspace_type, workspace_id)
  WHERE status = 'pending';

-- 3. Item #24: Lease fencing generation counter on billing webhook events
ALTER TABLE public.billing_webhook_events
  ADD COLUMN IF NOT EXISTS lease_generation integer NOT NULL DEFAULT 1;

-- 4. Item #29 & #41: OBS session UUID + exact cumulative sample counters for true session averages
ALTER TABLE public.obs_stream_sessions
  ADD COLUMN IF NOT EXISTS session_uuid text,
  ADD COLUMN IF NOT EXISTS fps_sample_sum double precision NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fps_sample_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS bitrate_sample_sum bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS bitrate_sample_count integer NOT NULL DEFAULT 0;

-- 5. Item #78: Separate FIXLOOP watchers from affected-user issue votes
CREATE TABLE IF NOT EXISTS public.issue_watchers (
  id serial PRIMARY KEY,
  issue_id integer NOT NULL REFERENCES public.issues(id) ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  UNIQUE (issue_id, user_id)
);
ALTER TABLE public.issue_watchers ENABLE ROW LEVEL SECURITY;

-- 6. Item #64: Lease fencing on Twitch EventSub webhook events
ALTER TABLE public.twitch_eventsub_events
  ADD COLUMN IF NOT EXISTS lease_owner text,
  ADD COLUMN IF NOT EXISTS lease_generation integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz;

-- ----------------------------------------------------------------------------
-- ROLLBACK SQL (manual emergency revert reference — do not run automatically):
-- DROP INDEX IF EXISTS public.ux_dev_orders_pending_buyer_product;
-- DROP INDEX IF EXISTS public.ux_billing_orders_pending_workspace_any_plan;
-- ALTER TABLE public.billing_webhook_events DROP COLUMN IF EXISTS lease_generation;
-- ALTER TABLE public.obs_stream_sessions
--   DROP COLUMN IF EXISTS session_uuid,
--   DROP COLUMN IF EXISTS fps_sample_sum,
--   DROP COLUMN IF EXISTS fps_sample_count,
--   DROP COLUMN IF EXISTS bitrate_sample_sum,
--   DROP COLUMN IF EXISTS bitrate_sample_count;
-- DROP TABLE IF EXISTS public.issue_watchers;
-- ALTER TABLE public.twitch_eventsub_events
--   DROP COLUMN IF EXISTS lease_owner,
--   DROP COLUMN IF EXISTS lease_generation,
--   DROP COLUMN IF EXISTS lease_expires_at;
-- ----------------------------------------------------------------------------
