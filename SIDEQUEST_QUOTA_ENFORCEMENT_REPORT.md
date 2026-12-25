# SIDEQUEST NETWORK — Quota Enforcement Report

**Billing Mode:** No paid seat add-ons, no top-ups, no automatic overage charges (`paidSeatAddonsEnabled: false`, `topupsEnabled: false`, `autoTopupEnabled: false`).  
**Live Enforcement State:** Code wired across mutation endpoints; **live DB enforcement is `BLOCKED`** until migrations `0011` and `0012` are applied (`billingSchemaReady: false`).

---

## Quota-to-API Enforcement Matrix (All 15 Catalog Metrics)

| Metric | Wired Route(s) | Function Used | Charged When | Reads / Failed Ops Charged? | Status |
| --- | --- | --- | --- | --- | --- |
| `servers` | `app/api/servers/route.ts` (`POST`) | `enforceQuotaGate` + `resolveWorkspaceEntitlement` | Creating a new server | Never on GET or validation failure | **PASS (Code)** / Live DB `BLOCKED` |
| `team_seats` | `app/api/servers/route.ts` (`invite_org_member`) | `enforceQuotaGate` + `resolveWorkspaceEntitlement` | Inviting a new org member | Never on GET or duplicate/invalid invite | **PASS (Code)** / Live DB `BLOCKED` |
| `resources` | `app/api/resources/route.ts` (`POST` create resource) | `enforceQuotaGate` | Creating a new resource | Never on GET or failed validation | **PASS (Code)** / Live DB `BLOCKED` |
| `releases` | `app/api/resources/route.ts` (`publish_release`), `app/api/resources/upload/route.ts` | `enforceQuotaGate` / `consumeWorkspaceQuotaAtomicWithTx` | Publishing a new SemVer release / ZIP upload | Upload wraps `releases` + `storage_bytes` + DB insert in one tx — rolls back on error or `23505` | **PASS (Code)** / Live DB `BLOCKED` |
| `storage_bytes` | `app/api/resources/upload/route.ts`, `app/api/integrations/blender/upload/route.ts` | `consumeWorkspaceQuotaAtomicWithTx` / `enforceQuotaGate` | Storing verified package ZIP or Blender asset | Blob deleted via `removeStoredAsset()` if quota fails; `resources/upload` also rolls back `releases` | **PASS (Code)** / Live DB `BLOCKED` |
| `tickets` | `app/api/issues/route.ts` (`POST`) | `enforceQuotaGate` | Authenticated issue creation | Anonymous public reports unblocked; reads never charged | **PASS (Code)** / Live DB `BLOCKED` |
| `communities` | `app/api/communities/route.ts` (`create_community`) | `enforceQuotaGate` | Creating a new community | Never on GET or failed validation | **PASS (Code)** / Live DB `BLOCKED` |
| `community_events` | `app/api/communities/route.ts` (`create_event`) | `enforceQuotaGate` | Creating a new community event | Never on GET or failed validation | **PASS (Code)** / Live DB `BLOCKED` |
| `campaigns` | `app/api/ecosystem/route.ts` (`create_campaign`) | `enforceQuotaGate` | Creating a new creator campaign | Never on GET or failed validation | **PASS (Code)** / Live DB `BLOCKED` |
| `asset_projects` | `app/api/ecosystem/route.ts` (`create_asset_project`) | `enforceQuotaGate` | Creating a new 3D asset project | Never on GET or failed validation | **PASS (Code)** / Live DB `BLOCKED` |
| `managed_ops` | `app/api/ecosystem/route.ts` (`run_managed_operation`) | `enforceQuotaGate` | Dispatching a managed op | Never on GET or failed validation | **PASS (Code)** / Live DB `BLOCKED` |
| `obs_sessions` | `app/api/integrations/obs/sync/route.ts` | `enforceQuotaGate` | Inserting a **new** live `obs_stream_sessions` row | **Never** charged on heartbeats/updates | **PASS (Code)** / Live DB `BLOCKED` |
| `downloads` | `app/api/resources/download/[releaseId]/route.ts` | Plan-tier authorization via `resolveUserEffectiveDownloadPlan` | Metered counter NOT wired yet | N/A | **NOT WIRED (Advisory)** |
| `community_members` | `app/api/communities/route.ts` | Membership role/status checks present | Metered counter NOT wired yet | N/A | **NOT WIRED (Advisory)** |
| `api_calls` | Centralized PG rate limiter (`checkEndpointRateLimit`) | Rate-limit windows enforced per IP/user | Monthly `api_calls` quota ledger NOT wired yet | N/A | **NOT WIRED (Advisory)** |

---

## Atomic Guarantees & Edge-Case Protection

- **Atomic SQL Conditional Increment:** `UPDATE quota_balances SET used_value = used_value + $delta WHERE id = $id AND used_value + $delta <= limit_value RETURNING *` prevents concurrent last-unit overshoots.
- **Idempotency:** Unique `operation_id` checked in `usage_ledger` before incrementing; duplicate replays return `idempotentReplay: true` without double-charging or refunding.
- **Cycle Stability:** Derived strictly via `resolveActiveCycleWindow(effectiveSub, now)`:
  - Active verified subscription → uses `currentPeriodStart` / `currentPeriodEnd`.
  - Free or expired/invalid period → UTC calendar month (`1st 00:00:00.000Z` → next `1st 00:00:00.000Z`).
- **Mid-Cycle Plan Changes:** Changing `limit_value` preserves `used_value` intact for the active cycle.
- **Invalid Deltas:** Zero, negative, or non-integer deltas are rejected with HTTP `400`.
- **Quota Exceeded:** Returns HTTP `402` with `{ quotaExceeded: true, metric, planId, used, limit, remaining, upgradeUrl: '/billing' }` and triggers `80%`, `95%`, and `100%` notifications once per cycle.
- **Pre-Migration Guard (`42P01`):** `enforceQuotaGate()` and `resources/upload` catch **only** Postgres `schema_missing` (`42P01`) on non-billing core routes so existing platform features continue working while `billingSchemaReady === false`. Billing routes (`/api/billing`, checkout, webhook) strictly fail closed (`503`).
- **Server-Side Note on Remaining Separate-Call Routes:** `servers`, `resources` (JSON metadata), `issues`, `communities`, `ecosystem`, `blender/upload`, and `obs/sync` run `enforceQuotaGate` immediately before the insert (not yet sharing one outer DB transaction with the entity insert). `resources/upload` IS single-transaction atomic across `releases` + `storage_bytes` + `resource_releases` + `resources`. Wrapping the remaining single-metric routes in outer transactions is recommended as a post-staging hardening step.
