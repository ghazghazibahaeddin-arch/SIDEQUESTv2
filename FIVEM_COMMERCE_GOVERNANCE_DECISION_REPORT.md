# SIDEQUEST NETWORK — FiveM Direct Commerce, Whop Billing & Resource Protection Decision Report

**Date:** 2026-12-22  
**Environment:** Staging (`http://127.0.0.1:3000`, `stagingReady: true`, `billingSchemaReady: true`)  
**Production Changes:** None (0 live payments, 0 production deployments)  
**Overall Commercial Release Status:** `BLOCKED_PENDING_CFX_APPROVAL`

---

## 1. What Whop Can Support vs. What Remains Blocked

- **Currently Active & Unchanged (SIDEQUEST SaaS):** Whop continues to power the 7 recurring SIDEQUEST SaaS plans (`free`, `player_plus`, `creator`, `community`, `developer`, `server`, `business`) via `@whop/sdk`, raw-body Standard Webhooks (`app/api/billing/webhook/whop/route.ts`), and `billing_subscriptions` / `billing_orders`.
- **Technically Prepared (Gated):** One-time `$15.00 USD` (`1500` cents) server-authoritative checkout guard (`src/lib/commerce/whop-resource-checkout.ts`) and customer library separation (`app/api/commerce/library/route.ts`).
- **Strictly Blocked:** Live direct Whop checkout for FiveM resources, live Whop License Key activation, and automatic entitlement issuance remain hard-blocked (`403 BLOCKED_PENDING_CFX_APPROVAL`) until written Cfx.re / Rockstar approval is logged and Sandbox tests pass.

## 2. Official Cfx.re / Rockstar Policy Boundary

- Official Cfx.re documentation designates **Tebex** as the exclusive monetization partner for FiveM servers and resources.
- **Cfx.re Asset Escrow** supports encrypting Lua 5.4 (`lua54 'yes'`), `.yft`, `.ydd`, and `.ydr` files via the official Cfx.re Portal, with distribution documented through Tebex packages.
- **NUI files** (HTML/CSS/JS/media) are **not supported** by Cfx.re Asset Escrow and remain unencrypted.
- Two independent feature gates enforce this policy in `src/lib/commerce/cfx-policy-gate.ts`:
  1. `FIVEM_DIRECT_WHOP_PAYMENT_APPROVED` (default `false`)
  2. `FIVEM_NON_TEBEX_ESCROW_DISTRIBUTION_APPROVED` (default `false`)
- Setting either flag to `true` alone is **never sufficient** — a complete, non-expired written `CfxApprovalRecord` covering that exact requirement is mandatory. Approval for one never unlocks the other.

## 3. Architecture Separation (SaaS vs. Digital Tools vs. FiveM Resources vs. Cfx Entitlements)

| Product Class | Backend Table / Module | Current State |
| :--- | :--- | :--- |
| `saas_subscription` | `billing_subscriptions`, `billing_orders` (existing) | Active on existing Whop infrastructure (untouched) |
| `digital_tool` | Existing studio / SaaS entitlements | Unchanged |
| `fivem_resource_purchase` | `commerce_resource_products`, `commerce_resource_orders` (`0015`) | Schema ready (migration not auto-applied), checkout blocked |
| `cfx_asset_entitlement` | Never auto-granted by Whop SaaS or unverified purchase | Remains `unverified` until official Cfx confirmation |

Canceling a SIDEQUEST SaaS subscription never revokes a separately authorized FiveM purchase, and holding a SaaS plan never grants a Cfx Asset Entitlement.

## 4. What Is Implemented vs. Blocked

**Implemented & Verified:**
- Dual-gate legal policy evaluator (`src/lib/commerce/cfx-policy-gate.ts`).
- Server-authoritative `$15.00 USD` (`1500` cents) checkout blocker ignoring client `priceMinor` / `variantId` tampering (`src/lib/commerce/whop-resource-checkout.ts`, `app/api/commerce/resources/checkout/route.ts`).
- Honest Code Protection & Asset Escrow Classifier with secret leak scanner (`src/lib/commerce/protection-report.ts`).
- Additive RLS-enabled SQL schema `supabase/migrations/0015_fivem_commerce_governance.sql` (5 tables: `cfx_approval_records`, `commerce_resource_products`, `commerce_resource_waitlist`, `commerce_resource_orders`, `commerce_license_audit_log`).
- Backend APIs: `/api/commerce/resources`, `/api/commerce/resources/checkout`, `/api/commerce/resources/waitlist`, `/api/commerce/library`, `/api/admin/commerce`.
- Storefront UI (`/resources/collection`) with Cfx gate banner, honest per-file Escrow breakdown, changelog/support tabs, and working **Join Launch Waitlist** form (zero fake buy buttons).
- Admin Commerce Governance Console (`/admin/commerce`) linked from `PlatformAdminPanel.tsx` (`SIDEQUEST Administrator` RBAC, browser cannot flip Cfx flags).
- Regression tests (`tests/commerce-governance.test.ts` — 9 new tests; **53/53** total tests passing).

**Blocked / Pending Manual Action:**
- Applying `supabase/migrations/0014_fivem_studio.sql` and `0015_fivem_commerce_governance.sql` to Staging Supabase (until applied, waitlist returns `503 setupRequired: true` honestly).
- Written Cfx.re / Rockstar approval covering Whop payments and non-Tebex Asset Escrow distribution.
- Live external FXServer boot & in-game tests for the 3 built Wave 1 resources.
- Official Cfx Portal Asset Escrow packaging and Sandbox one-time Whop variant mapping.

## 5. Code Protection & Asset Escrow Classification Status

- **Wave 1 Built Resources Checked (`sq_startup_planner`, `sq_event_guard`, `sq_inventory_audit`):**
  - All 3 classify as **`Escrow Eligible (Partial)`** (`escrow_candidate_partial`).
  - **0 secret leaks** detected across all 3 resources.
  - `server.lua` / `client.lua` (with `lua54 'yes'`) are **eligible** for Cfx Asset Escrow when uploaded to the official Cfx Portal.
  - `fxmanifest.lua`, `config.lua` (`escrow_ignore`), `README.md`, SQL, and any future NUI assets (`.html`, `.css`, `.js`, images/audio) remain **unencrypted**.
- The platform never claims obfuscation is encryption and never displays a "Fully Protected" badge.
- Local static inspection cannot encrypt files — actual Escrow encryption happens solely inside the official Cfx.re Portal.

## 6. Future Supplementary Whop License Policy (Inactive)

- Remains **strictly inactive** while `BLOCKED_PENDING_CFX_APPROVAL`.
- Designed strictly as **supplementary** (never replaces Cfx Asset Entitlement).
- Server-side validation only; zero `WHOP_API_KEY` or signing secrets in client/FiveM code.
- Raw keys are never required to be stored at rest (`key_hash` SHA-256 column in `commerce_license_audit_log`).
- No IP-only locks; supports VPS transfer resets with audit logging.

## 7. Security & Tampering Verification

| Test / Probe | Result |
| :--- | :--- |
| `tsc --noEmit` | Exit 0 (0 errors) |
| `npx --yes tsx --test tests/*.test.ts` | **53/53 PASS** (includes 9 new commerce governance tests) |
| `compile_applet` + `lint_applet` | Both succeeded (0 errors, 0 warnings) |
| `GET /api/health` | `200` (`stagingReady: true`, `billingSchemaReady: true`) |
| `GET /resources/collection` | `200` |
| `GET /admin/commerce` | `200` |
| `GET /api/commerce/resources` | `200` (`BLOCKED_PENDING_CFX_APPROVAL`, `directWhopSaleAllowed: false`, `priceMinor: 1500`) |
| `GET /api/commerce/resources?slug=sq_event_guard` | `200` (`Escrow Eligible (Partial)`, `secretFindings: 0`, `escrowEligibleCount: 2`) |
| `POST /api/commerce/resources/checkout` (unauth, `priceMinor: 1`) | `401 Authentication required.` |
| `GET /api/commerce/library` (unauth) | `401 Authentication required.` |
| `GET /api/admin/commerce` (unauth) | `401 Authentication required.` |
| `POST /api/admin/commerce` (`enable_direct_whop`, unauth) | `401 Authentication required.` |
| `POST /api/commerce/resources/waitlist` (invalid email) | `400 Provide a valid email address...` |

## 8. Sandbox / Production Payment Status

- **Live FiveM Resource Payments:** **NONE executed** (blocked at policy gate).
- **Fabricated Orders / Licenses / Entitlements:** **NONE created**.
- **Existing Whop SaaS Billing:** **Unchanged and operational** on Staging (`billingSchemaReady: true`).

## 9. Remaining Manual Steps Before Any Commercial Launch

1. Apply `supabase/migrations/0014_fivem_studio.sql` and `supabase/migrations/0015_fivem_commerce_governance.sql` to Staging (after operator review).
2. Obtain written Cfx.re / Rockstar determination covering (a) Whop one-time payments and (b) non-Tebex Asset Escrow distribution — or route distribution exclusively through official Tebex + Cfx Escrow.
3. Run the 3 Wave 1 resources on a real staging FXServer instance and log boot/in-game verification results.
4. Only after legal approval exists, insert the verified `cfx_approval_records` row, configure per-resource Whop Sandbox variants, and verify full Sandbox checkout/refund/dispute/webhook lifecycle.

## 10. Final Compliance Decision

**Status:** `BLOCKED_PENDING_CFX_APPROVAL`  
SIDEQUEST now operates cleanly as the unified storefront, documentation hub, protection auditor, waitlist portal, customer library, and admin governance console for original FiveM resources — while keeping existing Whop SaaS subscriptions untouched and refusing to bypass or misrepresent Cfx.re / Rockstar monetization or Asset Escrow rules.
