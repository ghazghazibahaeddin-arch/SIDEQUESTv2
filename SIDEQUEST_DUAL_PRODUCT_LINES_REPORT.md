# SIDEQUEST — Dual Product Lines Architecture & Verification Report

**Date:** 2026-12-22  
**Environment:** Staging (`http://127.0.0.1:3000`, `stagingReady: true`)  
**Production Changes:** None (0 live payments, 0 production deployments)

---

## 1. Two Strictly Separated Product Lines

| Attribute | Product Line 1: Free FiveM Resources | Product Line 2: Standalone Developer Products |
| :--- | :--- | :--- |
| **Route** | `/resources/collection` (and Studio tab 2) | `/developer-products` (and Studio tab 3) |
| **Visual Identity** | Emerald (`FREE · MIT`) | Indigo (`$15 · Standalone Tool`) |
| **Target Runtime** | Installed directly inside FXServer | Independent Web Studio / Windows Desktop Agent |
| **Price & License** | **$0 / Free / MIT Open Source** | **$15 USD One-Time via Whop** |
| **Whop License / Locks** | **NONE** (Zero Whop keys, zero obfuscation, zero remote code loading) | Server-side SHA-256 key verification & device binding |
| **Cfx Entitlement** | N/A (free readable source) | `false` — never grants Cfx Asset Entitlement |
| **Catalog Scope** | **4 built Wave 1 resources** (`sq_bridge`, `sq_startup_planner`, `sq_event_guard`, `sq_inventory_audit`) + 96 blueprints = 100 total | **100 unique tools** across **10 categories × 10 tools** (**10 built Wave 1** + **90 planned concepts**) |

Existing SIDEQUEST SaaS subscriptions (`billing_subscriptions`) remain completely untouched and separate from both lines.

---

## 2. Implemented Modules & Packages

- **Free Open-Source `sq_bridge` (`packages/sidequest-resources/sq_bridge/`):**
  - `fxmanifest.lua`, `config.lua`, `server.lua`, `README.md`, `LICENSE` (MIT), `CHANGELOG.md`.
  - Read-only heartbeat, server identity, basic health, resource metadata, ACE-guarded `sq_bridge_status`.
  - Zero secrets, zero remote commands, zero remote code loading, zero Whop locks.
- **Shared Engine Upgrades (`src/lib/fivem-studio/`):**
  - `performance-lab.ts`: static Lua `Wait(0)`, infinite-loop, `GetGamePool`, hot-loop net-event detector + FXServer `resmon` log parser.
  - `sql-analyzer.ts`: SQL concatenation, legacy `mysql-async`, `SELECT *`, unsafe `DROP/TRUNCATE` / missing `WHERE`.
  - `release-checker.ts`: `fxmanifest.lua`, SemVer, `README.md`, `LICENSE`, `CHANGELOG.md`, `lua54 'yes'`.
  - Wired into `POST /api/fivem-studio/analyze`.
- **100 Standalone Developer Products (`src/lib/dev-products/`):**
  - `types.ts` + `catalog.ts` (`SQD-001`..`SQD-100`, 10 categories × 10 unique specs with `problemStatement`, `usage`, `targetUser`, `functions`, `interfaceDesign`, `testPlan`, `uniquenessProof`, `requirements`, `testResults`).
  - `licensing.ts`: SHA-256 license key & device fingerprint hashing, HMAC-SHA256 verification tokens (`DEV_LICENSE_SIGNING_SECRET`), revocation status guards.
- **Database Migration (`supabase/migrations/0016_dual_product_lines.sql`):**
  - 4 additive RLS-enabled tables: `dev_product_orders`, `dev_product_licenses`, `dev_product_devices`, `dev_product_downloads` (not auto-applied to live DB).
- **Backend APIs (`app/api/dev-products/`):**
  - `GET /api/dev-products` (catalog/filter/detail)
  - `GET /api/dev-products/purchases` (authenticated, user-isolated orders/licenses/devices/downloads)
  - `POST /api/dev-products/checkout` (server-authoritative `$15 USD`, blocks unbuilt concepts, fails closed `503` until Whop product variants configured)
  - `POST /api/dev-products/licenses/verify` (server-side SHA-256 verification, device limits, HMAC token signing)
  - `POST /api/dev-products/devices/reset` (owner device unbind/reset)
- **Desktop Agent Foundation (`packages/sidequest-desktop-agent/`):**
  - Windows-first CLI (`src/cli.mjs`) + backend-only license client (`src/license-client.mjs`).
  - Contains **zero `WHOP_API_KEY`**, zero remote code loading.
  - Note: Signed Windows `.exe` installer requires a Windows EV/Authenticode code signing certificate in CI; no binary is ever claimed impossible to reverse-engineer.
- **16-Section FiveM Workspace (`src/components/fivem-studio/FiveMStudioView.tsx`):**
  - All 16 requested sections exposed in sidebar with visual `FREE` (emerald) and `$15` (indigo) separation badges.

---

## 3. Verification Results

- `npx tsc --noEmit` → Exit `0` (0 errors)
- `npx --yes tsx --test tests/*.test.ts` → **59/59 PASS** (6 new dual-product-line tests)
- `node packages/sidequest-desktop-agent/src/cli.mjs scan ./packages/sidequest-resources/sq_bridge` → `hasManifest: true`, `waitZeroHits: []`, `riskHits: []`, `filesCount: 6`
- `compile_applet` + `lint_applet` → Both succeeded (0 errors, 0 warnings)
- Live HTTP probes (`http://127.0.0.1:3000`):
  - `GET /api/health` → `200` (`stagingReady: true`)
  - `GET /fivem-studio`, `/resources/collection`, `/developer-products` → `200`
  - `GET /api/dev-products` → `200` (`total: 100`, `built: 10`, `planned: 90`, `categoriesCount: 10`)
  - `GET /api/dev-products?slug=lua-resmon-performance-lab` → `200` (`SQD-051`, `isFiveMResource: false`)
  - `POST /api/fivem-studio/analyze` (`sq_bridge` + sample resmon) → `200` (`compat/security/perf/sql/release` all `PASS`, `perfScore: 100`, `resmonCount: 1`)
  - Unauth guards on checkout/purchases/reset → `401`
  - Invalid payload on license verify → `400`

---

## 4. Remaining Honest Gaps / Manual Steps

1. Apply `supabase/migrations/0014_fivem_studio.sql`, `0015_fivem_commerce_governance.sql`, and `0016_dual_product_lines.sql` on Staging Supabase after operator review.
2. Configure per-product Whop one-time `$15 USD` variant IDs (`WHOP_DEV_PRODUCT_SQD_*`) and `DEV_LICENSE_SIGNING_SECRET` on Staging, then verify real Whop Sandbox purchase/refund/dispute/webhook lifecycle.
3. Run external FXServer boot and in-game smoke tests on `sq_bridge`, `sq_startup_planner`, `sq_event_guard`, and `sq_inventory_audit` (currently honestly marked `NOT TESTED`).
4. Compile and Authenticode-sign the Windows Desktop Agent installer in CI.
5. Build the remaining 90 planned Developer Products and 96 free FiveM Resource blueprints in verified waves.
