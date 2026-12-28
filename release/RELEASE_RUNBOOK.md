# SIDEQUESTv2 — Release Runbook

## 1. Pre-Flight Environment Checks
1. Populate secrets from `release/env.production.template` (never commit real secrets).
2. Confirm `WHOP_ENV=sandbox` in Staging and `WHOP_ENV=production` in Production.
3. Ensure `DEV_LICENSE_SIGNING_SECRET` is a strong random secret (>= 32 bytes).
4. Set `BILLING_RECONCILE_SECRET` (or `CRON_SECRET`) and schedule periodic `POST /api/billing/reconcile` calls.
5. Verify `WHOP_PRICES_JSON` (if set) is valid JSON matching catalog plan IDs and bounds.

## 2. Database Migrations (Mandatory Before Serving Live Billing Writes)
```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0020_go_fix_hardening.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0021_go_fix_deep_hardening.sql
```
Verify:
- `public.oauth_nonces`, `public.policy_consents`, `public.billing_membership_cancellations`, `public.workspace_upgrade_requests`, and `public.account_deletion_jobs` exist with RLS enabled and server-only privileges where applicable.
- `community_events_read` policy on `public.community_events` uses `creator_id` and no longer uses `USING (true)`.
- `GET /api/health/dependencies` reports `migration0021.ready: true`.

## 3. Build & Automated Verification (CI Runner)
```bash
bun install --frozen-lockfile
npx tsc --noEmit
npm run lint
npm run test:all
npm run build
```

## 4. Post-Deploy Smoke Checks
- `GET /api/health/live` → `HTTP 200`
- `GET /api/health/ready` → `HTTP 200` with `coreReady: true`, `billingReady: true`, `commerceReady: true`, `integrationsReady: true`, `whopPricesJsonValid: true`
- `GET /api/health/dependencies` → `HTTP 200` with `migration0021.ready: true`, `devLicenseSigning.status: "configured"`, and `devProductBundles.whopMapped: 10`
- Unauthenticated `POST` to `/api/dev-products/run`, `/api/dev-products/licenses/reveal`, `/api/dev-products/licenses/rotate`, `/api/billing/reconcile`, `/api/billing/upgrade-request`, and `/api/privacy` → **all `HTTP 401`**
- Unauthenticated `GET /api/bootstrap` → zero `ingestKey` and zero `agentWebhookUrl` fields leaked
