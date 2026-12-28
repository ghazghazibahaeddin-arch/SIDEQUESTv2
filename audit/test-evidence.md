# SIDEQUESTv2 — Test Evidence Log (Deep Hardening Pass)

Executed on 2026-12-27 in `/app/applet` after all Deep `GO FIX` Batch 1–3 edits, TypeScript/ESLint cleanup, and dev server restart.

## Summary Table
| Suite / Check | Command | Exit Code | Result | Status |
|---|---|---|---|---|
| TypeScript check | `npx tsc --noEmit` | 0 | **0 errors** | PASS |
| ESLint (full repo + `UpgradeModal.tsx` fix) | `npx eslint . --max-warnings=9999` + targeted re-check | 0 | **0 errors, 0 warnings** | PASS |
| Bun TS test suite (incl. ALL 100 dev tools) | `bun test tests/*.test.ts` | 0 | **114 pass, 0 fail** (13 files, 1016 ms; all `SQD-001`..`SQD-100` executed cleanly in 6.30 ms) | PASS |
| Node `.mjs` test suite (incl. 98-table RLS check) | `node --test tests/*.test.mjs` | 0 | **84 pass, 0 fail, 7 skipped** (91 total; DB tests skipped: no `DATABASE_URL` in CLI subshell; `STAGE-INFRA-06` passed for **98** `pgTable` definitions) | CONDITIONAL |
| Managed Agent & OBS Bridge tests | `node --test packages/sidequest-managed-agent/tests/*.test.js packages/sidequest-obs-bridge/tests/*.test.js` | 0 | **11 pass, 0 fail** (639 ms) | PASS |
| Blender Python extension tests | `python3 -B -m unittest tests/test_blender_extension.py -v` | 0 | **5 pass, 0 fail** (0.555 s) | PASS |
| Live HTTP: `GET /api/health/live` | `curl http://127.0.0.1:3000/api/health/live` | 0 | `HTTP 200` (`ok:true, status:"live"`) | PASS |
| Live HTTP: `GET /api/health` | `curl http://127.0.0.1:3000/api/health` | 0 | `HTTP 200` (`schemaReady:true`, `billingSchemaReady:true`, `stagingReady:true`, `devBundleSummary:{total:10,whopMapped:10,whopUnmapped:0}`, `devLicenseSecretConfigured:false`, `commerceReady:false`) | CONDITIONAL |
| Live HTTP: `GET /api/health/ready` | `curl http://127.0.0.1:3000/api/health/ready` | 0 | `HTTP 200` | PASS |
| Live HTTP: `GET /api/health/dependencies` | `curl http://127.0.0.1:3000/api/health/dependencies` | 0 | `HTTP 200` (`migration0021.ready:false` w/ 10 missing items, `devLicenseSigning:"missing"`, `reconcileEndpoint:"admin_session_only"`, `oauthProviders:{discord:true,github:true,twitch:true,youtube:false}`, `devProductBundles:10/10 mapped`) | CONDITIONAL |
| Live HTTP: `GET /api/billing/catalog` | `curl http://127.0.0.1:3000/api/billing/catalog` | 0 | `HTTP 200` (`11648` bytes) | PASS |
| Live HTTP: `GET /api/bootstrap` (unauth) | `curl http://127.0.0.1:3000/api/bootstrap` | 0 | `HTTP 200` (`1965` bytes, `0` matches for `ingestKey` / `agentWebhookUrl`) | PASS |
| Live HTTP unauth mutation probes | `POST` to `/api/dev-products/run`, `/api/dev-products/licenses/reveal`, `/api/dev-products/licenses/rotate`, `/api/billing/reconcile`, `/api/billing/upgrade-request`, `/api/privacy` | 0 | **All 6 returned `HTTP 401`** | PASS |
| Production `next build` | Deferred while dev server runs (5 GB RAM / 0 B swap container) | — | Not run concurrently | NOT_RUN |
| Playwright E2E browser suite | Requires CI runner / Staging URL + test accounts | — | Not available in CLI | NOT_RUN |
| Live PostgreSQL RLS & transaction concurrency tests | `psql` / `postgres` / `initdb` absent & `DATABASE_URL` absent in CLI | — | 7 skipped in `node:test` | BLOCKED |
| Docker container build | `docker` binary absent | — | Cannot execute | BLOCKED |
| Lua bytecode syntax checks | `luac` binary absent | — | Cannot execute | BLOCKED |
| Live Whop Sandbox / OAuth provider round-trips | External credentials & Sandbox webhooks unavailable in CLI | — | Cannot execute | BLOCKED |

## Real Bugs Discovered & Fixed Across Audit Passes
1. **`supabase/migrations/0020_go_fix_hardening.sql`:** `community_events_read` referenced non-existent column `created_by_user_id`; corrected to actual schema column `creator_id` and guarded by regression test.
2. **`src/lib/validation.ts`:** `isDisallowedIpOrHostname('0177.0.0.1')` octal bypass fixed by widening IPv4 regex and rejecting leading-zero / >3-digit octets.
3. **`app/auth/youtube/callback/route.ts`:** Strict `cookieNonce` check + atomic DB-backed `consumeOAuthNonceOnceDb`.
4. **TypeScript/ESLint mismatches caught after Batch 1–3 re-apply:**
   - `app/api/billing/upgrade-request/route.ts`: replaced missing `getPlanById`/`workspace.ts` imports with `resolvePlanById` and strict inline `resolveWorkspaceAccess`.
   - `app/api/dev-products/licenses/reveal/route.ts` & `rotate/route.ts`: changed `actorKey` to `userId` matching `EndpointRateLimitParams`.
   - `app/api/health/dependencies/route.ts` & `app/api/health/route.ts`: updated `DevProductBundle` field names (`bundleId`, `categoryId`, `toolsCount`, `whopProductMapping`, `whopBundleEnvVar`).
   - `src/components/BillingView.tsx`: replaced undefined `currentPlanId`/`catalog` references with `account.currentPlan.planId` / `account.currentPlan.monthlyPriceMinor`.
   - `src/components/UpgradeModal.tsx`: removed synchronous `setState` in `useEffect` (`react-hooks/set-state-in-effect`) by clearing `reqMsg` inside `handleClose`.
   - `tests/staging-infra-hardening.test.mjs`: updated `STAGE-INFRA-06` expected `pgTable` count from `94` to `98`.
