# SIDEQUEST NETWORK — Critical Billing & Quota Integrity Remediation Report

**Environment:** Staging / Local Dev Verification Only (No Production changes, No real payments processed)  
**Overall Release Verdict:** **CODE REMEDIATION COMPLETE — STAGING DB & WHOP CONFIG BLOCKED** (Do NOT enable real payments until migrations `0011` and `0012` are applied and missing Whop config vars are set.)

---

## Executive Phase Summary (Phases 0–11)

| Phase | Scope | Status | Verification Evidence |
| --- | --- | --- | --- |
| Phase 0 | Inspect repo, migrations `0011` & `0012`, staging DB status | **BLOCKED (Live Migration Apply)** | Migrations reviewed in full. Live `GET /api/health` shows `billingSchemaReady: false` (all 8 billing tables missing). CLI subshell has no DB URLs; manual execution in Supabase SQL Editor required. |
| Phase 1 | Fix `computeMonthlyPeriodWindow()` & cycle derivation | **PASS** | `src/lib/billing/integrity.ts` now derives UTC 1st-of-month (`00:00:00.000Z` → next 1st), adds `addOneUtcMonthClamped()` and `resolveActiveCycleWindow()`. Unit tests `PHASE1-CYCLE-01..03` pass. |
| Phase 2 | Filter `GET /api/billing` quota rows to active cycle only | **PASS (Code + Unit)** | `app/api/billing/route.ts` filters `quotaBalances` strictly by `cycleStart.getTime() === activeCycleStartMs`. Unit test `PHASE2-QUOTA-FILTER-01` passes. Live DB query `NOT TESTED` (`billingSchemaReady: false`). |
| Phase 3 | Connect quota enforcement to real mutation APIs | **PASS (Code + Build + Tests)** | Atomic `enforceQuotaGate()` / `consumeWorkspaceQuotaAtomicWithTx()` wired across 8 mutation routes (12 metrics). `resources/upload` wraps `releases` + `storage_bytes` + DB inserts in one transaction. Reads/heartbeats never charged. Live DB enforcement `BLOCKED` until `0011`/`0012`. |
| Phase 4 | Eliminate split-brain (`billing_subscriptions` vs `organizations.plan`) | **PASS (Code + Unit)** | Created `src/lib/billing/entitlements.ts` with `resolveWorkspaceEntitlement()` and `syncOrganizationLegacyPlanInTx()` called in same DB transaction on activation, renewal failure, refund, dispute, and Free activation. |
| Phase 5 | Team seat downloads covered by Billing Owner's subscription | **PASS (Code + Unit)** | `app/api/resources/download/[releaseId]/route.ts` uses `resolveUserEffectiveDownloadPlan(caller.id, orgIds)`. Denies unrelated, removed/banned, cross-workspace, and expired callers (`PHASE5-TEAM-DOWNLOAD-01`). |
| Phase 6 | Fix `buildRenewalCycleKey()` (never use `new Date()`) | **PASS** | `buildRenewalCycleKey()` now derives deterministic key from verified `invoiceId`, verified `periodStartIso`/`periodEndIso`, or `paymentId`; throws if all are absent (`PHASE6-RENEWAL-KEY-01`). |
| Phase 7 | Whop checkout return UX & bounded polling | **PASS (Code + SSR + Lint)** | `src/components/BillingView.tsx` reads `?order=` & `?returned=1` inside deferred effect, displays `data-testid="whop-return-banner"`, polls `GET /api/billing` (max 10 × 3s), never grants access from URL. Headless browser check `BLOCKED` (Chromium binary not installed). |
| Phase 8 | Workspace eligibility roles without mutating global roles | **PASS (Code + Unit)** | `deriveWorkspaceEligibilityRoles()` derives workspace owner eligibility safely and explicitly strips `SIDEQUEST Administrator` (`PHASE8-ROLES-01`). |
| Phase 9 | Make `WHOP_PLAN_ID_FREE` optional; validate 6 paid variants | **PASS (Live `/api/health` + `/api/billing/catalog`)** | Live `GET /api/health` reports `paidVariantCount: 6`, `freePlanVariantOptional: true`, `freePlanVariantConfigured: false`, `missingPlanMappings: []`. Verified `@whop/sdk` `mode: 'payment'` is the official SDK default for recurring variants. |
| Phase 10 | Document `billing_catalog_items`; fix Blender/AppShell deep links | **PASS (Code + SSR)** | Documented below. Blender notifications updated to `/workspace?tab=assets` and `/fixloop`. `AppShell.tsx` forwards `tab` (`assets`/`managed`/`admin`) and handles `/billing` redirect. |
| Phase 11 | Typecheck, tests, build, lint, restart, HTTP probes, reports | **PASS (with honest blockers)** | `tsc --noEmit`: 0 errors. `tsx --test`: 28/28 pass. `node --test`: 88/88 pass (7 skipped, DB unset in CLI). `compile_applet`: success. `lint_applet`: 0 errors, 0 warnings. |

---

## Defects Fixed (Exact Files)

1. **`src/lib/billing/integrity.ts`**
   - Fixed `computeMonthlyPeriodWindow()` so it no longer uses `getUTCDate()` (which caused a brand new quota cycle every day).
   - Added `addOneUtcMonthClamped()` (Jan 31 → Feb 28 / Feb 29 leap years / year rollovers).
   - Added `resolveActiveCycleWindow()` preferring verified subscription `currentPeriodStart`/`currentPeriodEnd` when valid & active, falling back to UTC 1st-of-month.
   - Fixed `buildRenewalCycleKey()` to never call `new Date()` — uses verified `invoiceId`, billing period dates, or `paymentId` and throws if missing.
   - Added optional `nowMs` clock override on `hasActiveEntitlementPeriod()`.
2. **`src/lib/billing/entitlements.ts` (NEW)**
   - Single authoritative resolver (`resolveWorkspaceEntitlement`) with server → parent organization subscription inheritance.
   - `resolveUserEffectiveDownloadPlan` covering owned subs, active organization subs, member server subs, and active community moderator subs while excluding removed/banned/expired callers.
   - `syncOrganizationLegacyPlanInTx` keeping legacy `organizations.plan` and `whiteLabelEnabled` strictly synchronized inside the same DB transaction.
   - `deriveWorkspaceEligibilityRoles` computing workspace-scoped pricing eligibility without mutating global `users.roles` or permitting Admin escalation.
3. **`src/lib/billing/quota-store.ts`**
   - Rewritten to derive cycle windows via `resolveActiveCycleWindow()` (with server → org inheritance).
   - Preserves `usedValue` when syncing `limitValue` mid-cycle during plan changes.
   - Exposes `consumeWorkspaceQuotaAtomicWithTx`, `consumeWorkspaceQuotaAtomic`, `QuotaExceededError`, and `enforceQuotaGate` (gracefully skipping **only** on Postgres `42P01` `schema_missing` on non-billing core routes while billing endpoints strictly fail closed with `503`).
4. **`src/lib/billing/provider.ts`, `app/api/billing/catalog/route.ts`, `app/api/health/route.ts`**
   - Added verified payment timestamps (`createdAt`, `paidAt`, `billingReason`) to `VerifiedWhopPayment`.
   - Made `WHOP_PLAN_ID_FREE` optional by default (`includeFree: false`) while strictly validating all 6 paid recurring variants against the single `WHOP_PRODUCT_ID`.
5. **`app/api/billing/webhook/whop/route.ts`**
   - Renewal cycle keys now use verified Whop period / `paidAt` / `createdAt` / `paymentId` (never `new Date()`).
   - Activation derives period end via real Whop period or `addOneUtcMonthClamped()`.
   - Mid-cycle plan upgrades preserve active cycle and `usedValue`.
   - Transactional sync of legacy `organizations.plan` / `whiteLabelEnabled` via `syncOrganizationLegacyPlanInTx()`.
6. **`app/api/billing/route.ts`**
   - Fixed **duplicate `if (action === 'verify_whop_catalog')` block** bug.
   - Filtered `quotaBalances` strictly to active subscription `cycleStart`.
   - Uses `deriveWorkspaceEligibilityRoles()` for owned workspace billing options and syncs legacy org plan on Free activation inside the same DB transaction.
7. **`app/api/resources/route.ts` & `app/api/resources/upload/route.ts`**
   - Fixed **duplicate `import { isValidPlanId }` line** in `app/api/resources/route.ts`.
   - Made `releases` quota + `storage_bytes` quota + `resource_releases` insert + `resources` version update **single-transaction atomic** in `app/api/resources/upload/route.ts` (rolls back all on `QuotaExceededError` or `23505`, deletes stored ZIP blob on failure, falls back cleanly only on `42P01` pre-migration).
8. **`src/components/BillingView.tsx`**
   - Reads `?order=` and `?returned=1` inside deferred effect (satisfies React 19 `react-hooks/set-state-in-effect` rule cleanly).
   - Shows pending/terminal verification banner (`data-testid="whop-return-banner"`), performs bounded polling (`10 × 3s`), and never grants access from URL parameters.
9. **`app/api/integrations/blender/upload/route.ts` & `src/components/AppShell.tsx`**
   - Fixed Blender notification `linkPath`s (`/?tab=workspace` → `/workspace?tab=assets`, `/?tab=fixloop` → `/fixloop`).
   - Updated notification popover routing in `AppShell.tsx` to redirect `/billing`, map asset alerts to `workspace`, and forward `tab` sub-tabs (`assets`/`managed`/`admin`).
10. **Bonus Pre-existing Issues Fixed During Verification**
    - Removed duplicate `nav_billing` keys in `src/lib/i18n.ts` (`TS1117` errors in both `en` and `ar`).
    - Updated `tests/remediation.test.mjs` assertion from legacy `maxServersByPlan` to `resolveWorkspaceEntitlement` + `enforceQuotaGate`.
    - Updated `tests/billing-and-quotas.test.ts` mock payment fixture for new timestamp fields and asserted `WHOP_PLAN_ID_FREE` is optional by default.

---

## Purpose of `billing_catalog_items` Table

- At runtime, **`PLAN_CATALOG` in `src/lib/billing/catalog.ts`** is the single server-authoritative source of truth for the 7 approved launch plans (`free`, `player_plus`, `creator`, `community`, `developer`, `server`, `business`) and their USD minor-unit prices.
- The **`billing_catalog_items`** SQL table (created by migrations `0011` + `0012` with RLS) serves as a **mirrored audit/relational reference table** for SQL integrity checks, reporting, and foreign-key/policy visibility — never as a client-editable price source.
