# SIDEQUEST NETWORK — Whop Billing Implementation

- **SDK Installed:** `@whop/sdk` `^2.8.1` (exact installed version verified from `node_modules/@whop/sdk/package.json`)
- **Active Provider:** `whop` (`src/lib/billing/provider.ts`)
- **Retired Provider:** Konnect webhook route `app/api/billing/webhook/konnect/route.ts` now returns `410 Gone`.
- **Server-side Catalog:** `src/lib/billing/catalog.ts` (optional server-only override `WHOP_PRICES_JSON`)

## Implemented Flows

| Component | File | Status |
|---|---|---|
| Whop SDK Client (`WhopClient`, Sandbox/Production env) | `src/lib/billing/provider.ts` | **PASS** |
| Server-side Checkout (`whop.checkoutConfigurations.create`) | `app/api/billing/route.ts` | **PASS** (code/build); **BLOCKED** (live Sandbox credentials) |
| Raw-body Webhook Signature Verification (`unwrapWebhook`) | `app/api/billing/webhook/whop/route.ts` | **PASS** (unit-tested with literal UTF-8 `ws_...` bytes matching `@whop/sdk` `verifyWebhook.mjs`) |
| Webhook Event Ledger & Idempotency (`billing_webhook_events`) | `app/api/billing/webhook/whop/route.ts` | **PASS** (code + migration `0011`/`0012`); **BLOCKED** (migration pending on connected DB) |
| Membership verification (`whop.memberships.retrieve`) | `src/lib/billing/provider.ts` | **PASS** (code); **BLOCKED** (live Sandbox credentials) |
| Payment verification (`whop.payments.retrieve`) | `src/lib/billing/provider.ts` | **PASS** (code); **BLOCKED** (live Sandbox credentials) |
| Cancel renewal at period end (`whop.memberships.cancel`) | `app/api/billing/route.ts` | **PASS** (code); **BLOCKED** (live Sandbox credentials) |
| Refund / Dispute handling (no user data deletion) | `src/lib/billing/integrity.ts`, `webhook/whop/route.ts` | **PASS** (unit-tested) |
| Retired Konnect endpoint | `app/api/billing/webhook/konnect/route.ts` | **PASS** (live HTTP `410`) |
| Migration `0012_whop_7_plans_billing.sql` | `supabase/migrations/0012_whop_7_plans_billing.sql` | **PASS** (created & tested); **BLOCKED** (not yet run on Staging DB) |

## Exact Server Environment Variables Required (Secrets Manager Only)

None of these are hardcoded or prefixed with `NEXT_PUBLIC_`:

- `WHOP_API_KEY` — **MISSING** (`BLOCKED`)
- `WHOP_WEBHOOK_SECRET` — **MISSING** (`BLOCKED`, `ws_...` signing secret verified verbatim)
- `WHOP_ACCOUNT_ID` — **MISSING** (`BLOCKED`, `biz_...`)
- `WHOP_ENV` — defaults to `sandbox` (set `production` only when approved)
- `WHOP_PLAN_ID_PLAYER_PLUS` — **MISSING** (`BLOCKED`, `plan_...`)
- `WHOP_PLAN_ID_CREATOR` — **MISSING** (`BLOCKED`, `plan_...`)
- `WHOP_PLAN_ID_COMMUNITY` — **MISSING** (`BLOCKED`, `plan_...`)
- `WHOP_PLAN_ID_DEVELOPER` — **MISSING** (`BLOCKED`, `plan_...`)
- `WHOP_PLAN_ID_SERVER` — **MISSING** (`BLOCKED`, `plan_...`)
- `WHOP_PLAN_ID_BUSINESS` — **MISSING** (`BLOCKED`, `plan_...`)
- `WHOP_PRICES_JSON` — optional server-side price override JSON

## External Operational Blockers (Honest Disclosure)

- **Whop Product & Plan Setup:** Must create exactly 6 paid plans in Whop Sandbox (Free requires no Whop checkout) and map their `plan_...` IDs to the env vars above. **Status: `BLOCKED`**.
- **Whop KYC / Merchant Verification & Tunisia Payouts:** Whop account KYC approval and payout rail availability/withdrawal verification for a Tunisia-based merchant have **NOT** been verified inside this container. Do **NOT** claim live fund collection works until Whop confirms payout eligibility. **Status: `BLOCKED`**.
- **Migrations `0011` and `0012`:** Live `GET /api/health` reports `billingSchemaReady: false`. Must be applied to Staging Supabase first (never blindly to Production). **Status: `BLOCKED`**.
- **Live Sandbox Payments / Renewals / Refunds:** **Status: `NOT TESTED`** (awaiting Whop Sandbox keys).
