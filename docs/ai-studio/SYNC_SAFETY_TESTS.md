# SIDEQUESTv2 — Sync Safety & Integrity Test Evidence

> **Executed:** `2026-12-28T12:01Z`  
> **Suite:** `tests/sync-safety.test.mjs` (`12 pass, 0 fail`) + live read-only CLI probes.

## 1. Automated Unit, Regression & Fault-Injection Tests
Command: `node --test --test-reporter=spec tests/sync-safety.test.mjs`

| Test ID | Proof Requirement | Result |
|---|---|---|
| `SYNC-01` | Manifest export is deterministic and stable across repeated runs | `PASS` |
| `SYNC-02` | Snapshot compare detects added, modified, deleted, and binary asset changes | `PASS` |
| `SYNC-03` | Secrets (`.env`, `.env.local`, `.pem`, `service-account.json`) never enter manifests | `PASS` |
| `SYNC-04` | `project-integrity.mjs` refuses to write manifest inside tracked source tree | `PASS` |
| `SYNC-05` | Sync gate blocks mass deletion and unapproved single deletion | `PASS` |
| `SYNC-06` | Deleting 1 human-approved file succeeds; AI approver (`gemini`) is rejected | `PASS` |
| `SYNC-07` | Fault injection: missing `packages/` dir, 0-byte source file, unreviewed migration change all blocked | `PASS` |
| `SYNC-08` | Fault injection: stale deployment (`oS27_mqugPCIlJAqpjETM`) detected; matching build passes | `PASS` |
| `SYNC-09` | Fault injection: conflicting edits between workspace and GitHub snapshots detected | `PASS` |
| `SYNC-10` | ZIP export/import roundtrip preserves text and binary PNG assets with identical SHA-256 manifest digest | `PASS` |
| `SYNC-11` | Disposable temp `git` repo: backup branch restores accidentally deleted file without force push | `PASS` |
| `SYNC-12` | All 13 required recovery docs exist, carry explicit provenance labels, contain zero secrets | `PASS` |

*(Bug caught and fixed by `SYNC-06` during verification: `SOURCE_COUNT_DROP` previously counted explicitly human-approved deletions toward the accidental drop ratio threshold; fixed in `scripts/sync-safety-check.mjs` to count only unapproved source file drops.)*

## 2. Live Workspace & Deployment Probes (Read-Only)
| Command | Exact Outcome | Status |
|---|---|---|
| `node scripts/project-integrity.mjs --write-manifest backups/manifest-20261228-post-recovery.json --csv backups/manifest-20261228-post-recovery.csv --deterministic` | `fileCount: 511`, `sourceFileCount: 508`, `generatedFileCount: 3`, `binaryFileCount: 6`, `secretFilesExcludedCount: 0`, `manifestDigest: 66159e66b3bd47f582166b865e108b16707ff843a0f3265c5d533d65dd9cf942` *(before adding `SYNC_SAFETY_TESTS.md`)* | `PASS` |
| `node scripts/sync-safety-check.mjs` | `ok=true`, `sourceFiles=508`, `binaryFiles=6` (warnings: `GIT_UNAVAILABLE`, `NO_BASELINE_MANIFEST`) | `PASS` |
| `node scripts/verify-deployment-fingerprint.mjs --url https://networkofgta.ai.studio --expected-build rc-20261228-local` | `STALE_OR_MISMATCHED_DEPLOYMENT`, HTTP `404` on `/api/version`, `htmlMarker=oS27_mqugPCIlJAqpjETM`, exit `1` | `PASS` *(stale correctly detected)* |
| `GET http://127.0.0.1:3000/api/version` | `200`, `{"ok":true,"service":"sidequest-network","version":"0.1.0","buildId":"ais-dev-qw367as2f774t6grbo7pnw-00001-g8x"}` | `PASS` |
| `GET http://127.0.0.1:3000/api/health/live` | `200`, `{"ok":true,"status":"live","service":"sidequest-network","version":"0.1.0","buildId":"ais-dev-qw367as2f774t6grbo7pnw-00001-g8x"}` | `PASS` |
| Secret regex scan across `AGENTS.md`, `docs/ai-studio/`, `recovery/`, and 3 new scripts | `SECRET_SCAN_CLEAN=0_HITS` | `PASS` |

## 3. Blocked External Proofs (Require User Access)
- **GitHub remote commit matches intended commit:** `BLOCKED` (no `.git` directory or GitHub access in container).
- **Deployment fingerprint matches intended commit after approved publish:** `BLOCKED` (requires human-approved publish to replace `oS27_mqugPCIlJAqpjETM`).
- **Wrong Google profile & Drive chat history inspection:** `BLOCKED` (requires user access to Chrome profiles / Google Drive).
- **Deleted/unlinked GitHub App binding check:** `BLOCKED` (requires user access to GitHub Settings → Applications → Google AI Studio).
- **No production mutation occurred:** `PASS` (all external calls were read-only HTTP `GET` probes).
