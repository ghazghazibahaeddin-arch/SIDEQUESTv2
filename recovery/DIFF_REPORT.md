# SIDEQUESTv2 — Multi-Source Diff Report (`recovery/DIFF_REPORT.md`)

> **Generated:** `2026-12-28T12:00Z`  
> **Companion files:** `recovery/SOURCE_MATRIX.csv`, `recovery/FILE_HASH_MATRIX.csv` (`495` unique paths)  
> **Method:** Path + SHA-256 content digest (NOT timestamps alone). Leading `./` safely stripped as prefix only (`.dockerignore`, `.env.example`, `.github/**`, `.gitignore` preserved accurately).

## 1. Summary Comparison Matrix

| Comparison | Identical | Added (in newer) | Removed (missing in newer) | Modified | Verdict |
|---|---:|---:|---:|---:|---|
| `archive_v1_2` (`434` files) → `source_local` (`495` files) | `393` | `61` | **`0`** | `41` | `source_local` is a strict superset; **no file lost vs v1.2** |
| `manifest_audit` (`399` files) → `source_local` (`495` files) | `381` | `96` | **`0`** | `18` | `source_local` is a strict superset; **no file lost vs audit** |
| `archive_v1_1` (`434` source files, `32` `.aistudio/` entries excluded) → `archive_v1_2` (`434` files) | `420` | `1` | `1` (`walkthrough.md`) | `13` | `walkthrough.md` IS still present in `source_local` |
| `source_local` vs `source_aistudio_export` | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | **BLOCKED** — requires user ZIP export from AI Studio Code tab |
| `source_local` vs `source_github` | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | **BLOCKED** — no `.git` directory or GitHub access in container |
| `source_local` vs `source_published` (`https://networkofgta.ai.studio`) | Partial | N/A | **7+ pages & 7+ APIs return 404** | **Stale build** | Confirmed legacy build `oS27_mqugPCIlJAqpjETM` (`2026-12-28T11:41Z`) |

## 2. Key Files Added Since `SIDEQUEST_REPAIRED_v1_2.zip` (`61` files)
- **Migrations:** `supabase/migrations/0020_go_fix_hardening.sql`, `0021_go_fix_deep_hardening.sql`, `0022_security_hardening.sql`
- **Security Layer:** `src/lib/security/{audit,authorization,errors,index,request-context,secret-access,types,webhook-security}.ts`
- **Discord Interactions:** `src/lib/discord-interactions.ts`, `app/api/integrations/discord/interactions/route.ts`, `tests/discord-interactions.test.ts`
- **Health & Billing & Licensing APIs:** `app/api/health/{live,ready,dependencies}/route.ts`, `app/api/billing/{reconcile,upgrade-request}/route.ts`, `app/api/dev-products/licenses/{reveal,rotate}/route.ts`
- **Config & CI:** `.dockerignore`, `.env.example`, `.gitignore`, `.github/workflows/{build-obs-bridge-win,playwright-e2e}.yml`
- **Audit / Security / Release Docs:** `audit/*` (16 files), `docs/security/*` (8 files), `release/*` (3 files), `SIDEQUEST_V1_2_*` (10 files), `walkthrough.md`
- **Tests:** `tests/go-fix-customer-readiness.test.ts`, `tests/security-master.test.ts`

*(Note: After generating this baseline matrix, this recovery session also added `AGENTS.md`, `docs/ai-studio/*`, `recovery/*`, `scripts/{project-integrity,sync-safety-check,verify-deployment-fingerprint}.mjs`, `src/lib/build-fingerprint.ts`, `app/api/version/route.ts`, `.github/workflows/sync-safety.yml`, and `tests/sync-safety.test.mjs`, and updated `app/api/health/live/route.ts`, `app/api/health/route.ts`, `.github/workflows/playwright-e2e.yml`, and `.env.example`.)*

## 3. Files Modified Between `v1.2` and `source_local` (`41` files)
Full SHA-256 hashes for every single file are recorded in `recovery/FILE_HASH_MATRIX.csv`. Groups include:
- Security/RBAC/Auth routes: `app/api/activity/route.ts`, `app/api/auth/email/route.ts`, `app/api/me/route.ts`, `app/api/privacy/route.ts`, `app/api/resources/route.ts`, `app/api/resources/download/[releaseId]/route.ts`, `app/api/smart-links/qr/route.ts`, `src/lib/auth.ts`, `src/lib/rbac.ts`, `src/lib/resource-access-scope.ts`, `src/lib/validation.ts`, `src/lib/fivem-resource.ts`
- Billing & Dev Products: `app/api/billing/route.ts`, `app/api/billing/webhook/whop/route.ts`, `app/api/dev-products/{devices/reset,purchases,run}/route.ts`, `src/lib/billing/{catalog,integrity,provider}.ts`, `src/components/{BillingView,UpgradeModal}.tsx`, `src/components/fivem-studio/FiveMStudioView.tsx`
- Integrations & OAuth: `app/api/integrations/github/webhook/route.ts`, `app/api/integrations/twitch/eventsub/route.ts`, `app/api/integrations/obs/{overlay/[token],pair,stream/[token]}/route.ts`, `app/auth/[provider]/callback/route.ts`, `app/auth/youtube/callback/route.ts`, `src/lib/oauth.ts`, `src/lib/obs-overlay-data.ts`
- Core & Config: `app/api/bootstrap/route.ts`, `app/api/ecosystem/route.ts`, `app/api/health/route.ts`, `src/db/schema.ts`, `next.config.mjs`, `package.json`, `tests/auth-integrity.test.ts`, `tests/staging-infra-hardening.test.mjs`

## 4. Conflict Table (Requiring External Verification Before Sync/Publish)

| Path / Scope | `source_local` | `source_github` | `source_aistudio_export` | `source_published` | Selected Candidate | Reason | Needs User Approval |
|---|---|---|---|---|---|---|---|
| Entire workspace (`495` files) | Baseline SHA-256 verified (`d03170ba...1e9c8`) | `UNKNOWN` (no `.git`) | `UNKNOWN` (UI ZIP pending) | Stale (`oS27_mqugPCIlJAqpjETM`) | `source_local` *(provisional only)* | Strict superset of `v1.1`, `v1.2`, and `audit/SHA256SUMS.txt` | **YES** — do not push/overwrite GitHub until GitHub ZIP is compared |
| `public/assets/aistudio/*` | Present (`12` files) | `UNKNOWN` | `UNKNOWN` | Excluded by `.dockerignore` | Keep untouched | Avoid accidental deletion; review whether needed under `public/` | **YES** |
| `.env*` (secrets excluded) | Names only in `.env.example` | Never commit | Never export | 6 core secrets missing (`503`) | Do NOT overwrite | Configure secrets inside Production environment UI only | **YES** |

## 5. Binary Assets Integrity Check
All binary assets in `source_local` (including `favicon.ico`, `public/favicon.ico`, `public/downloads/sidequest-{blender-extension,fivem,obs-bridge}.zip`, and `public/assets/aistudio/Screenshot_20261212-170701_Chrome_9cd2dced.jpg`) are intact and tracked with SHA-256 hashes in `recovery/FILE_HASH_MATRIX.csv` (`is_binary_ext=true`).
