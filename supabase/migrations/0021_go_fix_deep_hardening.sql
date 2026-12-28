-- =============================================================================
-- Migration 0021: GO FIX Deep Hardening (Additive & Idempotent)
-- Covers:
--   A2: Atomic webhook lease claiming, attempt tracking, backoff, dead-letter
--   A1/A5: Order fulfillment_status, idempotency_key, single pending order per workspace
--   A11: Durable billing_membership_cancellations retry queue
--   A14: workspace_upgrade_requests owner approval workflow
--   B1: Encrypted one-time reveal columns on dev_product_licenses
--   E2: Durable account_deletion_jobs state tracking
-- =============================================================================

-- A2: Webhook lease & retry columns
ALTER TABLE public.billing_webhook_events
  ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lease_owner TEXT,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error_code TEXT;

CREATE INDEX IF NOT EXISTS idx_billing_webhook_events_retry
  ON public.billing_webhook_events (processing_status, next_retry_at, lease_expires_at);

-- A1 / A5: Order fulfillment state & idempotency protection
ALTER TABLE public.billing_orders
  ADD COLUMN IF NOT EXISTS fulfillment_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_orders_idempotency_key
  ON public.billing_orders (owner_user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_orders_one_pending_ws
  ON public.billing_orders (workspace_type, workspace_id, catalog_price_id)
  WHERE status = 'pending' AND order_type IN ('subscription', 'upgrade');

-- A11: Durable old-membership cancellation retry queue (prevents double billing)
CREATE TABLE IF NOT EXISTS public.billing_membership_cancellations (
  id SERIAL PRIMARY KEY,
  order_id INTEGER REFERENCES public.billing_orders(id),
  subscription_id INTEGER REFERENCES public.billing_subscriptions(id),
  owner_user_id INTEGER NOT NULL REFERENCES public.users(id),
  workspace_type TEXT NOT NULL,
  workspace_id INTEGER NOT NULL,
  old_membership_id TEXT NOT NULL,
  new_membership_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  lease_owner TEXT,
  lease_expires_at TIMESTAMPTZ,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_billing_mem_cancel_due
  ON public.billing_membership_cancellations (status, next_retry_at, lease_expires_at);

ALTER TABLE public.billing_membership_cancellations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.billing_membership_cancellations FROM PUBLIC, anon, authenticated;

-- A14: Seat member workspace upgrade request workflow
CREATE TABLE IF NOT EXISTS public.workspace_upgrade_requests (
  id SERIAL PRIMARY KEY,
  workspace_type TEXT NOT NULL,
  workspace_id INTEGER NOT NULL,
  requester_user_id INTEGER NOT NULL REFERENCES public.users(id),
  owner_user_id INTEGER NOT NULL REFERENCES public.users(id),
  target_plan_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  decided_by_user_id INTEGER REFERENCES public.users(id),
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ws_upgrade_req_owner
  ON public.workspace_upgrade_requests (owner_user_id, status, created_at DESC);

ALTER TABLE public.workspace_upgrade_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.workspace_upgrade_requests FROM PUBLIC, anon, authenticated;

-- B1: Encrypted one-time reveal & rotation versioning for dev product licenses
ALTER TABLE public.dev_product_licenses
  ADD COLUMN IF NOT EXISTS encrypted_key_once TEXT,
  ADD COLUMN IF NOT EXISTS key_delivered_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS key_version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS key_expires_at TIMESTAMPTZ;

-- E2: Durable account deletion state tracking
CREATE TABLE IF NOT EXISTS public.account_deletion_jobs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  supabase_user_id TEXT,
  status TEXT NOT NULL DEFAULT 'requested',
  current_step TEXT NOT NULL DEFAULT 'requested',
  preflight_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_account_deletion_jobs_user
  ON public.account_deletion_jobs (user_id, requested_at DESC);

ALTER TABLE public.account_deletion_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.account_deletion_jobs FROM PUBLIC, anon, authenticated;
