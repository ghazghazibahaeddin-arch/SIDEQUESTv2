-- 0018_dev_bundle_tier_pricing.sql
-- Additive, idempotent migration allowing legacy ($15 / $29) and current ($100 / 6 months)
-- Standalone Developer Tool Bundle amounts in public.dev_product_orders.

ALTER TABLE public.dev_product_orders
  DROP CONSTRAINT IF EXISTS dev_product_orders_amount_minor_check;

ALTER TABLE public.dev_product_orders
  ADD CONSTRAINT dev_product_orders_amount_minor_check
  CHECK (amount_minor IN (1500, 2900, 10000));
