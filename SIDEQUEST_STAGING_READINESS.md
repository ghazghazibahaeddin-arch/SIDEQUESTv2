# SIDEQUEST NETWORK — Staging Readiness Report

**Verdict:** **NOT READY FOR REAL PAYMENTS — STAGING BILLING SETUP BLOCKED**  
**Production Readiness:** **NOT READY / NOT AUTHORIZED** (Do NOT run real payments or modify Production.)

---

## Live Server Probes (Verified After Restart)

| Probe | HTTP Status | Verified Result | Status |
| --- | --- | --- | --- |
| `GET /api/health` | `200` | `database: "connected"`, `schemaReady: true`, `missingTablesCount: 0`, `missingColumnsCount: 0`, `secretsConfigured: true`, `stagingReady: true`, **`billingSchemaReady: false`** | **PASS (Core) / BLOCKED (Billing Schema)** |
| `GET /api/billing/catalog` | `200` | `planCount: 7`, `paidVariantCount: 6`, `freePlanVariantOptional: true`, `freePlanVariantConfigured: false`, `missingPlanMappings: []`, `paidSeatAddonsEnabled: false`, `topupsEnabled: false`, `autoTopupEnabled: false` | **PASS** |
| `GET /api/billing` (unauth) | `401` | `{"error":"Authentication required"}` | **PASS** |
| `POST /api/billing/webhook/whop` | `503` | `{"error":"WHOP_WEBHOOK_SECRET is not configured on the server."}` (fails closed) | **PASS** |
| `GET /billing`, `/billing?order=SQWHOP-TEST-1&returned=1`, `/workspace?tab=assets`, `/fixloop` | `200` | SSR HTML returned without `__next_error__` | **PASS (SSR Only)** |
| Playwright visual check (`1440×900`, `360×800`) | — | Chromium executable not installed in container | **BLOCKED** |

---

## Exact Blockers Before Enabling Whop Sandbox Checkout

### Blocker 1 — Apply Billing Migrations to Staging Database Only (`billingSchemaReady: false`)
All 8 billing tables are currently missing on the connected Staging DB:
- `billing_catalog_items`
- `billing_subscriptions`
- `billing_orders`
- `billing_webhook_events`
- `billing_invoices`
- `resource_entitlements`
- `quota_balances`
- `usage_ledger`

**Action required by operator (Staging Supabase SQL Editor only):**
1. Confirm you are targeting your **Staging** Supabase project (never Production) and take a database backup/snapshot first.
2. Run `supabase/migrations/0011_security_admin_billing_quotas.sql`.
3. Run `supabase/migrations/0012_whop_7_plans_billing.sql`.
4. Verify with the read-only SQL checks below:
```sql
SELECT table_name, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND table_name IN (
    'billing_catalog_items', 'billing_subscriptions', 'billing_orders',
    'billing_webhook_events', 'billing_invoices', 'resource_entitlements',
    'quota_balances', 'usage_ledger'
  )
ORDER BY table_name;

SELECT tablename, policyname, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'billing_catalog_items', 'billing_subscriptions', 'billing_orders',
    'billing_webhook_events', 'billing_invoices', 'resource_entitlements',
    'quota_balances', 'usage_ledger'
  )
ORDER BY tablename, policyname;
```
5. Reload `GET /api/health` and confirm `"billingSchemaReady": true` and `"missingBillingTables": []`.

### Blocker 2 — Missing Whop Server Environment Variables
*(No secret values printed or stored in repo.)*
- Missing from running server process:
  - `WHOP_ACCOUNT_ID`
  - `WHOP_WEBHOOK_SECRET`
  - `WHOP_PRODUCT_ID` (single product: **SIDEQUEST NETWORK Membership**)
- Already present in running server process:
  - `WHOP_API_KEY`
  - All 6 paid recurring plan variant mappings (`missingPlanMappings: []`)
- Optional (NOT required):
  - `WHOP_PLAN_ID_FREE` (Free activates internally at `$0`; `freePlanVariantOptional: true`)

### Blocker 3 — End-to-End Whop Sandbox Acceptance Testing (`NOT TESTED`)
Once Blockers 1 & 2 are resolved in Staging:
1. Run `verify_whop_catalog` from `/billing` (Admin) to verify all 6 paid variants belong to the single `WHOP_PRODUCT_ID` with exact USD prices and 30-day recurring intervals.
2. Execute test checkouts (Sandbox/test mode only) for Player Plus (`$2.99`), Server (`$29`), Developer (`$19`), and Business (`$99`).
3. Verify webhook signature handling, idempotent duplicate delivery, mid-cycle upgrade preserving `usedValue`, refund/dispute downgrade syncing `organizations.plan`, and included team seat download access.
4. Verify live UI return banner on `/billing?order=...&returned=1` at desktop (`1440×900`) and mobile (`360×800`).
