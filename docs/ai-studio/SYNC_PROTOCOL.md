# SIDEQUESTv2 — Safe Sync & Release Protocol

Follow this exact sequence before any **Sync**, **GitHub Push/Pull**, **AI Studio Import**, or **Publish**. Never skip a gate.

## Phase A — Freeze & Backup
1. Confirm you are in the intended Google profile, AI Studio project, GitHub owner/repository, and branch.
2. Create a timestamped backup ZIP (source only, excluding `.env*`, `.git`, `node_modules`, `.next*`, `.aistudio`, `backups/`):
   ```bash
   node scripts/project-integrity.mjs --write-manifest backups/manifest-$(date -u +%Y%m%d-%H%M).json --csv backups/manifest-$(date -u +%Y%m%d-%H%M).csv --deterministic
   ```
3. In GitHub (when using a repo), create a non-destructive backup branch from the current remote HEAD before pushing:
   ```text
   backup/pre-ai-studio-sync-YYYYMMDD-HHMM
   ```

## Phase B — Hash & Diff Review
1. Compare the baseline manifest against the candidate source:
   ```bash
   node scripts/project-integrity.mjs --compare backups/<old>.json backups/<new>.json
   ```
2. Run the sync safety gate:
   ```bash
   node scripts/sync-safety-check.mjs --baseline backups/<old>.json
   ```
3. Review every **deleted**, **modified**, **binary**, **migration**, **workflow**, **package.json**, and **bun.lock** change.
4. Any intentional deletion requires a human owner entry in `docs/ai-studio/approved-deletions.yml` with `path`, `reason`, `approver`, and `date`.

## Phase C — Human Approval & Sync
1. Record the approved commit SHA, changed file count, and test evidence in `docs/ai-studio/SESSION_LOG.md`.
2. **Only after explicit human approval:** commit and push to a review branch or `main` (never `git push --force`, never `git reset --hard`, never `git clean -fd`).
3. Verify the remote commit hash on GitHub matches the intended local commit hash.
4. After AI Studio pull/sync/import, export/re-run `project-integrity.mjs --check` to prove zero silent file or binary asset loss.

## Phase D — Preview Test & Publish Gate
1. Set non-secret build fingerprint env vars during build/deploy: `APP_BUILD_ID`, `APP_COMMIT_SHA`, `APP_GIT_BRANCH`, `APP_BUILD_TIME`.
2. Confirm CI passes: `sync-safety.yml` + `playwright-e2e.yml`.
3. **Only after explicit human approval:** publish/redeploy from the exact approved commit.
4. Verify live fingerprint matches the approved build:
   ```bash
   node scripts/verify-deployment-fingerprint.mjs --url https://networkofgta.ai.studio --expected-build <APP_BUILD_ID> --expected-sha <COMMIT_SHA>
   ```
5. Smoke-test `/api/health/live`, `/api/version`, `/api/health/dependencies`, OAuth callback URLs, Discord Interactions, Twitch EventSub, GitHub Webhook, and Whop Webhook.

## What Blocks Publishing Immediately
- Missing core directories or 0-byte source files.
- Unapproved deletions or unexpected mass deletion.
- Unreviewed database migration or lockfile changes.
- Failing tests, typecheck, or lint.
- Mismatched or stale `buildId` / `commitSha` (e.g., legacy `oS27_mqugPCIlJAqpjETM`).
- Missing required Production environment variables (`SIDEQUEST_ENV=production`, Supabase, `DATABASE_URL`, `SESSION_SECRET`, `INTEGRATION_ENCRYPTION_KEY`, `DISCORD_PUBLIC_KEY`).

## Rollback Plan
1. Do not delete the broken deployment's logs or diagnostics.
2. Record the failing `buildId` and error symptoms in `docs/ai-studio/SESSION_LOG.md`.
3. Redeploy the last known-good revision / Git commit SHA recorded in `docs/ai-studio/RELEASE_FINGERPRINT.md`.
4. For database changes, follow forward-repair instructions in `release/ROLLBACK_AND_FORWARD_REPAIR.md` and `docs/SUPABASE_MIGRATION_AND_ROLLBACK.md` (never drop live tables blindly).
