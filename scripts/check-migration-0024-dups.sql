-- ============================================================================
-- Read-only preflight check before applying migration 0024 unique indexes.
-- Run this against production BEFORE 0024_prompt2_billing_and_upload_safety.sql
-- to detect duplicate pending rows that would block CREATE UNIQUE INDEX.
-- Does NOT modify or delete any rows.
-- ============================================================================

-- 1. Duplicate pending developer bundle orders per (buyer_user_id, product_id)
SELECT
  'dev_product_orders' AS table_name,
  buyer_user_id::text AS key_a,
  product_id::text AS key_b,
  COUNT(*) AS duplicate_count,
  ARRAY_AGG(id ORDER BY created_at ASC) AS order_ids
FROM public.dev_product_orders
WHERE status = 'pending'
GROUP BY buyer_user_id, product_id
HAVING COUNT(*) > 1;

-- 2. Duplicate pending billing orders per (workspace_type, workspace_id)
SELECT
  'billing_orders' AS table_name,
  workspace_type AS key_a,
  workspace_id::text AS key_b,
  COUNT(*) AS duplicate_count,
  ARRAY_AGG(id ORDER BY created_at ASC) AS order_ids
FROM public.billing_orders
WHERE status = 'pending'
GROUP BY workspace_type, workspace_id
HAVING COUNT(*) > 1;
