# SIDEQUEST NETWORK — 15-Persona E2E Acceptance Report

## Current Live Browser Verification (Playwright CLI — Unauthenticated)
Verified against `http://127.0.0.1:3000` after dev server restart:
- **`/` (`1440×900` & `360×800`):** `PASS` — clean layout, **0 console errors**, **0 hydration errors**, live migration banner accurately displays `Missing column "visibility"` because migration `0011` is not yet applied to Supabase.
- **`/billing` (`1440×900`):** `PASS` visually — renders all 15 user types with exact pricing and honest amber Konnect `BLOCKED (Awaiting Credentials)` banner. Initial load logged expected `401` on `GET /api/billing` while signed out (now fixed in `BillingView.tsx` to check `useAuth()` before fetching).
- **`/billing` (`360×800`):** Found horizontal scroll table cutoff on initial capture → fixed in `BillingView.tsx` with stacked mobile cards (`md:hidden`).
- **`scripts/verify-routes.mjs`:** **15/16 `PASS`**, **1 `FAIL`**: `GET /api/search?category=servers` returned `setupRequired: true` (`facets: {}`) because migration `0011` (`resources.visibility`) is not yet applied in the connected Supabase DB.

## 15 Real User Persona E2E Matrix (Authenticated on Staging)
> **Rule Compliance:** No fake accounts or mocked sign-in results are reported as `PASS`. Because the connected Supabase DB currently has **0 users**, migration `0011` is **not applied**, and `SESSION_SECRET` / `INTEGRATION_ENCRYPTION_KEY` / `KONNECT_*` are **not configured**, authenticated end-to-end journeys for all 15 personas are honestly marked **`BLOCKED`**.

| # | Persona | Unit/Code Coverage | Live Browser E2E (Staging) | Exact Blocker |
|---|---|---|---|---|
| 1 | Player | `PASS` (catalog + access rules) | `BLOCKED` | Missing `0011`, secrets, Konnect Sandbox |
| 2 | Server Owner | `PASS` (catalog + dedup) | `BLOCKED` | Missing `0011`, secrets, FXServer test env |
| 3 | Server Staff | `PASS` (seat pricing + dedup) | `BLOCKED` | Missing `0011`, secrets, owner workspace |
| 4 | Server Administrator | `PASS` (seat pricing + RBAC) | `BLOCKED` | Missing `0011`, secrets |
| 5 | Developer | `PASS` (download/RBAC + catalog) | `BLOCKED` | Missing `0011`, secrets, GitHub App |
| 6 | Developer Team Member | `PASS` (org member access + dedup) | `BLOCKED` | Missing `0011`, secrets |
| 7 | Creator | `PASS` (catalog + SRT-only labels) | `BLOCKED` | Missing `0011`, secrets, YouTube OAuth |
| 8 | Streamer | `PASS` (catalog + OBS unit tests) | `BLOCKED` | Missing `0011`, secrets, OBS 28+ |
| 9 | Community Owner | `PASS` (catalog + mod separation) | `BLOCKED` | Missing `0011`, secrets, Discord Bot |
| 10 | Community Moderator | `PASS` (strictly separated from Platform Mod) | `BLOCKED` | Missing `0011`, secrets |
| 11 | 3D Artist | `PASS` (catalog + RLS) | `BLOCKED` | Missing `0011`, secrets, Blender 4.2+ |
| 12 | Asset Team Member | `PASS` (seat pricing + dedup) | `BLOCKED` | Missing `0011`, secrets |
| 13 | Managed Provider | `PASS` (catalog + agent unit tests) | `BLOCKED` | Missing `0011`, secrets, isolated VPS |
| 14 | Provider Support Agent | `PASS` (seat pricing + RBAC) | `BLOCKED` | Missing `0011`, secrets |
| 15 | Enterprise Organization Owner | `PASS` (separated from Platform Admin) | `BLOCKED` | Missing `0011`, secrets, Konnect Sandbox |

## Tampering Tests
- Unit-level tampering tests (price/amount/currency mismatch, foreign payment ref, duplicate webhook, IDOR `releaseId`, expired/revoked entitlement, suspended account, non-admin role self-elevation, concurrent last-unit quota race): **`PASS`** in `tests/security-phase1.test.ts` and `tests/billing-and-quotas.test.ts`.
- Live authenticated browser tampering tests on Staging: **`BLOCKED`** pending migration `0011` and staging secrets.
