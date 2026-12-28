# SIDEQUESTv2 — Current State of Work

> **Updated:** `2026-12-28T12:00Z`  
> **Overall Recovery Verdict:**
> - `PROJECT_CODE_RECOVERED`: **LOCAL_BASELINE_VERIFIED** (0 files lost vs `v1.2` and `audit/SHA256SUMS.txt`; pending user-side comparison with GitHub repo & AI Studio Code-tab ZIP export)
> - `CONVERSATION_CONTINUITY_PROTECTED`: **VERIFIED** (`tests/sync-safety.test.mjs`: `12 pass, 0 fail`; secret scan: `0 hits`)
> - `CHAT_HISTORY_RECOVERY`: **`CHAT_HISTORY_RECOVERY_BLOCKED`** (requires user access to Google AI Studio UI / Google Drive / Browser History)
> - `GITHUB_SYNC_VERIFIED`: **BLOCKED** (no `.git` directory or GitHub access in container)
> - `DEPLOYMENT_VERIFIED`: **FAILED / STALE** (`https://networkofgta.ai.studio` serves legacy build `oS27_mqugPCIlJAqpjETM`)

## 1. Source of Truth Assessment
- **Most complete verified source accessible here:** `source_local` (`/app/applet`, **495 files**, `7,826,805` bytes).
  - Baseline ZIP backup: `backups/SIDEQUEST_LOCAL_BASELINE_20261228-1157.zip`
  - Baseline ZIP SHA-256: `d03170ba4478e623f75ac5a19ae705b835a171c0c29ec6a9622afc88d751e9c8`
  - Evidence: Strictly superset of `SIDEQUEST_REPAIRED_v1_2.zip` (`+61` added, `0` removed, `41` modified) and `audit/SHA256SUMS.txt` (`+96` added, `0` removed, `18` modified).
- **Unknown until user checks externally:**
  - `source_github` remote commit SHA (could have commits not in `/app/applet` — do NOT force-push or overwrite).
  - `source_aistudio_export` ZIP downloaded directly from AI Studio Code tab.
- **Confirmed stale source:**
  - `source_published` (`https://networkofgta.ai.studio`) — confirmed build `oS27_mqugPCIlJAqpjETM` at `2026-12-28T11:41Z`.

## 2. Last Known-Good Metadata
- **Last known-good Git commit SHA:** `UNKNOWN` (no `.git` directory present).
- **Last local test run prior to this task (`RECOVERED_FROM_VISIBLE_CONTEXT`):**
  - `bun install --frozen-lockfile`: exit `0`
  - `bun test tests/*.test.ts`: `126 pass, 0 fail` (15 files)
  - `node --test tests/*.test.mjs`: `84 pass, 0 fail, 7 skipped` (7 DB tests skipped without CLI `DATABASE_URL`)
  - `npx tsc --noEmit`: exit `0`
  - `packages` tests: `11 pass, 0 fail`
  - Blender Python tests: `5 pass, 0 fail`
  - Local `GET /api/health/dependencies`: `database: ok`, `migration0021.ready: true`, `migration0022.ready: true`, 4/4 OAuth `true`, `discordBot: true`, `discordInteractions: false` (`DISCORD_PUBLIC_KEY` unset locally).

## 3. Changes Made in This Recovery Session
- Created read-only baseline snapshot (`backups/SIDEQUEST_LOCAL_BASELINE_20261228-1157.zip` + `.sha256`).
- Generated `recovery/SOURCE_MATRIX.csv` and `recovery/FILE_HASH_MATRIX.csv` (495 rows).
- Built `scripts/project-integrity.mjs`, `scripts/sync-safety-check.mjs`, `scripts/verify-deployment-fingerprint.mjs`.
- Added non-secret build fingerprint utility `src/lib/build-fingerprint.ts` and `app/api/version/route.ts`.
- Wired non-secret `version`/`buildId` into `app/api/health/live/route.ts` and `buildFingerprint` into authorized diagnostics in `app/api/health/route.ts`.
- Added `.github/workflows/sync-safety.yml` and wired `sync-safety-check.mjs --ci` into `.github/workflows/playwright-e2e.yml`.
- Created `AGENTS.md`, `docs/ai-studio/*`, `recovery/*`, and `tests/sync-safety.test.mjs`.

## 4. Not Completed / Externally Blocked
- Verifying Google Drive / Trash / Version history / Browser History for missing AI Studio Build chat.
- Exporting AI Studio Code-tab ZIP and GitHub branch ZIP to run a true 4-way hash comparison.
- Inspecting Google AI Studio GitHub App authorization and repository access.
- Setting `DISCORD_PUBLIC_KEY` locally and all required Production Secrets (plus `SIDEQUEST_ENV=production`) in hosting.
- Redeploying the approved commit to replace `oS27_mqugPCIlJAqpjETM` on `https://networkofgta.ai.studio`.
- Live JWT RLS tests, live Whop checkout/refund test, browser OAuth test, `luac` check, and `tar@7.5.24` dependency advisory remediation.

## 5. Next Safe Step
User follows `recovery/RECOVERY_REPORT.md` Section "User Action Checklist": download AI Studio Code-tab ZIP, download GitHub branch ZIP / record commit SHA, check Drive & Browser History for chat, check GitHub App binding, and share the resulting SHA-256/commit details **before** approving any Sync or Publish.
