# SIDEQUEST NETWORK — Full Post-Fix Audit, Billing Verification & Manual Checklist

**Date:** 2026-12-21  
**Scope:** Full codebase inspection, bug fixing, dead-code removal, UI/navigation/pricing fixes, Whop single-product 7-plan billing audit, all 15 user types step-by-step experience, and exact manual actions remaining.  
**Environment:** Local / Staging Preview (`http://127.0.0.1:3000`). No real payments executed. No secrets printed or committed.

---

## 1. Executive Summary

- **Repository Scale Verified:** **23** page routes (`page.tsx`), **47** active API route handlers (`route.ts`, after removing dead Konnect stub), **69** Drizzle PostgreSQL tables (`src/db/schema.ts`), **12** Supabase SQL migration files (`0001`–`0012` across `migrations/` and `supabase/migrations/`), **4** companion packages (`sidequest`, `sidequest-blender-extension`, `sidequest-managed-agent`, `sidequest-obs-bridge`).
- **TypeScript / Build / Lint / Automated Tests:**
  - `npx tsc --noEmit`: **0 errors** across the entire repository (was 6 real crash/auth errors).
  - `compile_applet` (`next build --turbopack`): **PASS** (checked right after re-applying fixes).
  - `lint_applet` (`eslint .`): **PASS** (checked right after re-applying fixes).
  - `tests/security-phase1.test.ts` + `tests/billing-and-quotas.test.ts`: **18 PASS / 0 FAIL**.
  - Node suite (`tests/*.test.mjs` + companion package tests): **88 PASS / 0 FAIL / 7 SKIPPED** (`DATABASE_URL` not injected into CLI subshell).
- **Live Server Health (`GET /api/health`):**
  - `database`: `"connected"`
  - `schemaReady`: `true` (core tables ready)
  - `secretsConfigured`: `true` (`SESSION_SECRET` & `INTEGRATION_ENCRYPTION_KEY` present)
  - `stagingReady`: `true`
  - `billingSchemaReady`: **`false`** — waiting on manual execution of migrations `0011_security_admin_billing_quotas.sql` and `0012_whop_7_plans_billing.sql`.
  - Whop Env Status (via `/api/billing/catalog`): `WHOP_API_KEY` and all 6 paid `WHOP_PLAN_ID_*` vars are configured on the server; still missing **`WHOP_ACCOUNT_ID`**, **`WHOP_WEBHOOK_SECRET`**, **`WHOP_PRODUCT_ID`**, and **`WHOP_PLAN_ID_FREE`**.

---

## 2. Bugs Fixed & Dead/Duplicate Code Removed

| # | Location | Problem Found | Fix Applied | Severity |
|---|----------|---------------|-------------|----------|
| 1 | `app/api/communities/route.ts` (`delete_ticket`) | Passed raw numeric IDs (`tk.serverId`, `tk.resourceId`) to `canManageServerRow` / `canManageResourceRow`, which require row objects `{ ownerId, organizationId }` / `{ developerId, organizationId }` (TS2345 crash / broken auth check). | Query minimal row fields from `servers` and `resources` before checking permissions. | CRITICAL |
| 2 | `app/api/issues/route.ts` (`edit_issue`, `delete_comment`) | Used non-existent column `reproSteps` (real column: `reproductionSteps`), inserted `issueHistory` with `actorId` instead of `actorUserId` and missing required `actorLabel`, and checked `existingComment.authorId` instead of `existingComment.authorUserId` (comment authors could never delete their own comments). | Fixed all 3 column names and added `actorLabel` (also keeps backwards-compatible read of `body.reproSteps`). | CRITICAL |
| 3 | `app/api/billing/webhook/whop/route.ts` | Renewal orders copied `verifiedPayment.amountMinor` / `currency` instead of authoritative server catalog price. `membership.*` webhook sync did not validate FSM transitions via `transitionSubscriptionStatus` and did not refresh `quotaBalances` limits when the plan variant changed. | Quote renewals from `resolvePlanById()` in USD; enforce `transitionSubscriptionStatus()` and sync all 15 `quotaBalances` limits when `mappedPlan` changes. | CRITICAL |
| 4 | `src/components/MessagesAndProfileViews.tsx` | Displayed "Platform Admin Organization Override" plan buttons to `SIDEQUEST Moderator`, while backend `app/api/ecosystem/route.ts` strictly enforces `SIDEQUEST Administrator` only (Moderators always got `403`). | Restricted UI visibility strictly to `SIDEQUEST Administrator`. | HIGH |
| 5 | `app/api/resources/route.ts` | `planTierRequired` only accepted legacy `'starter' \| 'pro' \| 'business'`, rejecting 6 of the 7 real Whop plan IDs. | Accepts all 7 real plan IDs via `isValidPlanId()` plus legacy `'starter' \| 'pro'` backwards compatibility. | HIGH |
| 6 | `src/components/BillingView.tsx` | (a) `.slice(0, 8)` hid 7 of the 15 quota metrics (hiding Creator, Community, and Managed Provider quotas). (b) Signed-in users hitting `503` before migrations `0011`/`0012` saw an empty plan box. (c) No `/settings` link or Admin variant check button. | Display all **15** quotas in a clean scrollable grid; fall back to read-only role preview when `account === null`; add `/settings` link and Admin-only **Verify Whop Variants** button. | HIGH |
| 7 | `src/components/AppShell.tsx` & `src/lib/i18n.ts` | Zero navigation links to `/billing` anywhere in sidebar, mobile drawer, or `Ctrl+K` command palette. | Added `nav_billing` (EN: `Billing`, AR: `الفوترة والباقات`) and wired `/billing` into desktop sidebar footer, mobile drawer, and `Ctrl+K` palette. | MEDIUM |
| 8 | `src/lib/billing/catalog.ts` | `getRoleAwarePricingView` hardcoded `$2.99/mo` and `$9/mo` inside copy strings instead of formatting from live server catalog prices. | Replaced with `formatMinorUsd(resolvePlanById(...)!.monthlyPriceMinor)`. | MEDIUM |
| 9 | `app/api/billing/route.ts` | No server endpoint to verify that all 7 `WHOP_PLAN_ID_*` variants in the running server env belong to the single `WHOP_PRODUCT_ID`. | Added strict `SIDEQUEST Administrator`-only `action: 'verify_whop_catalog'` calling `adapter.verifyCatalogVariantsAgainstProduct()` (audit-logged, never leaks secrets). | MEDIUM |
| 10 | `app/api/billing/webhook/konnect/route.ts` | Dead retired 410 stub for Konnect (zero references anywhere in `app/`, `src/`, or `tests/`). | **Deleted.** | CLEANUP |

### Audited & Confirmed NOT Bugs
- `0012_whop_7_plans_billing.sql` defines a full non-partial unique index `uq_billing_sub_workspace_primary` on `(workspace_type, workspace_id)` — matches `onConflictDoUpdate` in `whop/route.ts`.
- `0011_security_admin_billing_quotas.sql` defines `uq_quota_balance_cycle` on `(workspace_type, workspace_id, metric, cycle_start)`.
- `src/components/ManagedHostingPanel.tsx` `'starter' | 'pro' | 'enterprise' | 'dedicated'` represents a Managed Provider's **own client hosting packages**, NOT SIDEQUEST subscriptions.

---

## 3. How Every Platform Module Works (Code & Route Audit)

| Module | UI Routes | API Routes | How It Actually Works | Status |
|--------|-----------|------------|-----------------------|--------|
| **Home / Discover / Social** | `/`, `/discover`, `/social` | `/api/bootstrap`, `/api/social`, `/api/search`, `/api/activity` | Server-rendered App Shell with bilingual EN/AR (RTL) layout, public/demo-safe GETs, authenticated posts/comments/reactions/follows/bookmarks. | **PASS** (HTTP 200, code verified) |
| **Auth & Player Pass** | `/auth`, `/auth/reset-password`, `/profile`, `/pass/[slug]` | `/api/auth/email`, `/api/oauth/[provider]/url`, `/api/oauth/logout`, `/api/me` | Email auth via Supabase Auth, OAuth PKCE/URL starters for Google, Discord, GitHub, Twitch, YouTube; portable public Player Pass slug page. | **BLOCKED** for real OAuth E2E (external provider redirects/test users needed) |
| **FIXLOOP (Bug Tracking & Triage)** | `/fixloop` | `/api/issues` | Submit bug reports (web or in-game `/sqreport`), F8 error trace parsing, clustering, comments (public/internal/dev channel), author edit/delete (FIXED), bulk triage, verification chain, tracking token unlock. | **PASS** (TS fixed, HTTP 200) |
| **Server OS** | `/servers`, `/status/[slug]` | `/api/servers`, `/api/integrations/fivem`, `/api/integrations/fivem/download` | Server directory, `server.cfg` load-order & secret auditor, installed stack matrix, public status page, FiveM companion resource ZIP download (secret kept server-side). | **PASS** (HTTP 200, package tests PASS) |
| **Developer Workbench & Resources** | `/developers`, `/embed/resource/[slug]` | `/api/resources`, `/api/resources/upload`, `/api/resources/download/[releaseId]` | Resource listings, SemVer releases, compatibility tests, benchmarks, `planTierRequired` gating across all 7 plans (FIXED), strict download auth (401/403 IDOR/entitlement checks). | **PASS** (SEC-DL-01..06 PASS) |
| **Creator Hub & OBS Bridge** | `/creators`, `/campaigns/[slug]`, `/overlay/campaign/[slug]`, `/overlay/obs/[token]` | `/api/clips`, `/api/integrations/obs/*`, `/api/integrations/twitch/sync`, `/api/integrations/youtube/*` | Campaigns, Clip Studio drafts, YouTube `youtube.readonly` transcript search, OBS WebSocket v5 bridge pairing & live overlay tokens. | **PASS** (Unit/OBS tests PASS) / **NOT TESTED** live OBS/Twitch/YouTube |
| **Communities, Events & Tickets** | `/communities` | `/api/communities` | Public/private communities, onboarding rules, events + RSVPs, Discord guild/bot sync, support tickets with fixed row-object auth in `delete_ticket` (FIXED). | **PASS** (TS fixed, HTTP 200) |
| **Messages & Notifications** | `/messages`, `/notifications` | `/api/messages`, `/api/activity` | Direct messages, friend requests, unread counters, notification popover with deep-link routing. | **PASS** (HTTP 200) |
| **3D Asset Studio (Blender)** | `/workspace` | `/api/integrations/blender/*` | Blender 4.2+ extension download, OAuth device/auth authorize/token flow, magic-byte validated uploads + SHA-256 + signed URL downloads. | **PASS** (STAGE-INFRA-02 PASS) / **SKIPPED** live DB upload test |
| **Managed Hosting Ops** | `/workspace` | `/api/ecosystem`, `/api/integrations/managed/agent-download` | Managed hosting provider portal, client hosting SLA plans, companion agent ZIP download, org plan override (Admin-only UI + API now match!). | **PASS** (RBAC mismatch fixed) |
| **Platform Administration** | `/workspace` (Network Admin workspace) | `/api/admin` | Strictly separated from Enterprise Owner & Community Moderator. User management, suspension/ban, role assignment, moderation reports, audit logs. | **PASS** (SEC-RBAC-01/02 PASS) |
| **Billing & Quotas (Whop)** | `/billing`, `/settings` | `/api/billing/catalog`, `/api/billing`, `/api/billing/webhook/whop` | Single Whop product (`SIDEQUEST NETWORK Membership`) with 7 monthly USD variants. Role-aware filtering, seat-role zero checkout, raw-body webhook signature verification, idempotent renewal dedup, server-authoritative renewal pricing & FSM sync (FIXED). | **BLOCKED** for live payment E2E (pending DB migrations `0011`/`0012` + 4 Whop env vars) |

---

## 4. How Whop Payment Works End-to-End (And Why It Is Correct)

1. **Single Product, Seven Variants:**
   - Whop holds **one** product: `SIDEQUEST NETWORK Membership` (`WHOP_PRODUCT_ID`).
   - Inside it are **exactly 7 monthly USD variants**: `free ($0)`, `player_plus ($2.99)`, `creator ($9)`, `community ($15)`, `developer ($19)`, `server ($29)`, `business ($99)`.
   - Zero per-role subscriptions, zero seat add-ons, zero top-ups or auto-top-ups in v1.
2. **Checkout Initiation (`POST /api/billing`, `action: 'create_checkout'`):**
   - Ignores any client-supplied price, currency, quota, or role.
   - Verifies workspace ownership in PostgreSQL (`resolveWorkspaceAccess`), blocks invited team/staff/moderator seats (`403`), prevents duplicate active subscriptions on the same workspace (`409`), and verifies DB-resolved role ↔ plan eligibility (`403`).
   - For `free`, activates directly without hitting Whop.
   - For paid plans, checks `adapter.getMissingConfigVars(planId)` (fails closed with `503` if incomplete), inserts a `pending` `billing_orders` row with the **server-quoted** price, creates a Whop Checkout Configuration, and returns `checkoutUrl`.
   - The `redirect_url` (`/billing?order=...&returned=1`) is **strictly UX only** — access is NEVER granted from URL return params.
3. **Webhook Verification (`POST /api/billing/webhook/whop`):**
   - Reads **raw body** (`req.text()`) and verifies Standard Webhooks signature via Whop SDK `unwrapWebhook()`. Unsigned/forged/tampered/stale requests are rejected immediately (`503` unconfigured / `401` invalid).
   - Inserts `event_key` into `billing_webhook_events` first (`ON CONFLICT DO NOTHING`) to stop replay/duplicate deliveries atomically.
   - Re-fetches payment/membership directly from Whop API (`retrievePayment` / `retrieveMembership`).
   - For renewals, quotes the expected order amount from the **server catalog** (`resolvePlanById`) rather than blindly trusting webhook payload amounts (fixed in this pass).
   - Validates payment ID ownership, amount, currency (`USD`), plan variant ID, workspace scope, and user mismatch via `verifyWhopPaymentAgainstOrder()`.
   - Grants active subscription + refreshes all **15** `quotaBalances` metrics + creates invoice + notification + audit log.
   - On `membership.*` updates, validates status transition via `transitionSubscriptionStatus()` and syncs `quotaBalances` limits if the variant changed (fixed in this pass).
4. **Cancellation (`POST /api/billing`, `action: 'cancel_subscription'`):**
   - Calls Whop SDK `memberships.cancel({ cancel_at_period_end: true })`. User keeps paid access until the end of the current paid period; no abrupt lockout or hidden fees.
5. **Quota Engine (No Top-Ups / No Data Deletion):**
   - 15 metrics tracked per workspace cycle. Warnings at **80%** and **95%**; at **100%**, only new quota-consuming actions pause with an upgrade modal (zero auto-charge, zero deletion).

---

## 5. All 15 User Types — Experience & Plan Mapping

| # | User Type | Scope | Visible Plans on `/billing` | Monthly Price | Included Seat? | Separate Checkout? |
|---|-----------|-------|-----------------------------|---------------|----------------|--------------------|
| 1 | **Player** | `personal` | Free, Player Plus | $0 / $2.99 | No | Optional (`player_plus`) |
| 2 | **Server Owner** | `server` | Free, Server | $0 / $29 | No | Yes (workspace owner) |
| 3 | **Server Staff** | `server` | *None (Included Seat Banner)* | $0 (covered) | **Yes** | **Blocked (403)** |
| 4 | **Server Administrator** | `server` | *None (Included Seat Banner)* | $0 (covered) | **Yes** | **Blocked (403)** |
| 5 | **Developer** | `organization` | Free, Developer | $0 / $19 | No | Yes (workspace owner) |
| 6 | **Developer Team Member** | `organization` | *None (Included Seat Banner)* | $0 (covered) | **Yes** | **Blocked (403)** |
| 7 | **Creator** | `personal` | Free, Creator | $0 / $9 | No | Optional (`creator`) |
| 8 | **Streamer** | `personal` | Free, Creator | $0 / $9 | No | Optional (`creator`) |
| 9 | **Community Owner** | `community` | Free, Community | $0 / $15 | No | Yes (workspace owner) |
| 10 | **Community Moderator** | `community` | *None (Included Seat Banner)* | $0 (covered) | **Yes** | **Blocked (403)** |
| 11 | **3D Artist** | `organization` | Free, Developer | $0 / $19 | No | Yes (workspace owner) |
| 12 | **Asset Team Member** | `organization` | *None (Included Seat Banner)* | $0 (covered) | **Yes** | **Blocked (403)** |
| 13 | **Managed Provider** | `organization` | Free, Business | $0 / $99 | No | Yes (workspace owner) |
| 14 | **Provider Support Agent** | `organization` | *None (Included Seat Banner)* | $0 (covered) | **Yes** | **Blocked (403)** |
| 15 | **Enterprise Organization Owner** | `organization` | Free, Business | $0 / $99 | No | Yes (workspace owner) |

*Note: Multi-role users who hold a personal plan (`player_plus` or `creator`) AND own a separate workspace (`server` / `community` / `organization`) can hold both cleanly without duplicate billing on the same workspace. Team seat members viewing their Personal Account only see optional personal `Player Plus` and a clear banner confirming their team seat is already covered.*

---

## 6. Exact Verification Matrix (PASS / FAIL / BLOCKED / NOT TESTED)

| Check | Result | Evidence |
|-------|--------|----------|
| TypeScript (`npx tsc --noEmit`) | **PASS** | Run after final edit (0 errors). |
| Production Build (`compile_applet`) | **PASS** | Run after final edit (`next build --turbopack`). |
| ESLint (`lint_applet`) | **PASS** | Run after final edit (`eslint .`). |
| Security & Billing Unit/Integration Tests (`tsx --test`) | **PASS** | 18/18 passed (`WHOP-*`, `QUOTA-*`, `SEC-*`). |
| Ecosystem & Package Tests (`node --test`) | **PASS** | 88 pass, 0 fail, 7 skipped (missing CLI `DATABASE_URL`). |
| Live HTTP Page Probes (16 core routes) | **PASS** | All returned HTTP 200. |
| Auth Guards (`/api/billing` GET/POST unauth) | **PASS** | HTTP 401. |
| Unsigned Whop Webhook (`POST /api/billing/webhook/whop`) | **PASS** | HTTP 503 (fail-closed). |
| Removed Konnect Stub (`GET /api/billing/webhook/konnect`) | **PASS** | HTTP 404. |
| Live Whop Sandbox Checkout / Renewal / Cancel / Refund | **BLOCKED** | Missing `WHOP_ACCOUNT_ID`, `WHOP_WEBHOOK_SECRET`, `WHOP_PRODUCT_ID`, `WHOP_PLAN_ID_FREE` and DB migrations `0011`/`0012`. |
| Live DB Billing Table Persistence & RLS Enforcement | **BLOCKED** | `billingSchemaReady: false` (8 tables missing on Supabase DB). |
| Live OAuth Flows (Google / Discord / GitHub / Twitch / YouTube) | **NOT TESTED** | Requires real external provider credentials & interactive Staging user login. |
| Interactive Browser Screenshot Walkthrough (this final pass) | **NOT TESTED** | `playwright-cli` hung inside the container daemon and caused an RPC timeout reset; all UI changes verified via TypeScript, ESLint, Next.js build, SSR HTML, and role-view unit tests (`WHOP-ROLE-VIEW-01`). |

---

## 7. Exact Manual Steps Remaining for You (Action Checklist)

1. **Run Supabase Migrations on Staging First (NOT Production):**
   - Execute `migrations/0011_security_admin_billing_quotas.sql`
   - Execute `migrations/0012_whop_7_plans_billing.sql`
   - Confirm `GET /api/health` returns `"billingSchemaReady": true` and `"missingBillingTables": []`.
2. **Add the 4 Missing Whop Server Environment Variables:**
   - `WHOP_ACCOUNT_ID` (your Whop company/account ID)
   - `WHOP_WEBHOOK_SECRET` (Standard Webhooks secret from Whop Dashboard)
   - `WHOP_PRODUCT_ID` (the single `prod_...` ID for **SIDEQUEST NETWORK Membership**)
   - `WHOP_PLAN_ID_FREE` (the `plan_...` ID for the `$0` variant inside that same product)
   - Also double-check `WHOP_ENV=sandbox` while testing on Staging.
3. **Run the Admin Variant Integrity Check:**
   - Sign in as your `SIDEQUEST Administrator` account → open `/billing` → click **Verify Whop Variants**.
   - Confirm it reports **7/7 variants matched** under the single `WHOP_PRODUCT_ID` at exact monthly USD prices (`$0, $2.99, $9, $15, $19, $29, $99`).
4. **Register the Whop Webhook Endpoint:**
   - In Whop Dashboard → Webhooks, point to: `<YOUR_APP_URL>/api/billing/webhook/whop`
   - Subscribe to: `payment.*`, `refund.*`, `dispute.*`, `membership.*`.
5. **Create Staging Test Accounts & Run Live Sandbox E2E:**
   - Create/assign the first `SIDEQUEST Administrator` account (database currently has 0 users).
   - Test at minimum: Player (`free` → `player_plus`), Server Owner (`server`) + invited Server Staff (verify zero checkout / `403`), Creator (`creator`), Community Owner (`community`) + Moderator (verify `403`), cancellation at period end, duplicate webhook replay, and refund status sync.
