# SIDEQUESTv2 — GO FIX Baseline Snapshot

- **Timestamp (UTC):** 2026-12-27T22:40:00Z
- **Workspace:** `/app/applet`
- **Git status:** Not a git repository (`fatal: not a git repository` in workspace root; integrity tracked via SHA-256 manifest in `audit/SHA256SUMS.txt`).
- **Preserved Prior Deliverables:** V1.1 (`SIDEQUEST_REPAIRED_v1_1.zip`) and all V1.2 deliverables (`SIDEQUEST_REPAIRED_v1_2.zip`, `SIDEQUEST_V1_2_CHANGES.patch`, CSVs, MDs, SHA-256 manifest) kept untouched.

## Runtime & Tooling Inventory
| Tool | Status |
|------|--------|
| `git` | PRESENT |
| `node` | PRESENT |
| `npm` | PRESENT |
| `bun` | PRESENT |
| `python3` | PRESENT |
| `psql` | MISSING (blocks direct CLI SQL execution / migration tests) |
| `postgres` | MISSING |
| `initdb` | MISSING |
| `docker` | MISSING (blocks container build verification) |
| `luac` | MISSING (blocks Lua bytecode compilation checks) |

## Live `/api/health` Snapshot (Post-GO-FIX Dev Server Restart)
- `GET /api/health/live`: `HTTP 200` (`ok: true, status: "live"`)
- `GET /api/health/ready`: `HTTP 200`
- `GET /api/health`: `HTTP 200`
  - `environment`: `"development"`
  - `database`: `"connected"`
  - `schemaReady`: `true` (`missingTablesCount: 0`, `missingColumnsCount: 0`)
  - `billingSchemaReady`: `true` (`missingBillingTables: []`)
  - `missingCommerceTables`: `[]`
  - `missingIntegrationTables`: `[]`
  - `coreReady`: `true`
  - `databaseReady`: `true`
  - `billingReady`: `true` (`whopPricesJsonValid: true`, `paymentProvider.mode: "production"`, `missingPlanMappings: []`)
  - `storageReady`: `true` (`supabase`)
  - `integrationsReady`: `true`
  - `rateLimitDistributed`: `true` (`supabase_postgres`, `rateLimitFunctionReady: true`)
  - `stagingReady`: `true`
  - **`devLicenseSecretConfigured`: `false` → `commerceReady`: `false`**
- **Pending Migration Not Yet Applied to Live DB:** `supabase/migrations/0020_go_fix_hardening.sql` (`oauth_nonces`, `policy_consents`, tightened `community_events_read` RLS).
- **Container Memory Note:** `next build` is NOT run concurrently with the running dev server on this 4GB RAM / 0B swap container to prevent OOM/deadline timeouts.

## Environment URLs
- Local dev: `http://127.0.0.1:3000`
- Dev preview: `https://ais-dev-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app`
- Shared preview: `https://ais-pre-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app`
