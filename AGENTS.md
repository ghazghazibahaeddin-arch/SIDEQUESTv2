# AGENTS.md — Mandatory Engineering & Sync Safety Rules for SIDEQUESTv2

These rules apply to every AI coding agent and automated tool operating in this repository. They exist to prevent silent file loss, accidental overwrites, secret leakage, broken sync states, and unverified deployments.

## 1. Non-Destructive File & Edit Discipline
- **Never delete existing files or directories** without a written deletion list approved by the human owner in `docs/ai-studio/approved-deletions.yml` (AI approvals are invalid and rejected by `scripts/sync-safety-check.mjs`).
- **Never overwrite an entire file** to change one function or config key. Use targeted surgical edits.
- **Before modifying any file:**
  1. Read the relevant file or section and understand its exports and callers.
  2. Record its baseline SHA-256 hash or create a snapshot under `backups/` (`node scripts/project-integrity.mjs --write-manifest backups/<label>.json`).
  3. State why the change is required.
- **After modifying any file:**
  1. Confirm the file still exists and is non-empty (no 0-byte source files).
  2. Review the exact diff against baseline.
  3. Run the relevant unit/integration tests and typecheck/lint checks.
  4. Verify no exports, routes (`app/`), migrations (`supabase/migrations/`), or binary assets (`public/`) were accidentally dropped.
- **No mass rewrites or full-project restructuring** without explicit human approval.
- **If existing code is unclear, stop and ask** rather than deleting or replacing the implementation.
- **Make one small, testable change per step.**

## 2. Config, Lockfiles, Secrets & Database Safety
- **Do not edit `package.json` or `bun.lock`** without a documented reason and passing `bun install --frozen-lockfile` + tests.
- **Never read, print, commit, zip, or log secrets** (`.env`, OAuth secrets, Supabase keys, Whop keys, Discord/GitHub tokens, webhook URLs). Refer to environment variable names and configured booleans only.
- **Never execute destructive database operations** (dropping tables, truncating data, rewriting applied migrations). Add forward-only migrations under `supabase/migrations/`.
- **Never modify, rename, delete, or re-upload `.aistudio/` internal metadata or Google Drive chat-history files.**

## 3. External Actions Strictly Forbidden Without Explicit Human Approval
- Never trigger **Publish**, **Republish**, **Sync**, **Push**, **Pull**, **Restore**, **Remix**, **Disconnect**, or **Delete**.
- Never run `git push --force`, `git reset --hard`, `git clean -fd`, bulk deletion, or force overwrite.
- Never assume `main`, AI Studio workspace, GitHub repo, or the published deployment is the newest copy — **prove it with SHA-256 hashes, commit SHAs, and diffs.**

## 4. Mandatory Stop Conditions
Immediately halt work and emit a report if:
- Deleted file count increases unexpectedly or exceeds the threshold in `scripts/sync-safety-check.mjs`.
- Any core directory (`app/`, `src/`, `packages/`, `supabase/`, `tests/`, `docs/`, `public/`) is missing.
- Any source file becomes 0 bytes.
- Unexpected changes appear in `supabase/migrations/`, `package.json`, `bun.lock`, `.env.example`, or `.github/workflows/`.
- A live deployment fingerprint does not match the intended build ID / commit SHA.

## 5. Daily Workflow (Follow Every Session)
1. Read `AGENTS.md`, `docs/ai-studio/PROJECT_CONTEXT.md`, and `docs/ai-studio/STATE_OF_WORK.md`.
2. Check workspace state (`git status` if `.git` exists; otherwise `node scripts/sync-safety-check.mjs`).
3. Create a baseline manifest/ZIP snapshot under `backups/` before large edits.
4. State the exact files you intend to touch and why.
5. Apply minimal targeted edits only.
6. Run `node scripts/sync-safety-check.mjs --baseline backups/<label>.json` and relevant tests.
7. Append to `docs/ai-studio/SESSION_LOG.md` and update `docs/ai-studio/STATE_OF_WORK.md`.
8. Prepare a proposed commit/sync summary for human review — **wait for explicit user approval** before any GitHub push or Publish.
9. After an approved publish, verify `scripts/verify-deployment-fingerprint.mjs` and smoke-test live endpoints.
