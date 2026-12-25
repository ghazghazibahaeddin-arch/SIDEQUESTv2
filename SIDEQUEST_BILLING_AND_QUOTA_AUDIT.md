# SIDEQUEST NETWORK — Billing & Quota Audit

## 1. Pricing Catalog (Preliminary, Server-Side Integer USD Cents)
Implemented in `src/lib/billing/catalog.ts` and exposed read-only at `GET /api/billing/catalog`.
- Covers **15 user types × 3 monthly tiers** (`45` SKUs) using integer USD minor units (no floats).
- Team seat SKUs (`isPerSeat: true`) multiply server-side by validated quantity (`1..500`).
- Deduplication guard (`evaluateWorkspaceBillingDedup`) prevents double-charging invited seat members or duplicating active workspace plans.
- Browser-supplied prices, currencies, and user IDs are ignored on checkout creation.

## 2. Payment Provider Adapter — Konnect Tunisia API v2
Implemented in `src/lib/billing/provider.ts` and `app/api/billing/webhook/konnect/route.ts`.
- **Base URLs:** Sandbox `https://api.sandbox.konnect.network/api/v2`, Live `https://api.konnect.network/api/v2`.
- **Checkout:** `POST /payments/init-payment` with server-generated `orderRef`, integer minor amount, `silentWebhook: true`.
- **Webhook (`GET` & `POST`):** Always verifies payment status server-to-server via `GET /payments/:paymentRef` before granting entitlements.
- **Explicit Honest Capability Flags:**
  - `supportsAutomatedRecurring: false` (Konnect automated recurring requires a specific merchant agreement).
  - `supportsProgrammaticRefund: false` (public v2 docs do not expose a universal automated refund endpoint for all wallets).
- **Live Configuration Status:** **`BLOCKED`** — `KONNECT_API_KEY`, `KONNECT_RECEIVER_WALLET_ID`, and (if charging in `TND`) `KONNECT_USD_TO_TND_MILLIMES_RATE` are not set in this environment. No simulated/fake payments are enabled.

## 3. Payment Integrity & Subscription Lifecycle
- Tested via `tests/billing-and-quotas.test.ts` (`PASS`, unit level):
  - Payment Success, Payment Failure (`past_due`), Cancelled Checkout, Pending Payment, Duplicate Webhook (idempotent), Invalid Reference, Foreign Payment Reference, Order Ref Mismatch, Amount Mismatch, Currency Mismatch, Refund, Dispute.
  - 8-state subscription lifecycle transitions (`pending`, `trialing`, `active`, `past_due`, `canceled`, `expired`, `refunded`, `disputed`).
  - User data is never deleted on payment failure.
- **Live Sandbox Verification:** **`BLOCKED`** pending Konnect Sandbox credentials and migration `0011`.

## 4. Atomic Quota Engine
- Implemented in `src/lib/billing/quotas.ts` (pure logic) and `src/lib/billing/quota-store.ts` (PostgreSQL transaction + idempotent `operation_id` + conditional `UPDATE ... WHERE used_value + delta <= limit_value + topup_value`).
- Alerts at **80%** and **95%**, hard stop (`HTTP 402`) at **100%**.
- Opt-in **Auto Top-up** requires explicit positive monthly spend cap; blocks charges exceeding cap.
- **Live Database Concurrency Test:** **`BLOCKED`** pending execution of migration `0011` on Supabase Staging.
