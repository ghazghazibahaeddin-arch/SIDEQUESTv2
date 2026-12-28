# SIDEQUESTv2 — Release Runbook

## 1. Pre-Flight Environment Checks
1. Populate **Production** secrets from `release/env.production.template` (never commit real values, and confirm they are saved in **Production**, not Preview only).
2. Confirm `SIDEQUEST_ENV=production`, `WHOP_ENV=production` in Production (`sandbox` in Staging).
3. Ensure `SESSION_SECRET`, `INTEGRATION_ENCRYPTION_KEY`, and `DEV_LICENSE_SIGNING_SECRET` are strong random secrets (`>= 32` bytes each).
4. Set `HEALTH_CHECK_SECRET` (gates diagnostic output on `/api/health` in strict mode) and `BILLING_RECONCILE_SECRET` (or `CRON_SECRET`) for scheduled `POST /api/billing/reconcile` calls.
5. Set `DISCORD_PUBLIC_KEY` (required for Ed25519 verification on `POST /api/integrations/discord/interactions`).
6. Set non-secret build fingerprint variables (`APP_BUILD_ID`, `APP_COMMIT_SHA`, `APP_GIT_BRANCH`, `APP_BUILD_TIME`) in the build pipeline.
7. Verify `WHOP_PRICES_JSON` (if set) is valid JSON matching catalog plan IDs and bounds.

## 2. Database Migrations (Mandatory Before Serving Live Writes)
```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0020_go_fix_hardening.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0021_go_fix_deep_hardening.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0022_security_hardening.sql
```
Verify:
- `GET /api/health/dependencies` reports both `migration0021.ready: true` and `migration0022.ready: true` (`webhook_deliveries`, `is_sq_admin(search_path=public)`, `is_sq_org_resource_reader(search_path=public)`).
- `community_events_read` policy on `public.community_events` uses `creator_id` and no longer uses `USING (true)`.

## 3. Build & Automated Verification (CI Runner — 8+ GB RAM)
```bash
node scripts/sync-safety-check.mjs --ci
bun install --frozen-lockfile
npx tsc --noEmit
npm run lint
npm run test:all
npm run build
```
*(Do not run `compile_applet`, `eslint`, and `tsc --noEmit` in parallel inside a 4 GB container.)*

## 4. Post-Deploy Smoke Checks (Mandatory After Publish)
1. Confirm the live build replaced legacy `oS27_mqugPCIlJAqpjETM`:
   ```bash
   node scripts/verify-deployment-fingerprint.mjs --url https://networkofgta.ai.studio --expected-build <APP_BUILD_ID> --expected-sha <COMMIT_SHA>
   ```
2. Run the full read-only route & integration smoke check:
   ```bash
   BASE_URL=https://networkofgta.ai.studio node scripts/verify-routes.mjs
   ```
3. Verify `GET /api/health/live` → `HTTP 200`, `GET /api/version` → `HTTP 200`, `GET /api/health/dependencies` → `HTTP 200` (`migration0021.ready: true`, `migration0022.ready: true`, 4/4 `oauthProviders: true`, `discordBot.configured: true`, `discordInteractions.configured: true`, `whopBilling.status: "configured"`, `devProductBundles.whopMapped: 10`).
4. Verify authorized `GET /api/health` with `x-health-secret: <HEALTH_CHECK_SECRET>` reports `coreReady: true`, `databaseReady: true`, `billingReady: true`, `commerceReady: true`, `storageReady: true`, `integrationsReady: true`, `stagingReady: true`.
5. Execute one real customer acceptance journey in Production: sign-in → workspace → OAuth link → real Whop checkout & refund check → license activation.
6. Run live JWT RLS tests (`anon`, `authenticated`, `viewer`, `org_owner`, `admin`) and the 7 DB-backed tests in CI with `STAGING_DATABASE_URL`.
7. Track transitive build-only advisory upgrades (`tar@7.5.24`, nested `postcss@8.4.31`, `postcss-selector-parser@6.0.10`, `esbuild`) when compatible upstream releases are available.
