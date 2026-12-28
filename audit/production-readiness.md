# SIDEQUESTv2 — Production Readiness Decision

## Final Verdict: **`PRODUCTION_BLOCKED`**

All in-repo Deep `GO FIX` Batch 1–3 engineering repairs are implemented and verified by automated checks:
- `npx tsc --noEmit` → **exit 0 (0 errors)**
- `npx eslint` → **0 errors, 0 warnings**
- `bun test tests/*.test.ts` → **114 pass, 0 fail** (including **ALL 100 developer tools** `SQD-001`..`SQD-100`)
- `node --test tests/*.test.mjs` → **84 pass, 0 fail, 7 skipped** (`STAGE-INFRA-06` verified RLS on all **98** `pgTable` definitions)
- `node --test packages/...` → **11 pass, 0 fail**
- `python3 -B -m unittest tests/test_blender_extension.py -v` → **5 pass, 0 fail**
- Live HTTP probes on `http://127.0.0.1:3000`: `/api/health/live`, `/api/health`, `/api/health/ready`, `/api/health/dependencies`, `/api/billing/catalog`, and `/api/bootstrap` all returned **200** (zero secret leakage), and all **6** unauthenticated mutation probes returned **401**.

However, production launch to paying customers **MUST remain blocked** until every item below clears `PASS`:

## Blocking Checklist to Reach `READY_FOR_CUSTOMERS`
1. **Set `DEV_LICENSE_SIGNING_SECRET`** (>= 32 random bytes) in Production/Staging secrets so `/api/health` reports `commerceReady: true` and `devLicenseSecretConfigured: true`.
2. **Apply `supabase/migrations/0020_go_fix_hardening.sql` and `supabase/migrations/0021_go_fix_deep_hardening.sql`** on Staging first, then Production (**mandatory before live billing checkout/webhook mutations**), and verify `/api/health/dependencies` reports `migration0021.ready: true`.
3. **Configure `BILLING_RECONCILE_SECRET` (or `CRON_SECRET`)** and schedule periodic `POST /api/billing/reconcile` runs to release expired webhook leases and retry failed superseded-membership cancellations.
4. **Configure YouTube OAuth (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`)** if YouTube Creator Hub linking is enabled at launch (currently `oauthProviders.youtube: false` while Discord/GitHub/Twitch are `true`).
5. **Run the 7 skipped live DB tests** with `DATABASE_URL` injected into CI/Staging, plus live concurrent webhook lease / device-reset / one-time key reveal race tests.
6. **Execute Whop Sandbox end-to-end validation** covering initial checkout, renewal with inherited `metadata.order_ref`, grandfathered pricing, partial refund warning notification, full refund/dispute revocation, and upgrade cancellation retry queue.
7. **Execute live OAuth round-trips** (Discord, GitHub, Twitch, YouTube) confirming strict nonce cookie validation, DB-backed replay rejection, and `disconnect_connection` remote token revocation.
8. **Run `next build`, Docker build, and Playwright E2E** on a CI runner with >= 8 GB RAM and `docker` available (and `luac` for Lua bytecode checks).
9. **Triage `bun audit` advisories** (29 reported previously: 23 high, 6 moderate) and document accepted/patched versions.
10. **Optional follow-up:** Decide whether to implement true TOTP MFA (currently E4 is honestly labeled as sign-in security alerts only) and finalize provisional launch quotas before marketing guarantees.
