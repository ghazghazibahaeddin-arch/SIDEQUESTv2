# SIDEQUEST NETWORK — Quota Engine Test Report

- **Engine:** `src/lib/billing/quotas.ts` & `src/lib/billing/quota-store.ts`
- **Ledger Table:** `public.usage_ledger` (append-only, unique `operation_id`, `CHECK (delta > 0)` in migration `0012`)
- **Top-Ups & Auto Top-Up (v1):** Explicitly `DISABLED` (`isAutoTopUpEnabledV1() === false`, `/api/billing` rejects `request_topup` and `configure_auto_topup` with HTTP `400`).

## Test Results

| Test Case | Expected Behavior | Status | Evidence |
|---|---|---|---|
| Negative delta (`-3`) | Reject with HTTP `400` without mutating balance | **PASS** | `QUOTA-WHOP-01` |
| Zero delta (`0`) | Reject with HTTP `400` | **PASS** | `evaluateQuotaConsumption` |
| Expired / inactive entitlement | Reject with HTTP `403`, free features remain intact | **PASS** | `QUOTA-WHOP-01` |
| 80% threshold alert | Returns `triggeredAlert: '80'` once | **PASS** | `QUOTA-WHOP-01` |
| 95% threshold alert | Returns `triggeredAlert: '95'` once | **PASS** | `QUOTA-WHOP-01` |
| 100% hard stop | Rejects with HTTP `402`, zero auto-charge, no data deletion | **PASS** | `QUOTA-WHOP-01` |
| Concurrent 2-request race at last unit | Exactly `1` succeeds (`200`), `1` blocked (`402`), final `usedValue === 1` | **PASS** | `QUOTA-WHOP-01` (`consumeWithMutex`) |
| Replay old `operationId` | Idempotent `200`, does **not** refund or double-consume quota | **PASS** | `QUOTA-WHOP-01` |
| Cross-workspace quota consumption | Blocked by server-resolved `workspaceType` + `workspaceId` ownership check in `/api/billing` | **PASS** (code review) | `app/api/billing/route.ts` |
| PostgreSQL `UPDATE ... WHERE used_value + $delta <= limit_value` under live load | Requires `0011` + `0012` applied on Staging Supabase | **BLOCKED** | Connected DB missing `0011`/`0012` tables |
| Live per-module quota enforcement across all 16 modules | Unit-level catalog + server helpers wired; full live E2E requires Staging DB + seeded accounts | **NOT TESTED** | Awaiting Staging DB migration & test users |
