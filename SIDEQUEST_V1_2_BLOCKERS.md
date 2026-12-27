# SIDEQUEST V1.2 — Production Blockers & Required Actions

**Final Verdict: `NOT READY FOR PRODUCTION`**

All critical code-level findings discovered during V1.2 auditing have been patched and verified by unit/regression tests and live HTTP probes. Production release remains blocked by the following open infrastructure, dependency, database, and external verification gates:

## P0 — Must Close Before Production
1. **Migration `0019` not applied on live database (`missingIntegrationTables: ["blender_upload_grants"]`)**
   - Evidence: Live `GET /api/health` returns `integrationsReady: false` and `missingIntegrationTables: ["blender_upload_grants"]`.
   - Action: Back up Staging/Production PostgreSQL, apply `supabase/migrations/0019_v1_1_security_entitlement_concurrency.sql`, and verify `/api/health` reports `integrationsReady: true`.
2. **`DEV_LICENSE_SIGNING_SECRET` unset (`commerceReady: false`)**
   - Evidence: Live `GET /api/health` returns `devLicenseSecretConfigured: false`.
   - Action: Configure a strong random `DEV_LICENSE_SIGNING_SECRET` (32+ bytes) in Staging/Production environment secrets.
3. **7 live-database tests skipped (`DATABASE_URL` absent in CLI) & no RLS/concurrency execution**
   - Evidence: `node --test tests/*.test.mjs` reports `84 pass / 0 fail / 7 skipped`. `psql`/`postgres`/`initdb`/`pg_ctl` are not installed in this container.
   - Action: Run the full suite with `DATABASE_URL="$STAGING_DATABASE_URL"` in Staging/CI, and verify PostgREST RLS isolation + concurrent quota race tests.
4. **29 open dependency advisories in `bun audit` (23 high, 6 moderate)**
   - Packages flagged: `esbuild@0.25.12/0.18.20/0.28.2` (`drizzle-kit`), `postcss@8.5.35/8.4.31` (direct/transitive), `postcss-selector-parser@6.0.10`, `tar@7.5.24` (`@tailwindcss/oxide`).
   - Action: Plan controlled upgrades/overrides on a branch with full CI build + E2E regression (do **not** run blind `bun audit fix --latest` against production lockfiles).
5. **Production `next build --turbopack` blocked by container memory limits**
   - Evidence: Compiled in 25.1s, then timed out (`RPC::DEADLINE_EXCEEDED`) during `Linting and checking validity of types ...` while dev server ran on the 4GB RAM / 0B swap container. Standalone `tsc` and `eslint` both exit `0`.
   - Action: Run `npm run build` and `npx playwright test --workers=1` cleanly inside `.github/workflows/playwright-e2e.yml` (8+ GB runner).

## P1 — Required External / Runtime Validation
6. **Whop Sandbox end-to-end payment lifecycle not executed live**
   - Verify initial checkout, renewal payment metadata inheritance, upgrade cancellation of superseded membership (including `pendingCancelOldMembershipId` failure recovery), downgrade scheduling, and refund/dispute webhook replay in Whop Sandbox.
7. **Live OAuth & Webhook provider tests not executed**
   - Discord OAuth2/Bot/Webhooks, YouTube OAuth/Data API, Twitch OAuth/EventSub, GitHub OAuth/GitHub App installation token minting.
8. **Docker build & Lua 5.4 syntax checks blocked locally**
   - `docker`, `luac`, and `lua5.4` are not installed in this CLI environment. Run `docker build` and `luac -p` in CI/Staging.
9. **Desktop GUI validations not executed**
   - Blender desktop extension GUI, OBS Studio v5 WebSocket GUI + Electron safeStorage/DPAPI Windows EXE, FXServer runtime script execution, and Windows Desktop Agent packaging.
10. **CI workflow secrets gap**
    - `.github/workflows/playwright-e2e.yml` sets Supabase/GitHub secrets but does not yet inject `WHOP_*` or `DEV_LICENSE_SIGNING_SECRET` for full Staging billing/license E2E coverage.
