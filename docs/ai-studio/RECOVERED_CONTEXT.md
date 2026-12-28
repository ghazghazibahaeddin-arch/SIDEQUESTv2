# SIDEQUESTv2 — Recovered Project Context (Verified Facts Only)

> **Critical Disclaimer:** This document is **NOT** a recovered verbatim transcript of the lost Google AI Studio Build conversation. It compiles **only** facts currently verifiable in source files, live deployment probes, or explicitly visible session metadata. Missing conversation turns are marked `UNKNOWN` and are **never fabricated or guessed**.

## Classification Legend
- `VERIFIED_IN_SOURCE` — Proven directly by reading files in `/app/applet`.
- `VERIFIED_IN_GIT` — Proven by a Git commit SHA (currently unavailable: no `.git` directory).
- `VERIFIED_IN_DEPLOYMENT` — Proven by live HTTP probes against deployed URLs.
- `USER_REPORTED` — Stated by the user; not independently verifiable from inside the container.
- `INFERRED` — Logical deduction from source structure (requires confirmation).
- `UNKNOWN` — No verifiable evidence available.

## 1. Decisions & Requirements (`USER_REPORTED` / `VERIFIED_IN_SOURCE`)
| Item | Status | Evidence |
|---|---|---|
| Full Security Master & Hardening register, `src/lib/security/`, migration `0022_security_hardening.sql`, security docs & tests | `VERIFIED_IN_SOURCE` | Files exist in `src/lib/security/`, `supabase/migrations/0022_security_hardening.sql`, `docs/security/`, `tests/security-master.test.ts` |
| Real Discord HTTP Interactions endpoint with Ed25519 signature verification | `VERIFIED_IN_SOURCE` | `src/lib/discord-interactions.ts`, `app/api/integrations/discord/interactions/route.ts`, `tests/discord-interactions.test.ts` |
| Whop single-product 7-plan billing + 10 standalone developer tool bundles | `VERIFIED_IN_SOURCE` | `src/lib/billing/`, `src/lib/dev-products/`, `.env.example` |
| YouTube OAuth restricted to `youtube.readonly` (no `force-ssl`) | `VERIFIED_IN_SOURCE` | `scripts/verify-routes.mjs` assertion & `app/api/integrations/youtube/oauth` |
| User wants live verification of Discord + Twitch + YouTube + GitHub without modifying production | `USER_REPORTED` | Prior audit request in session metadata |
| User reported publishing/syncing a new version | `USER_REPORTED` | Prior message: "لقد نشرت النسخة كل ما هليك هو مزامنت الكود" / "الان كل شيئ تمام فعليت" |
| User reports lost AI Studio Build chat parts, login/logout file shifts, and stale published/sync state | `USER_REPORTED` | Current GO PROMPT request |

## 2. Proven Technical Fixes Present in Source (`VERIFIED_IN_SOURCE`)
- `src/lib/security/secret-access.ts` — camelCase-safe `SENSITIVE_KEY_RE` redacting prefixed sensitive keys (`agentWebhookUrl`, etc.).
- `app/api/integrations/github/webhook/route.ts` — stateless HMAC-verified `ping` handled before `claimWebhookDeliveryOnce`.
- `next.config.mjs` — `X-DNS-Prefetch-Control: off`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, production-only HSTS.
- `app/api/health/dependencies/route.ts` — live checks for `migration0021`, `migration0022`, `GOOGLE_YOUTUBE_CLIENT_ID`/`SECRET`, `discordBot`, `discordInteractions`.
- `app/api/health/route.ts` — `HEALTH_CHECK_SECRET`-gated diagnostics in strict mode (`staging`/`production`); now includes `buildFingerprint` only when authorized.
- `app/api/bootstrap/route.ts` — redacts internal setup hints when `strict` mode is active.
- `app/api/integrations/obs/overlay/[token]/route.ts` & `stream/[token]/route.ts` — per-IP rate limiting.
- `app/api/version/route.ts` & `src/lib/build-fingerprint.ts` — non-secret build fingerprint added during this recovery session.

## 3. Proven Live Deployment Facts (`VERIFIED_IN_DEPLOYMENT`, `2026-12-28T11:41Z`)
- `https://networkofgta.ai.studio` serves legacy build marker `oS27_mqugPCIlJAqpjETM`.
- 7 newer pages return `404`: `/integrations`, `/billing`, `/developer-products`, `/fivem-studio`, `/privacy`, `/terms`, `/links`.
- 7 newer APIs return `404`: `/api/health/live`, `/api/health/dependencies`, `/api/integrations/discord/interactions`, `/api/integrations/discord/channels`, `/api/integrations/twitch/eventsub`, `/api/integrations/youtube/quota`, `/api/billing/webhook/whop`.
- `/api/health` returns `503` (`environment: "development"`, `database: "unconfigured"`, 6 missing core secrets).
- All 4 OAuth providers report unconfigured on the live site; all 6 security headers are absent.
- `https://ais-pre-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app` returns `404` on `/`, `/api/health/live`, `/api/health/dependencies`.

## 4. Proven Historical Archive Relationships (`VERIFIED_IN_SOURCE`)
- `source_local` (`495` files, `7,826,805` bytes) preserves **100%** of `SIDEQUEST_REPAIRED_v1_2.zip` (`434` files, `0` removed, `61` added, `41` modified) and **100%** of `audit/SHA256SUMS.txt` (`399` files, `0` removed, `96` added, `18` modified).
- Baseline archive: `backups/SIDEQUEST_LOCAL_BASELINE_20261228-1157.zip` (SHA-256 `d03170ba4478e623f75ac5a19ae705b835a171c0c29ec6a9622afc88d751e9c8`).

## 5. Git & AI Studio Chat Facts (`VERIFIED_IN_GIT` / `UNKNOWN`)
- Git commit history inside `/app/applet`: **`UNKNOWN`** (no `.git` directory).
- Original AI Studio Build conversation turns before compaction: **`UNKNOWN`** (stored outside container in Google AI Studio / Google Drive).
- Exact reason why `https://networkofgta.ai.studio` did not update after user's Publish: **`INFERRED`** (either deployed to a different URL/project, failed/incomplete redeploy, or separate Cloud Run revision binding — requires user verification in hosting/AI Studio UI).

## 6. Note on Recovery of Lost Google AI Studio Chat
Original chat history cannot be reconstructed from application code. If it does not appear in AI Studio History, Google Drive (`Google AI Studio` folder / Trash / Version history), or Browser History, recovery requires contacting Google AI Studio support and may not be possible.
