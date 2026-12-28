# SIDEQUESTv2 — Release Fingerprint Registry (Non-Secret)

> **Rule:** Record identifiers only. Never store API keys, tokens, database URLs, or environment variable values here.

| Field | Current Local Workspace (`source_local`) | Live Published (`source_published`) |
|---|---|---|
| **Expected Public Domain** | `https://networkofgta.ai.studio` | `https://networkofgta.ai.studio` |
| **Git Commit SHA** | `UNKNOWN` (no `.git` directory in container) | `UNKNOWN` |
| **Git Branch** | `UNKNOWN` | `UNKNOWN` |
| **Package Version** (`package.json`) | `0.1.0` | `UNKNOWN` (no `/api/version` endpoint deployed) |
| **Build ID / HTML Marker** | `ais-dev-qw367as2f774t6grbo7pnw-00001-g8x` (from `K_REVISION` via `GET /api/version`) | `oS27_mqugPCIlJAqpjETM` (confirmed stale `2026-12-28T11:41Z` & `12:01Z`) |
| **Build Time** | `unknown` until `APP_BUILD_TIME` is set | `UNKNOWN` |
| **Latest Migration File Present** | `0022_security_hardening.sql` (live local DB reported `migration0021.ready=true`, `migration0022.ready=true`) | `UNKNOWN` (`database: "unconfigured"` on live `/api/health`) |
| **Health Endpoint Result** | Local `200` (`/api/health/dependencies` OK; `discordInteractions.configured=false`) | Live `/api/health` → `503` (`environment: "development"`, 6 missing core secrets) |
| **Fingerprint Endpoint** | `GET /api/version` & `GET /api/health/live` (non-secret `version`/`buildId`); full `buildFingerprint` gated behind `HEALTH_CHECK_SECRET` on `/api/health` | `404` on `/api/health/live` and `/api/version` |
| **Status** | `LOCAL_CANDIDATE_NOT_YET_COMMITTED` | `STALE_DEPLOYMENT_DO_NOT_TRUST` |

## Required Build Pipeline Variables (Non-Secret)
Set these automatically in CI / Cloud Run / Hosting build config so every deployed revision can be matched back to its exact source commit:
- `APP_BUILD_ID` (e.g., Cloud Run revision or CI run ID)
- `APP_COMMIT_SHA` (full 40-char Git commit SHA)
- `APP_GIT_BRANCH` (e.g., `main`)
- `APP_BUILD_TIME` (ISO-8601 UTC timestamp)
