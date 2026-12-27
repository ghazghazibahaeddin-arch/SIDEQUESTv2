# SIDEQUEST V1.2 — Database & Migration Report

- **Live `/api/health` Check:** `HTTP 200` (`database: "connected"`, `schemaReady: true`, `billingSchemaReady: true`, `missingTables: []`, `missingColumns: []`, `missingCommerceTables: []`, `rateLimitBackend: "supabase_postgres"`, `rateLimitFunctionReady: true`, `rateLimitFunctionAmbiguous: false`, `stagingReady: true`)
- **Live Pending Gap:** `missingIntegrationTables: ["blender_upload_grants"]` (`integrationsReady: false`, `commerceReady: false` because `DEV_LICENSE_SIGNING_SECRET` is unset).
- **CLI PostgreSQL Status:** `BLOCKED` — `psql`, `postgres`, `initdb`, and `pg_ctl` are not installed in this container, and `DATABASE_URL` is not exported into CLI subshells (7 live DB tests in `tests/*.test.mjs` skip honestly as `NOT_RUN`).

## Migration Inventory (`supabase/migrations/`)

| # | Migration File | Status on Live DB (per `/api/health`) | Notes |
|---|---|---|---|
| 0001 | `0001_initial_schema.sql` | APPLIED | Core schema tables present (`missingTables: []`) |
| 0002 | `0002_rls_and_security.sql` | APPLIED | RLS enabled across core tables (static test verified; live PostgREST RLS test `BLOCKED`) |
| 0003 | `0003_storage_buckets_and_policies.sql` | APPLIED | `storageReady: true` |
| 0004 | `0004_supabase_rate_limiting.sql` | APPLIED | `rateLimitFunctionReady: true`, `rateLimitFunctionArgCount: 1` |
| 0005 | `0005_fivem_ecosystem_and_storage.sql` | APPLIED | FiveM ecosystem tables present |
| 0006 | `0006_blender_asset_ecosystem.sql` | APPLIED | Core Blender tables present |
| 0007 | `0007_obs_streaming_ecosystem.sql` | APPLIED | OBS connection/pairing tables present |
| 0008 | `0008_player_pass_and_managed_hosting.sql` | APPLIED | Player pass & managed hosting tables present |
| 0009 | `0009_external_integrations_sync.sql` | APPLIED | OAuth/integrations tables present |
| 0010 | `0010_audit_fixes.sql` | APPLIED | Audit schema hardening |
| 0011 | `0011_security_admin_billing_quotas.sql` | APPLIED | `billingSchemaReady: true` |
| 0012 | `0012_whop_7_plans_billing.sql` | APPLIED | 7-plan Whop billing tables present |
| 0013 | `0013_drop_legacy_rate_limit_overload.sql` | APPLIED | `rateLimitFunctionAmbiguous: false` |
| 0014 | `0014_fivem_studio.sql` | APPLIED | FiveM Studio schema present |
| 0015 | `0015_fivem_commerce_governance.sql` | APPLIED | Commerce governance tables present |
| 0016 | `0016_dual_product_lines.sql` | APPLIED | `missingCommerceTables: []` |
| 0017 | `0017_connect_growth_studio.sql` | APPLIED | Connect & Growth Studio tables present |
| 0018 | `0018_dev_bundle_tier_pricing.sql` | APPLIED | Dev bundle tier pricing columns present |
| 0019 | `0019_v1_1_security_entitlement_concurrency.sql` | **PENDING / NOT APPLIED** | `missingIntegrationTables: ["blender_upload_grants"]` confirmed by live `/api/health` |

## Important Application Compatibility Note (V1.2)
- `app/api/billing/webhook/whop/route.ts` intentionally does **NOT** reference `attempt_count` in Drizzle `.insert()`/`.update()` yet so live webhook writes do not fail with PostgreSQL `42703` before migration `0019` is applied.
- `app/api/resources/route.ts` wraps `consumeWorkspaceQuotaAtomicWithTx` and inserts inside `db.transaction` so failed inserts (`23505` or DB errors) roll back quota usage atomically (non-production still falls back gracefully if quota tables are missing; production fails closed with `503`).
- `app/api/me/route.ts` wraps pre-user cleanup queries inside `db.transaction` and runs final `DELETE users` / anonymization fallback outside that transaction so an `ON DELETE RESTRICT` (`23503`) FK constraint cannot abort cleanup with PostgreSQL `25P02`.

## Staging Apply & Rollback Plan
1. Back up the Staging PostgreSQL database before applying `0019_v1_1_security_entitlement_concurrency.sql`.
2. Run `psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0019_v1_1_security_entitlement_concurrency.sql`.
3. Re-check `GET /api/health` and confirm `missingIntegrationTables: []` and `integrationsReady: true`.
4. Run all 7 skipped DB tests with `DATABASE_URL="$STAGING_DATABASE_URL" node --test tests/*.test.mjs`.
5. **Rollback:** Restore pre-migration snapshot or drop only newly introduced `0019` objects (`DROP TABLE IF EXISTS public.blender_upload_grants;`) after verifying no active Blender upload grants exist.

## RLS & Concurrency Verification Status
- **Static migration audit:** `PASS` (`STAGE-INFRA-06` checks RLS across schema tables).
- **Live PostgREST RLS isolation & concurrent quota race tests:** `BLOCKED` (no `psql`/`postgres` binary or `DATABASE_URL` in CLI).
