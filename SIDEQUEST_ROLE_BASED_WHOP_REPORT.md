# SIDEQUEST NETWORK — Role-Based Pricing Display & Whop Payment Integration Report

**Generated:** 2026-12-19  
**Environment:** Local Dev / Staging Pre-Check (`http://127.0.0.1:3000`)  
**Whop Mode:** `unconfigured` (no fake IDs, no simulated paid checkouts)

---

## 1. One Whop Product & Seven Pricing Options (Variants)

**Single Whop Product Name:** `SIDEQUEST NETWORK Membership`

| Item | Env Var (Server-Only) | Expected Price (USD / mo) | Status |
|---|---|---|---|
| Product ID | `WHOP_PRODUCT_ID` | Single parent product (`prod_...`) | **BLOCKED** — awaiting real ID from Whop dashboard |
| Free | `WHOP_PLAN_ID_FREE` | `$0` (activates internally without paid checkout) | **BLOCKED** — awaiting real `plan_...` ID |
| Player Plus | `WHOP_PLAN_ID_PLAYER_PLUS` | `$2.99` | **BLOCKED** — awaiting real `plan_...` ID |
| Creator | `WHOP_PLAN_ID_CREATOR` | `$9` | **BLOCKED** — awaiting real `plan_...` ID |
| Community | `WHOP_PLAN_ID_COMMUNITY` | `$15` | **BLOCKED** — awaiting real `plan_...` ID |
| Developer | `WHOP_PLAN_ID_DEVELOPER` | `$19` | **BLOCKED** — awaiting real `plan_...` ID |
| Server | `WHOP_PLAN_ID_SERVER` | `$29` | **BLOCKED** — awaiting real `plan_...` ID |
| Business | `WHOP_PLAN_ID_BUSINESS` | `$99` | **BLOCKED** — awaiting real `plan_...` ID |

Additional required server secrets: `WHOP_API_KEY`, `WHOP_ACCOUNT_ID`, `WHOP_WEBHOOK_SECRET`, `WHOP_ENV` (`sandbox` for testing).  
No `prod_...` or `plan_...` IDs were invented.

**Single-Product Verification Helper:** `WhopPaymentAdapter.verifyCatalogVariantsAgainstProduct()` and `validateWhopVariantSpec()` in `src/lib/billing/provider.ts` verify via `@whop/sdk` `client.variants.retrieve({ id })` that every configured `plan_...`:
- Starts with `plan_`
- Belongs to `WHOP_PRODUCT_ID`
- Uses `usd` currency
- Uses monthly recurring `renewal` billing (`28–31` days) for paid plans
- Matches exact integer minor-unit price from the server catalog

---

## 2. 15 User Types → 7 Plans Mapping & Role-Aware Display

| # | User Type | Allowed Plans Displayed | Seat Rule | Server Checkout Enforcement |
|---|---|---|---|---|
| 1 | Player | `free` ($0) / `player_plus` ($2.99) | Personal (coexists with workspace plans) | PASS |
| 2 | Server Owner | `free` ($0) / `server` ($29) | Single Billing Owner for server | PASS |
| 3 | Server Staff | *None on server workspace* | Included seat in Server plan — **no checkout button** | PASS (403 blocked) |
| 4 | Server Administrator | *None on server workspace* | Included seat in Server plan — **no checkout button** | PASS (403 blocked) |
| 5 | Developer | `free` ($0) / `developer` ($19) | Single Billing Owner for org | PASS |
| 6 | Developer Team Member | *None on org workspace* | Included seat in Developer plan — **no checkout button** | PASS (403 blocked) |
| 7 | Creator | `free` ($0) / `creator` ($9) | Personal creator scope | PASS |
| 8 | Streamer | `free` ($0) / `creator` ($9) | Personal creator scope (OBS sessions) | PASS |
| 9 | Community Owner | `free` ($0) / `community` ($15) | Single Billing Owner for community | PASS |
| 10 | Community Moderator | *None on community workspace* | Included seat in Community plan — **no checkout button** | PASS (403 blocked) |
| 11 | 3D Artist | `free` ($0) / `developer` ($19) | Shares Developer plan | PASS |
| 12 | Asset Team Member | *None on org workspace* | Included seat in Developer plan — **no checkout button** | PASS (403 blocked) |
| 13 | Managed Provider | `free` ($0) / `business` ($99) | Single Billing Owner for org | PASS |
| 14 | Provider Support Agent | *None on org workspace* | Included seat in Business plan — **no checkout button** | PASS (403 blocked) |
| 15 | Enterprise Organization Owner | `free` ($0) / `business` ($99) | Single Billing Owner for org | PASS |

---

## 3. Where & When Prices Appear

- **Onboarding (`src/components/AuthPortalModal.tsx`):** Role selector explicitly states every new account starts on **Free ($0/mo)**; Checkout never opens automatically.
- **Settings (`src/components/MessagesAndProfileViews.tsx`):** Legacy 3-tier block replaced with role-aware single-product **Billing & Subscription** card linking to `/billing` (`Settings > Billing`). Admin tier override buttons are restricted to `SIDEQUEST Administrator` / `SIDEQUEST Moderator`.
- **Settings > Billing (`/billing`, `src/components/BillingView.tsx`):**
  - Displays ONLY the relevant Free + paid plan for the user's DB-verified role or selected active workspace (no "Compare All 7 Plans" dump).
  - Included seat roles see an **Access Included in Workspace Subscription** card with **zero checkout buttons**.
  - Multi-workspace users switch workspaces via dropdown (`servers`, `organizations`, `communities`, plus `Personal Account`).
  - Displays current plan, monthly price, status, next renewal date, and **Cancel Renewal** for workspace Billing Owners.
  - Displays usage quota bars with **80% warning**, **95% important warning**, and **100% hard-stop** links opening `UpgradeModal`.
- **Contextual Upgrade Modal (`src/components/UpgradeModal.tsx`):** Reusable modal showing restricted feature/quota metric, reason, current plan, single required plan + exact monthly price, no-auto-charge/no-data-deletion notice, and explicit click-to-upgrade action (or "Ask Workspace Billing Owner" for seat roles).

---

## 4. Verification Matrix

| Check | Result | Evidence |
|---|---|---|
| Unit & Security Tests (`tests/security-phase1.test.ts` + `tests/billing-and-quotas.test.ts`) | **PASS** | `18/18 PASS` (includes `WHOP-ROLE-VIEW-01` across all 15 personas + `WHOP-SINGLE-PROD-01`) |
| Legacy Suite (`node --test`) | **PASS** | Executed post-change (see final turn summary) |
| `compile_applet` & `lint_applet` | **PASS** | Build succeeded; ESLint 0 errors / 0 warnings |
| TypeScript (`npx tsc --noEmit`) | **PASS** (0 errors in touched billing/UI files) | 2 pre-existing unrelated errors remain in `app/api/communities/route.ts` and `app/api/issues/route.ts` |
| Live HTTP Probes | **PASS** | `GET /api/health` reports `whopProductName`, `productIdConfigured: false`, `billingSchemaReady: false`; `GET /api/billing` unauth → `401` |
| Playwright Browser Check (`1440×900` & `360×800`) | **PASS** | Player shows exactly 2 cards (`Free`, `Player Plus`); `Community Moderator` & `Server Staff` show 0 cards + Included Seat banner; `Managed Provider` shows `Free`, `Business`; `overflowX: false`; 0 console errors/warnings |
| Live DB Migrations `0011` & `0012` | **BLOCKED** | Not yet executed on connected Supabase DB (`billingSchemaReady: false`) |
| 15-Persona Live Authenticated Staging E2E | **BLOCKED** | Blocked pending Staging DB migrations `0011`/`0012` + test accounts |
| Real Whop Sandbox Checkout & Webhook E2E | **BLOCKED** | Blocked pending `WHOP_API_KEY`, `WHOP_ACCOUNT_ID`, `WHOP_WEBHOOK_SECRET`, `WHOP_PRODUCT_ID`, and all 7 `WHOP_PLAN_ID_*` |
| Core Secrets (`SESSION_SECRET`, `INTEGRATION_ENCRYPTION_KEY`) | **BLOCKED** | Reported missing by `/api/health` (`stagingReady: false`) |

---

## 5. Required Next Steps to Unblock Live Sandbox Testing

1. Confirm target Supabase database is **Staging**, then execute `supabase/migrations/0011_*.sql` and `0012_whop_7_plans_billing.sql` in order.
2. In Whop Dashboard (Sandbox), create ONE product named **SIDEQUEST NETWORK Membership** with the 7 variants (`$0, $2.99, $9, $15, $19, $29, $99`).
3. Provide the server env vars: `WHOP_ENV=sandbox`, `WHOP_API_KEY`, `WHOP_ACCOUNT_ID`, `WHOP_WEBHOOK_SECRET`, `WHOP_PRODUCT_ID`, `WHOP_PLAN_ID_FREE`, `WHOP_PLAN_ID_PLAYER_PLUS`, `WHOP_PLAN_ID_CREATOR`, `WHOP_PLAN_ID_COMMUNITY`, `WHOP_PLAN_ID_DEVELOPER`, `WHOP_PLAN_ID_SERVER`, `WHOP_PLAN_ID_BUSINESS`, `SESSION_SECRET`, `INTEGRATION_ENCRYPTION_KEY`.
4. Run `verifyCatalogVariantsAgainstProduct()` and execute authenticated 15-persona Sandbox checkout/webhook/renewal/cancellation tests.
