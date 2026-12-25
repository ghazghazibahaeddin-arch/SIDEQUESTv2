-- SIDEQUEST NETWORK — Migration 0011: Security, Platform Admin, Billing & Atomic Quotas
-- Additive & idempotent migration for Staging first. DO NOT run blindly on Production without backup.

-- 1. Account moderation status on public.users
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS account_status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS status_reason text,
  ADD COLUMN IF NOT EXISTS status_updated_at timestamp,
  ADD COLUMN IF NOT EXISTS status_updated_by_user_id integer REFERENCES public.users(id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_account_status_check'
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_account_status_check
      CHECK (account_status IN ('active', 'suspended', 'banned'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_users_account_status ON public.users (account_status);

-- 2. Resource visibility & paid access policy on public.resources
ALTER TABLE public.resources
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'public',
  ADD COLUMN IF NOT EXISTS requires_entitlement boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS price_minor integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS price_currency text NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS plan_tier_required text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'resources_visibility_check'
  ) THEN
    ALTER TABLE public.resources
      ADD CONSTRAINT resources_visibility_check
      CHECK (visibility IN ('public', 'private', 'paid'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'resources_price_minor_non_negative'
  ) THEN
    ALTER TABLE public.resources
      ADD CONSTRAINT resources_price_minor_non_negative
      CHECK (price_minor >= 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_resources_visibility ON public.resources (visibility);

-- 3. Billing Catalog (server-authoritative minor-unit pricing)
CREATE TABLE IF NOT EXISTS public.billing_catalog_items (
  price_id text PRIMARY KEY,
  user_type text NOT NULL,
  tier text NOT NULL CHECK (tier IN ('starter', 'pro', 'business')),
  price_version integer NOT NULL DEFAULT 1,
  amount_minor integer NOT NULL CHECK (amount_minor >= 0),
  currency text NOT NULL DEFAULT 'USD',
  billing_interval text NOT NULL DEFAULT 'month',
  is_per_seat boolean NOT NULL DEFAULT false,
  workspace_scope text NOT NULL CHECK (workspace_scope IN ('personal', 'server', 'organization', 'community', 'provider')),
  quotas_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  active boolean NOT NULL DEFAULT true,
  updated_at timestamp NOT NULL DEFAULT now()
);

-- 4. Billing Subscriptions
CREATE TABLE IF NOT EXISTS public.billing_subscriptions (
  id serial PRIMARY KEY,
  owner_user_id integer NOT NULL REFERENCES public.users(id),
  workspace_type text NOT NULL CHECK (workspace_type IN ('personal', 'organization', 'server', 'community', 'provider')),
  workspace_id integer NOT NULL,
  catalog_price_id text NOT NULL,
  price_version integer NOT NULL DEFAULT 1,
  user_type text NOT NULL,
  tier text NOT NULL CHECK (tier IN ('starter', 'pro', 'business')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'trialing', 'active', 'past_due', 'canceled', 'expired', 'refunded', 'disputed')),
  provider text NOT NULL DEFAULT 'konnect',
  provider_subscription_ref text,
  currency text NOT NULL DEFAULT 'USD',
  amount_minor integer NOT NULL DEFAULT 0 CHECK (amount_minor >= 0),
  billing_interval text NOT NULL DEFAULT 'month',
  seat_count integer NOT NULL DEFAULT 1 CHECK (seat_count >= 1),
  current_period_start timestamp,
  current_period_end timestamp,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  canceled_at timestamp,
  auto_topup_enabled boolean NOT NULL DEFAULT false,
  auto_topup_monthly_cap_minor integer NOT NULL DEFAULT 0 CHECK (auto_topup_monthly_cap_minor >= 0),
  auto_topup_spent_minor integer NOT NULL DEFAULT 0 CHECK (auto_topup_spent_minor >= 0),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_sub_workspace
  ON public.billing_subscriptions (workspace_type, workspace_id, user_type);
CREATE INDEX IF NOT EXISTS idx_billing_sub_owner ON public.billing_subscriptions (owner_user_id);
CREATE INDEX IF NOT EXISTS idx_billing_sub_status ON public.billing_subscriptions (status);

-- 5. Billing Orders
CREATE TABLE IF NOT EXISTS public.billing_orders (
  id serial PRIMARY KEY,
  order_ref text NOT NULL UNIQUE,
  owner_user_id integer NOT NULL REFERENCES public.users(id),
  subscription_id integer REFERENCES public.billing_subscriptions(id),
  workspace_type text NOT NULL CHECK (workspace_type IN ('personal', 'organization', 'server', 'community', 'provider')),
  workspace_id integer NOT NULL,
  order_type text NOT NULL CHECK (order_type IN ('subscription', 'upgrade', 'renewal', 'topup', 'resource_purchase')),
  catalog_price_id text NOT NULL,
  price_version integer NOT NULL DEFAULT 1,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  amount_minor integer NOT NULL CHECK (amount_minor >= 0),
  currency text NOT NULL DEFAULT 'USD',
  provider text NOT NULL DEFAULT 'konnect',
  provider_payment_ref text UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed', 'canceled', 'refunded', 'disputed', 'amount_mismatch', 'currency_mismatch')),
  failure_reason text,
  verified_at timestamp,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_billing_orders_owner ON public.billing_orders (owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_orders_workspace ON public.billing_orders (workspace_type, workspace_id);
CREATE INDEX IF NOT EXISTS idx_billing_orders_status ON public.billing_orders (status);

-- 6. Billing Webhook Events (Idempotency Ledger)
CREATE TABLE IF NOT EXISTS public.billing_webhook_events (
  id serial PRIMARY KEY,
  provider text NOT NULL,
  event_key text NOT NULL UNIQUE,
  payment_ref text,
  event_type text NOT NULL,
  processing_status text NOT NULL DEFAULT 'received' CHECK (processing_status IN ('received', 'processed', 'duplicate', 'ignored', 'failed')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_message text,
  received_at timestamp NOT NULL DEFAULT now(),
  processed_at timestamp
);

CREATE INDEX IF NOT EXISTS idx_billing_webhook_payment_ref ON public.billing_webhook_events (payment_ref);

-- 7. Billing Invoices (Immutable History)
CREATE TABLE IF NOT EXISTS public.billing_invoices (
  id serial PRIMARY KEY,
  invoice_number text NOT NULL UNIQUE,
  order_id integer NOT NULL REFERENCES public.billing_orders(id),
  owner_user_id integer NOT NULL REFERENCES public.users(id),
  workspace_type text NOT NULL,
  workspace_id integer NOT NULL,
  amount_minor integer NOT NULL CHECK (amount_minor >= 0),
  currency text NOT NULL,
  status text NOT NULL CHECK (status IN ('issued', 'paid', 'refunded', 'void', 'disputed')),
  line_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  issued_at timestamp NOT NULL DEFAULT now(),
  paid_at timestamp,
  refunded_at timestamp
);

CREATE INDEX IF NOT EXISTS idx_billing_invoices_owner ON public.billing_invoices (owner_user_id, issued_at DESC);

-- 8. Resource Entitlements (Access Control for private/paid resources)
CREATE TABLE IF NOT EXISTS public.resource_entitlements (
  id serial PRIMARY KEY,
  resource_id integer NOT NULL REFERENCES public.resources(id),
  user_id integer REFERENCES public.users(id),
  organization_id integer REFERENCES public.organizations(id),
  source text NOT NULL CHECK (source IN ('purchase', 'license', 'admin_grant', 'org_member', 'subscription')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'expired')),
  billing_order_id integer REFERENCES public.billing_orders(id),
  granted_by_user_id integer REFERENCES public.users(id),
  reason text DEFAULT '',
  expires_at timestamp,
  revoked_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_resource_entitlements_lookup ON public.resource_entitlements (resource_id, user_id, status);
CREATE INDEX IF NOT EXISTS idx_resource_entitlements_org ON public.resource_entitlements (resource_id, organization_id, status);

-- 9. Atomic Quota Balances
CREATE TABLE IF NOT EXISTS public.quota_balances (
  id serial PRIMARY KEY,
  workspace_type text NOT NULL CHECK (workspace_type IN ('personal', 'organization', 'server', 'community', 'provider')),
  workspace_id integer NOT NULL,
  metric text NOT NULL,
  cycle_start timestamp NOT NULL,
  cycle_end timestamp NOT NULL,
  limit_value integer NOT NULL DEFAULT 0 CHECK (limit_value >= 0),
  topup_value integer NOT NULL DEFAULT 0 CHECK (topup_value >= 0),
  used_value integer NOT NULL DEFAULT 0 CHECK (used_value >= 0),
  alert_80_sent boolean NOT NULL DEFAULT false,
  alert_95_sent boolean NOT NULL DEFAULT false,
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_quota_balance_cycle
  ON public.quota_balances (workspace_type, workspace_id, metric, cycle_start);

-- 10. Append-Only Usage Ledger (Idempotent by operation_id)
CREATE TABLE IF NOT EXISTS public.usage_ledger (
  id serial PRIMARY KEY,
  operation_id text NOT NULL UNIQUE,
  workspace_type text NOT NULL,
  workspace_id integer NOT NULL,
  actor_user_id integer REFERENCES public.users(id),
  metric text NOT NULL,
  delta integer NOT NULL,
  balance_after integer NOT NULL CHECK (balance_after >= 0),
  reason text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_usage_ledger_workspace_metric
  ON public.usage_ledger (workspace_type, workspace_id, metric, created_at DESC);

-- 11. Row Level Security (Strict owner + platform admin isolation)
ALTER TABLE public.billing_catalog_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resource_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quota_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_ledger ENABLE ROW LEVEL SECURITY;

-- Helper: strict Platform Administrator check (NOT Moderator)
CREATE OR REPLACE FUNCTION public.is_sq_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = public.current_sq_user_id()
      AND u.account_status = 'active'
      AND (u.roles ? 'SIDEQUEST Administrator')
  );
$$;

-- Catalog is readable publicly; writable only by service_role / Admin
DROP POLICY IF EXISTS sq_billing_catalog_select ON public.billing_catalog_items;
CREATE POLICY sq_billing_catalog_select ON public.billing_catalog_items
  FOR SELECT USING (active = true OR public.is_sq_admin());

-- Subscriptions: owner or admin only
DROP POLICY IF EXISTS sq_billing_sub_select ON public.billing_subscriptions;
CREATE POLICY sq_billing_sub_select ON public.billing_subscriptions
  FOR SELECT TO authenticated
  USING (owner_user_id = public.current_sq_user_id() OR public.is_sq_admin());

-- Orders: owner or admin only
DROP POLICY IF EXISTS sq_billing_orders_select ON public.billing_orders;
CREATE POLICY sq_billing_orders_select ON public.billing_orders
  FOR SELECT TO authenticated
  USING (owner_user_id = public.current_sq_user_id() OR public.is_sq_admin());

-- Webhook events: admin only (backend writes via service_role/pg)
DROP POLICY IF EXISTS sq_billing_webhooks_admin ON public.billing_webhook_events;
CREATE POLICY sq_billing_webhooks_admin ON public.billing_webhook_events
  FOR SELECT TO authenticated
  USING (public.is_sq_admin());

-- Invoices: owner or admin only
DROP POLICY IF EXISTS sq_billing_invoices_select ON public.billing_invoices;
CREATE POLICY sq_billing_invoices_select ON public.billing_invoices
  FOR SELECT TO authenticated
  USING (owner_user_id = public.current_sq_user_id() OR public.is_sq_admin());

-- Resource entitlements: grantee, resource owner, or admin only
DROP POLICY IF EXISTS sq_resource_entitlements_select ON public.resource_entitlements;
CREATE POLICY sq_resource_entitlements_select ON public.resource_entitlements
  FOR SELECT TO authenticated
  USING (
    user_id = public.current_sq_user_id()
    OR public.is_sq_admin()
    OR EXISTS (
      SELECT 1 FROM public.resources r
      WHERE r.id = resource_entitlements.resource_id
        AND r.developer_id = public.current_sq_user_id()
    )
  );

-- Quota balances & usage ledger: workspace owner/member or admin only
DROP POLICY IF EXISTS sq_quota_balances_select ON public.quota_balances;
CREATE POLICY sq_quota_balances_select ON public.quota_balances
  FOR SELECT TO authenticated
  USING (
    public.is_sq_admin()
    OR (workspace_type = 'personal' AND workspace_id = public.current_sq_user_id())
    OR (workspace_type = 'organization' AND EXISTS (
      SELECT 1 FROM public.organizations o WHERE o.id = workspace_id AND o.owner_id = public.current_sq_user_id()
    ))
    OR (workspace_type = 'server' AND EXISTS (
      SELECT 1 FROM public.servers s WHERE s.id = workspace_id AND s.owner_id = public.current_sq_user_id()
    ))
    OR (workspace_type = 'community' AND EXISTS (
      SELECT 1 FROM public.communities c WHERE c.id = workspace_id AND c.owner_id = public.current_sq_user_id()
    ))
  );

DROP POLICY IF EXISTS sq_usage_ledger_select ON public.usage_ledger;
CREATE POLICY sq_usage_ledger_select ON public.usage_ledger
  FOR SELECT TO authenticated
  USING (
    public.is_sq_admin()
    OR actor_user_id = public.current_sq_user_id()
    OR (workspace_type = 'personal' AND workspace_id = public.current_sq_user_id())
  );

-- Rollback reference (do NOT run automatically):
-- DROP TABLE IF EXISTS public.usage_ledger, public.quota_balances, public.resource_entitlements, public.billing_invoices, public.billing_webhook_events, public.billing_orders, public.billing_subscriptions, public.billing_catalog_items;
-- DROP FUNCTION IF EXISTS public.is_sq_admin();
-- ALTER TABLE public.resources DROP COLUMN IF EXISTS plan_tier_required, DROP COLUMN IF EXISTS price_currency, DROP COLUMN IF EXISTS price_minor, DROP COLUMN IF EXISTS requires_entitlement, DROP COLUMN IF EXISTS visibility;
-- ALTER TABLE public.users DROP COLUMN IF EXISTS status_updated_by_user_id, DROP COLUMN IF EXISTS status_updated_at, DROP COLUMN IF EXISTS status_reason, DROP COLUMN IF EXISTS account_status;
