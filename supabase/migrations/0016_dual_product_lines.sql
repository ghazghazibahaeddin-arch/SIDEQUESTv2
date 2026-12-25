-- 0016_dual_product_lines.sql
-- Additive, idempotent, RLS-protected tables strictly for:
--   Product Line 2: SIDEQUEST Standalone Developer Products ($15 USD one-time via Whop)
--
-- Strictly SEPARATE from:
--   - SIDEQUEST SaaS Subscriptions (billing_subscriptions / billing_orders)
--   - Free Open-Source FiveM Resource Collection (requires NO license, NO payment)
--   - Cfx Asset Entitlements (NEVER granted by Developer Product purchases)

CREATE TABLE IF NOT EXISTS public.dev_product_orders (
  id SERIAL PRIMARY KEY,
  order_ref TEXT NOT NULL UNIQUE,
  buyer_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  workspace_type TEXT NOT NULL DEFAULT 'personal',
  workspace_id INTEGER NOT NULL,
  product_id TEXT NOT NULL, -- e.g., SQD-001
  product_slug TEXT NOT NULL,
  product_class TEXT NOT NULL DEFAULT 'standalone_developer_tool' CHECK (product_class = 'standalone_developer_tool'),
  amount_minor INTEGER NOT NULL CHECK (amount_minor = 1500),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  provider TEXT NOT NULL DEFAULT 'whop',
  whop_payment_id TEXT UNIQUE,
  whop_membership_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'completed' | 'failed' | 'refunded' | 'disputed' | 'revoked'
  refunded_at TIMESTAMPTZ,
  disputed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.dev_product_licenses (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES public.dev_product_orders(id) ON DELETE RESTRICT,
  owner_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL,
  license_key_hash TEXT NOT NULL UNIQUE, -- SHA-256 hash ONLY — never store raw key at rest
  key_prefix TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'suspended' | 'refunded' | 'disputed' | 'revoked'
  max_devices INTEGER NOT NULL DEFAULT 2 CHECK (max_devices BETWEEN 1 AND 10),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.dev_product_devices (
  id SERIAL PRIMARY KEY,
  license_id INTEGER NOT NULL REFERENCES public.dev_product_licenses(id) ON DELETE CASCADE,
  device_hash TEXT NOT NULL, -- SHA-256 hash of hardware/install fingerprint
  device_label TEXT NOT NULL,
  os_platform TEXT NOT NULL DEFAULT 'windows',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reset_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (license_id, device_hash)
);

CREATE TABLE IF NOT EXISTS public.dev_product_downloads (
  id SERIAL PRIMARY KEY,
  license_id INTEGER REFERENCES public.dev_product_licenses(id) ON DELETE SET NULL,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  version TEXT NOT NULL,
  artifact_sha256 TEXT NOT NULL,
  downloaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dev_orders_buyer ON public.dev_product_orders(buyer_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dev_orders_workspace ON public.dev_product_orders(workspace_type, workspace_id);
CREATE INDEX IF NOT EXISTS idx_dev_licenses_owner ON public.dev_product_licenses(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_dev_devices_license ON public.dev_product_devices(license_id, is_active);

-- Row Level Security (default-deny for direct client PostgREST access)
ALTER TABLE public.dev_product_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dev_product_licenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dev_product_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dev_product_downloads ENABLE ROW LEVEL SECURITY;
