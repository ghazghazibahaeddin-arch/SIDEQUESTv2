# SIDEQUEST NETWORK — Billing Regression Tests Report

**Execution Date:** 2026-12-21  
**All tests executed locally against current repository source.**

---

## Executed Commands & Actual Results

| Command | Result | Pass | Fail | Skipped | Status |
| --- | --- | --- | --- | --- | --- |
| `timeout 120 npx tsc --noEmit` | Exit 0 (no errors) | — | 0 | 0 | **PASS** |
| `npx --yes tsx --test tests/*.test.ts` | Exit 0 (`3332ms`) | 28 | 0 | 0 | **PASS** |
| `node --test tests/*.test.mjs packages/sidequest-managed-agent/tests/agent.test.js packages/sidequest-obs-bridge/tests/obs-ws-v5.test.js` | Exit 0 (`6126ms`) | 88 | 0 | 7 | **PASS** (DB tests skipped — no DB URL in CLI subshell) |
| `compile_applet` (`npm run build`) | Build succeeded | — | 0 | 0 | **PASS** |
| `lint_applet` (`eslint .`) | Exit 0 (0 errors, 0 warnings) | — | 0 | 0 | **PASS** |

---

## Remediation Regression Coverage (`tests/billing-remediation.test.ts` + `tests/billing-and-quotas.test.ts`)

| Test ID | What It Proves | Status |
| --- | --- | --- |
| `PHASE1-CYCLE-01` | `computeMonthlyPeriodWindow()` stays constant across consecutive days and UTC midnight; resets strictly on 1st of next UTC month | **PASS** |
| `PHASE1-CYCLE-02` | `addOneUtcMonthClamped()` handles Jan 31 → Feb 28 (2026), Jan 31 → Feb 29 (2024 leap year), Dec 31 → Jan 31, Mar 31 → Apr 30 | **PASS** |
| `PHASE1-CYCLE-03` | `resolveActiveCycleWindow()` prefers valid active subscription period, falls back to UTC calendar month when expired or inverted | **PASS** |
| `PHASE2-QUOTA-FILTER-01` | Active cycle matcher strictly excludes historical and out-of-order quota rows | **PASS** |
| `PHASE3-QUOTA-LOGIC-01` | Quota engine blocks overshoot (`HTTP 402`), preserves `usedValue` when `limitValue` rises mid-cycle, rejects zero/negative deltas | **PASS** |
| `PHASE4-ENTITLEMENT-01` | `mapPlanIdToLegacyOrgPlan()` and `pickHighestActivePlan()` ignore expired/refunded/disputed/pending subs; canceled keeps access until `currentPeriodEnd` | **PASS** |
| `PHASE5-TEAM-DOWNLOAD-01` | Workspace owner & active included team seat inherit active subscription; unrelated/removed, inactive workspace, and expired sub denied | **PASS** |
| `PHASE6-RENEWAL-KEY-01` | `buildRenewalCycleKey()` deterministic across delayed retries/days using `invoiceId`, period dates, or `paymentId`; throws when missing (never uses `new Date()`) | **PASS** |
| `PHASE8-ROLES-01` | `deriveWorkspaceEligibilityRoles()` scopes owner roles accurately, denies non-owners, and strips `SIDEQUEST Administrator` | **PASS** |
| `PHASE9-WHOP-OPTIONAL-FREE-01` | `WHOP_PLAN_ID_FREE` excluded from default `getMissingPlanMappings()`, Free stays `$0`, all 6 paid 30-day recurring variants validate against single product ID | **PASS** |
| `WHOP-CAT-01..WHOP-SINGLE-PROD-01` | Exact 7 plans, 15 persona mappings, fail-closed adapter, raw-body webhook signature check, tamper guards, mutex concurrency, migrations `0011`+`0012` static checks | **PASS** |
| `SEC-DL-01..SEC-MIG-01` | Download IDOR/auth/banned guards, RBAC separation, RLS SQL verification | **PASS** |

## Tests NOT Executed / Blocked (Honest Scope)
- **7 live-PostgreSQL integration tests** in `tests/*.test.mjs`: `SKIP` because `DATABASE_URL` / `STAGING_DATABASE_URL` is not injected into the CLI subshell.
- **Live headless browser verification** of `/billing?order=SQWHOP-TEST-1&returned=1`: `BLOCKED` (Playwright Chromium binary is not installed in the container: `/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell` missing).
- **Live Whop Sandbox checkout + webhook E2E**: `BLOCKED` (`billingSchemaReady: false` and missing `WHOP_ACCOUNT_ID`, `WHOP_WEBHOOK_SECRET`, `WHOP_PRODUCT_ID`).
