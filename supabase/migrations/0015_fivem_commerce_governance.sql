-- 0015_fivem_commerce_governance.sql
-- Additive, idempotent, RLS-protected schema separating:
--   1. Written Cfx.re / Rockstar Approval Records
--   2. FiveM Resource Store Products & Readiness Lifecycle
--   3. Launch Waitlist & Product Follows
--   4. Tenant-Safe FiveM Resource Orders (STRICTLY separate from SaaS billing_subscriptions)
--   5. Supplementary License Binding Audit Log (inactive while Cfx gate is BLOCKED)

CREATE TABLE IF NOT EXISTS public.cfx_approval_records (
  id SERIAL PRIMARY KEY,
  approval_authority TEXT NOT NULL,
  written_approval_reference TEXT NOT NULL UNIQUE,
  approval_date TIMESTAMPTZ NOT NULL,
  approved_payment_method TEXT NOT NULL,
  approved_distribution_method TEXT NOT NULL,
  approved_product_scope TEXT NOT NULL,
  expiry_or_review_date TIMESTAMPTZ,
  internal_reviewer TEXT NOT NULL,
  covers_whop_payment BOOLEAN NOT NULL DEFAULT FALSE,
  covers_non_tebex_escrow_distribution BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_by_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.commerce_resource_products (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  product_class TEXT NOT NULL DEFAULT 'fivem_resource_purchase',
  price_minor INTEGER NOT NULL DEFAULT 1500 CHECK (price_minor = 1500),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  readiness_status TEXT NOT NULL DEFAULT 'BLOCKED_PENDING_CFX_APPROVAL',
  whop_product_id TEXT,
  whop_variant_id TEXT,
  cfx_asset_reference TEXT,
  escrow_status TEXT NOT NULL DEFAULT 'NOT_PACKAGED',
  distribution_status TEXT NOT NULL DEFAULT 'BLOCKED_PENDING_CFX_APPROVAL',
  payment_policy_status TEXT NOT NULL DEFAULT 'BLOCKED_PENDING_CFX_APPROVAL',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.commerce_resource_waitlist (
  id SERIAL PRIMARY KEY,
  resource_slug TEXT NOT NULL,
  user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'en',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (resource_slug, email)
);

-- STRICTLY separate from SIDEQUEST SaaS billing_subscriptions / billing_orders
CREATE TABLE IF NOT EXISTS public.commerce_resource_orders (
  id SERIAL PRIMARY KEY,
  order_ref TEXT NOT NULL UNIQUE,
  buyer_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  workspace_type TEXT NOT NULL DEFAULT 'personal',
  workspace_id INTEGER NOT NULL,
  resource_slug TEXT NOT NULL,
  product_class TEXT NOT NULL DEFAULT 'fivem_resource_purchase',
  amount_minor INTEGER NOT NULL CHECK (amount_minor = 1500),
  currency TEXT NOT NULL DEFAULT 'USD',
  provider TEXT NOT NULL DEFAULT 'whop',
  provider_payment_ref TEXT UNIQUE,
  payment_status TEXT NOT NULL DEFAULT 'blocked', -- 'blocked' | 'pending' | 'completed' | 'failed' | 'refunded' | 'disputed'
  cfx_entitlement_status TEXT NOT NULL DEFAULT 'unverified', -- NEVER set verified without Cfx confirmation
  cfx_asset_reference TEXT,
  refunded_at TIMESTAMPTZ,
  disputed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Future supplementary Whop license binding audit log (inactive while Cfx gate is BLOCKED)
CREATE TABLE IF NOT EXISTS public.commerce_license_audit_log (
  id SERIAL PRIMARY KEY,
  order_id INTEGER REFERENCES public.commerce_resource_orders(id) ON DELETE CASCADE,
  actor_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  key_hash TEXT NOT NULL, -- SHA-256 hash ONLY — never store raw license key unnecessarily
  action TEXT NOT NULL, -- 'bound' | 'reset_for_vps_transfer' | 'revoked'
  server_label TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_commerce_waitlist_slug ON public.commerce_resource_waitlist(resource_slug);
CREATE INDEX IF NOT EXISTS idx_commerce_orders_buyer ON public.commerce_resource_orders(buyer_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_commerce_orders_workspace ON public.commerce_resource_orders(workspace_type, workspace_id);

-- Enable Row Level Security (default-deny for direct client PostgREST access)
ALTER TABLE public.cfx_approval_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commerce_resource_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commerce_resource_waitlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commerce_resource_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commerce_license_audit_log ENABLE ROW LEVEL SECURITY;
