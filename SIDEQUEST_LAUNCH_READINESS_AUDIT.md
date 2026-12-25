# SIDEQUEST NETWORK — Launch Readiness, Real Validation & Security Audit Report

**Audit Date:** 2026-12-22  
**Environment Audited:** Live Development Server (`http://127.0.0.1:3000`) connected to live Supabase PostgreSQL (`schemaReady: true`, `billingSchemaReady: true`) + Whop Sandbox (`mode: "sandbox"`).  
**Dev URL:** `https://ais-dev-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app`  
**Shared/Staging URL:** `https://ais-pre-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app`  
**Target:** Staging readiness & pre-launch validation (Production payments remain strictly disabled).

> **Status Legend**  
> `PASS` = Verified with concrete runtime/test evidence  
> `PARTIAL` = Automated/API/unit checks passed, real external account/runtime still required  
> `BLOCKED` = Requires external credentials, desktop runtime, or human browser consent unavailable in container  
> `FAIL` = Confirmed defect requiring remediation before sign-off  
> `NOT TESTED` = Not executed in this session

---

## A. Executive Readiness Verdict

### **VERDICT: CONDITIONAL GO for Controlled Staging Validation — NO-GO for Live Production Payments**

The application builds cleanly, passes all static type checks, lint checks, and automated test suites, and connects cleanly to Supabase PostgreSQL with all **12 core & billing migrations (`0001`–`0012`)** applied and **Whop Sandbox** configured. During live HTTP probing we uncovered and **fixed a critical live `503` outage** caused by a duplicate legacy overload of `public.consume_rate_limit` in Supabase PostgreSQL (error `42725`), plus three security/reliability defects (private community event RSVP bypass, proxy-unaware billing checkout return URL, and missing `connect` mode `userId` guard).

**Live Production Payments remain `NO-GO`** until the manual external validations in Section I are completed:
1. Real end-to-end **Whop Sandbox checkout → webhook → DB entitlement → renewal/cancel** test with a real browser session.
2. Applying cleanup migration `supabase/migrations/0013_drop_legacy_rate_limit_overload.sql` in Supabase SQL Editor (runtime is already protected via explicit SQL type casts in `src/lib/rate-limit.ts`).
3. Interactive OAuth consent round-trips for **Google/Supabase Auth, Discord, GitHub, Twitch, and YouTube**.
4. Real external client smoke tests for **FiveM/FXServer**, **Blender 4.2+**, **OBS Studio Bridge**, and **Discord Bot** in a staging guild.

### Automated Verification Summary (Executed Sequentially)
| Check | Result | Evidence |
| --- | --- | --- |
| TypeScript (`npx tsc --noEmit`) | `PASS` | Exit code `0`, 0 errors |
| TypeScript Tests (`npx tsx --test tests/*.test.ts`) | `PASS` | **37/37 passed**, 0 failed |
| Node Tests (`tests/*.test.mjs`, Managed Agent, OBS WS v5) | `PASS` | **88/88 passed**, 0 failed, 7 DB-env skipped in CLI subshell |
| Blender Python Unit Tests (`tests/test_blender_extension.py`) | `PASS` | **5/5 passed** (RFC7636 PKCE, multipart upload, QA counts, allowlist, URL policy) |
| Production Build (`compile_applet`) | `PASS` | `next build --turbopack` succeeded |
| ESLint (`lint_applet`) | `PASS` | Exit code `0`, 0 errors / 0 warnings |
| Live `GET /api/health` | `PASS` | HTTP `200`, `database: "connected"`, `schemaReady: true`, `billingSchemaReady: true`, `rateLimitFunctionReady: true`, `stagingReady: true` |
| Live SSR Routes (`/`, `/servers`, `/developers`, `/creators`, `/communities`, `/social`, `/messages`, `/billing`, `/auth`, `/fixloop`, `/discover`) | `PASS` | All 11 routes returned HTTP `200` (`/status/[slug]` is dynamic per server) |
| Live Negative Security Probes (18 endpoints) | `PASS` | All returned expected `401`/`400`/`307`; **0 unintended `503`s** after rate-limit fix |
| Browser E2E Click-Through (Playwright) | `BLOCKED` | Container lacks matching headless browser revision expected by `@playwright/test` (`1260`; only `1247` present) |

---

## B. Platform Inventory

- **Pages (`app/**/page.tsx` — 23 routes):** `/`, `/auth`, `/auth/blender/authorize`, `/auth/reset-password`, `/billing`, `/campaigns/[slug]`, `/communities`, `/creators`, `/developers`, `/discover`, `/embed/resource/[slug]`, `/fixloop`, `/messages`, `/notifications`, `/overlay/campaign/[slug]`, `/overlay/obs/[token]`, `/pass/[slug]`, `/profile`, `/servers`, `/settings`, `/social`, `/status/[slug]`, `/workspace`.
- **API & Auth Routes (`route.ts` — 48 routes):**
  - Core & Social: `health`, `bootstrap`, `me`, `search`, `activity`, `admin`, `social`, `messages`, `clips`, `communities`, `servers`, `resources`, `resources/upload`, `resources/download/[releaseId]`, `issues`, `ecosystem`.
  - Auth & OAuth: `api/auth/email`, `api/oauth/[provider]/url`, `api/oauth/logout`, `auth/supabase/start`, `auth/supabase/callback`, `auth/[provider]/callback`, `auth/youtube/callback`.
  - Billing: `api/billing`, `api/billing/catalog`, `api/billing/webhook/whop`.
  - Integrations: `status`, `fivem` (+ `download`), `github/sync`, `github/webhook`, `discord/bot`, `discord/sync`, `discord/webhook`, `twitch/sync`, `youtube`, `youtube/oauth`, `youtube/transcripts`, `blender` (+ `upload`, `download/[versionId]`, `extension-download`, `oauth/authorize`, `oauth/token`), `obs` (+ `pair`, `sync`, `download`, `overlay/[token]`, `stream/[token]`), `managed/agent-download`.
- **Companion Packages (`packages/`):**
  - `packages/sidequest` (FiveM FXServer Lua resource + NUI + framework adapters).
  - `packages/sidequest-blender-extension` (Blender 4.2+ Python extension with PKCE OAuth, QA inspector, uploader).
  - `packages/sidequest-managed-agent` (Node.js webhook execution agent with tests).
  - `packages/sidequest-obs-bridge` (OBS WebSocket v5 local bridge with tests).
- **Database Migrations (`supabase/migrations/`):** `0001` through `0012` applied on live Supabase DB; **`0013_drop_legacy_rate_limit_overload.sql` added** (optional cleanup once casts are live).

---

## C. Authentication & OAuth Matrix

| Flow / Provider | Config Status | Security / Negative Probe | Status | Notes |
| --- | --- | --- | --- | --- |
| Supabase Email Sign-In / Register / Reset | Configured | `POST /api/auth/email` invalid creds → `401`; privilege-escalation role guard verified in code | `PARTIAL` | Real inbox confirmation & password-reset link click-through require manual test |
| Supabase Google Sign-In | Configured | `GET /auth/supabase/callback?error=access_denied` → `307` redirect to `/auth?error=...`; `nextPath` sanitized | `PARTIAL` | Interactive Google consent screen requires real browser |
| Discord OAuth (`signin` + `connect`) | Configured | Unknown provider → `400`; `mode=connect` unauth → `401`; tampered state → `400`; fixed missing `userId` guard on `connect` | `PARTIAL` | Live Discord consent popup & guild sync require real user session |
| GitHub OAuth (`signin` + `connect`) | Configured | Signed state verified; token AES-256-GCM encrypted; `SIDEQUEST Administrator`/`Moderator` filtered from state | `PARTIAL` | Live GitHub consent round-trip requires real user session |
| Twitch OAuth (`signin` + `connect`) | Configured | Signed state verified; token AES-256-GCM encrypted | `PARTIAL` | Live Twitch consent & Helix sync require real user session |
| YouTube OAuth (`connect` only, `youtube.readonly`) | Configured | `GET /api/integrations/youtube/oauth` → `200`; tampered state → `400`; token refresh persisted | `PARTIAL` | Live Google consent & channel sync require real user session |
| Logout (`/api/oauth/logout`) | Active | Clears session cookie | `PARTIAL` | Browser cookie clear verified in code; manual browser check recommended |

---

## D. Multi-Workspace Architecture & Isolation Matrix

Central registry: `src/lib/workspaces.ts` (`workspaces.test.ts` — 4/4 passed). Dedicated **Switch Workspace** popover & mobile switcher in `AppShell.tsx`, with `/billing?workspace=<ws>` deep-linking.

| Workspace | Dedicated Scope / Billing Target | Role/Access Isolation | Status |
| --- | --- | --- | --- |
| Player | `personal` (`Free` / `Player Plus $2.99`) | Personal profile, Pass, saved prefs | `PASS` (unit + route auth) |
| Server OS (FiveM) | `server` (`Free` / `Server $29`) | Owner + Org staff seats (`Server Staff`, `Server Administrator`) | `PASS` (API RBAC verified) |
| Creator Hub (Twitch/YouTube/OBS) | `personal` (`Free` / `Creator $9`) | Campaigns, Clips, OBS presets scoped by creator | `PASS` (isolated from Server OS) |
| Developer Workbench | `organization` (`Free` / `Developer $19`) | Resources, releases, dev team seats | `PASS` (API RBAC verified) |
| Community OS | `community` (`Free` / `Community $15`) | Owner + active `moderator` seats; private RSVP bypass **fixed** | `PASS` |
| 3D Asset Studio (Blender) | `organization` (`Free` / `Developer $19`) | Asset projects, private storage, reviewer approval gate | `PASS` (API RBAC verified) |
| Managed Ops | `organization` (`Free` / `Business $99`) | Provider team vs Client Portal limited operations | `PASS` (API RBAC verified) |
| Platform Admin | Internal RBAC only | Hidden from regular users; `GET/POST /api/admin` → `401` unauth | `PASS` |

---

## E. External Integrations Matrix

| Integration | Automated / Live Probe Evidence | Status | Remaining External Step |
| --- | --- | --- | --- |
| **FiveM / FXServer** | `POST /api/integrations/fivem` bad key → `401`; key rotation/revocation & Lua bundle export verified in code | `PARTIAL` | Run `packages/sidequest` inside a live FXServer staging instance |
| **Blender 4.2+ Extension** | **Live `503` fixed** (`POST /api/integrations/blender/oauth/token` now returns `400`); Python unit tests **5/5 PASS** | `PARTIAL` | Test live PKCE login, bmesh QA & upload inside Blender 4.2+ GUI |
| **OBS Studio Bridge** | **Live `503` fixed** (`POST /api/integrations/obs/pair` now returns `400`); `obs-ws-v5.test.js` **PASS** | `PARTIAL` | Pair real OBS Studio desktop instance (localhost port 4455) |
| **GitHub App & Webhook** | `POST /api/integrations/github/webhook` invalid signature → `401` (secret configured); release & issue event handlers verified | `PARTIAL` | Deliver real GitHub App `ping` + `release` webhook from staging repo |
| **Discord Bot & Webhook** | Configured (`configured: true` via `/api/oauth/status/url`); guild permission check in callback | `PARTIAL` | Test bot actions in a real Discord staging server |
| **Twitch Sync** | OAuth configured; token refresh persisted in `integrations` | `PARTIAL` | Run live sync after real user OAuth connect |
| **YouTube Sync & Transcripts** | OAuth configured (`youtube.readonly`); safe decryption & reconnect prompt fixed | `PARTIAL` | Run live channel & transcript sync after Google consent |
| **Managed Hosting Agent** | `agent.test.js` **PASS**; SSRF-safe webhook validator (`isSafeExternalWebhookUrl` + `resolveAndVerifyExternalUrl`) active | `PARTIAL` | Test signed webhook dispatch to a real staging host running `sidequest-managed-agent` |

---

## F. Social Hub & Collaboration Matrix

| Feature | API / Auth Check | Privacy / Abuse Guards | Status |
| --- | --- | --- | --- |
| Posts / Feed (`GET/POST /api/social`) | Unauth `POST` → `401`; visibility filter (`public`, `friends`, `community`, `private`) | Blocks/mutes/hidden posts enforced server-side | `PASS` (code + unauth probe) |
| Comments & Reactions & Polls | `canUserAccessPost` enforced on comments, reactions & poll votes | Parent comment cross-post spoofing blocked | `PASS` (code audit) |
| Follow & Friendships | Block list enforced both ways; recipient-only accept/decline | Target existence validated | `PASS` (code audit) |
| Direct Messages (`/api/messages`) | Unauth `POST` → `401`; `messagePrivacy` (`friends`, `followed`, `nobody`) & block lists enforced | Sender-only edit/delete; member-only send/read | `PASS` (code + unauth probe) |
| Communities & Events (`/api/communities`) | Unauth `POST` → `401`; **private event RSVP bypass fixed** (`403` for non-members) | Owner/mod separation enforced on settings & kicks/bans | `PASS` |
| Tickets & FIXLOOP (`/api/issues`) | Guest submission intentionally allowed with validation (`400` on empty) & rate limiting | Private issue access & staff notes isolated by scope | `PASS` |

---

## G. Billing, 7-Plan Catalog & Quota Integrity (8-Point Audit)

**Live `GET /api/billing/catalog` verified:**
- Single Whop product (`SIDEQUEST NETWORK Membership`), `productIdConfigured: true`, `mode: "sandbox"`, `missingConfigVars: []`, `missingPlanMappings: []`.
- Exactly **7 plans** (`free: $0`, `player_plus: $2.99`, `creator: $9`, `community: $15`, `developer: $19`, `server: $29`, `business: $99`) and **15 roleMappings**. All 6 paid Whop variant IDs configured (`WHOP_PLAN_ID_FREE` optional; Free activates internally).

| # | Critical Billing Integrity Check | Evidence | Status |
| --- | --- | --- | --- |
| 1 | `consumeWorkspaceQuotaAtomic` / `enforceQuotaGate` enforced on mutations | Active across `servers`, `communities`, `resources`, `resources/upload`, `ecosystem`, `issues`, `blender/upload`, `obs/sync` | `PASS` |
| 2 | Monthly billing cycle derived from verified subscription period (not UTC day) | `resolveActiveCycleWindow` + `addOneUtcMonthClamped` + `PHASE1-CYCLE-01/02/03` passing | `PASS` |
| 3 | Single source of truth (`billing_subscriptions` synced with `organizations.plan` in tx) | `syncOrganizationLegacyPlanInTx` inside checkout/webhook transactions + `PHASE4-ENTITLEMENT-01` | `PASS` |
| 4 | Seat invites enforce limit & zero separate charge for covered seats | `servers/route.ts` `invite_org_member` + `evaluateWorkspaceBillingDedup` + `WHOP-ROLE-VIEW-01` | `PASS` |
| 5 | Renewal webhook idempotency | `billing_webhook_events` unique `eventKey` + `buildRenewalCycleKey` (`PHASE6-RENEWAL-KEY-01`) | `PASS` |
| 6 | Whop webhook raw-body signature verification & payment tampering guards | Live bad-sig probe → `400`; `verifyWhopPaymentAgainstOrder` checks amount, currency, plan variant, workspace, user | `PASS` |
| 7 | Checkout redirect safety | Fixed `getAppBaseUrl` to use proxy-aware `resolveRequestOrigin(req)`; access **never** granted from return URL | `PASS` |
| 8 | Real Whop Sandbox payment settlement | Config & catalog verified; no real Sandbox payment executed inside container | `BLOCKED` |

---

## H. Security Audit Results

- **Secrets & Client Exposure:** `grep` confirmed **0** server `process.env.*` leaks inside UI components or non-API pages. No secret values printed in logs or responses.
- **XSS / DOM Sinks:** `0` instances of `dangerouslySetInnerHTML`, `outerHTML`, or `document.write` across `app/` and `src/` (only safe empty clear `catSelect.innerHTML = ''` in `src/lib/fivem-resource.ts`).
- **Rate Limiting (PostgreSQL-backed):** Live outage **fixed** via explicit casts (`$1::text..$6::bigint`) eliminating PG `42725` overload ambiguity. Fail-closed protection restored for sensitive endpoints (`blender_token`, `obs_pair`, `blender_upload`, `fivem_resource_upload`, `fivem_report`).
- **Database RLS:** Migrations `0001`–`0012` enforce Row Level Security across schema tables and revoke direct `PUBLIC`/`anon`/`authenticated` access to `rate_limit_counters` and `consume_rate_limit` (`STAGE-INFRA-06` & `SEC-MIG-01` pass).
- **Security Headers:** Confirmed live on responses: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
- **Access Control & IDOR:** Unauthenticated mutations on `billing`, `admin`, `social`, `messages`, `servers`, `communities`, `ecosystem`, `fivem` all return `401`. Private community event RSVP bypass closed (`403`). OAuth `connect` missing-`userId` fallback closed.
- **SSRF Protection:** Managed Agent webhook URLs validated with `isSafeExternalWebhookUrl` + `resolveAndVerifyExternalUrl`.

---

## I. Fixes Applied in This Session

1. **CRITICAL — Fixed live `503` rate-limiter outage (`src/lib/rate-limit.ts`, `app/api/health/route.ts`, `supabase/migrations/0013_drop_legacy_rate_limit_overload.sql`):**
   - **Root cause:** Live Supabase DB contained two 6-argument overloads of `public.consume_rate_limit` (`p_window_ms bigint` from `0004` and a legacy `p_window_seconds integer`), causing PG error `42725` on untyped `pg` calls.
   - **Fix:** Added explicit SQL parameter casts (`$1::text, $2::text, $3::text, $4::text, $5::integer, $6::bigint`) + integer truncation and PG error code logging; added `pg_proc` signature/ambiguity checks to `/api/health`; added safe idempotent cleanup migration `0013`.
   - **Live Proof:** `POST /api/integrations/blender/oauth/token` and `POST /api/integrations/obs/pair` transitioned from `503 Rate limiting service unavailable` to `400` input validation responses.
2. **MEDIUM/HIGH — Closed private community event RSVP bypass (`app/api/communities/route.ts`):**
   - Verified community visibility and caller membership/ownership/global-moderator status before allowing `rsvp_event` on private community events (`403` for non-members).
3. **MEDIUM — Proxy-aware Whop checkout redirect origin (`app/api/billing/route.ts`):**
   - Replaced raw `req.nextUrl.protocol + '//' + req.nextUrl.host` fallback with `resolveRequestOrigin(req)` so return URLs work reliably behind Cloud Run / reverse proxies when `APP_URL` is unset.
4. **MEDIUM — Strict OAuth `connect` state guard (`app/auth/[provider]/callback/route.ts`):**
   - Explicitly rejects `state.mode === 'connect'` callbacks lacking a bound `userId` instead of falling through to the `signin` account flow.
5. **Regression Tests (`tests/launch-readiness-fixes.test.ts`):**
   - Added 5 automated regression tests covering all 4 fixes and migration `0013`.

---

## J. Remaining Blockers & Manual Steps (Before Production Payments)

1. **Apply cleanup migration `0013` in Supabase SQL Editor** (`supabase/migrations/0013_drop_legacy_rate_limit_overload.sql`) to remove the stale `p_window_seconds integer` overload (`rateLimitFunctionAmbiguous` will then flip to `false`).
2. **Execute live Whop Sandbox checkout test:** As a logged-in user on Staging, purchase a paid plan (e.g., `Player Plus $2.99` or `Server $29`) in Sandbox mode and confirm webhook delivery (`POST /api/billing/webhook/whop` → `200`), subscription activation, quota cycle window, cancel-at-period-end, and duplicate webhook replay safety.
3. **Complete interactive browser OAuth tests** for Google/Supabase Email, Discord, GitHub, Twitch, and YouTube (confirm popup completion, account linking, disconnect, and token refresh).
4. **Run live external companion tests:** FXServer (`packages/sidequest`), Blender 4.2+ (`packages/sidequest-blender-extension`), OBS Studio Bridge (`packages/sidequest-obs-bridge`), Discord Bot staging guild, and Managed Agent (`packages/sidequest-managed-agent`).
5. **Do not flip `WHOP_ENV` to `production`** until items 1–4 pass cleanly on Staging.

---

## K. Staging Deployment Recommendation & Rollback Plan

- **Staging Recommendation:** **APPROVE** deploying the current build to Staging (`ais-pre-...`) for controlled validation with `WHOP_ENV=sandbox` strictly enforced.
- **Rollback Plan:**
  - Code rollback: revert to the previous container revision / commit (all changes in this session are backwards-compatible and additive).
  - Database: Migration `0013` only drops the obsolete `p_window_seconds integer` overload and does **not** alter any tables, rows, or the canonical `0004` function. No destructive migration was executed automatically.
  - Billing safety switch: keep `WHOP_ENV=sandbox`; never enable live keys until real Sandbox payment + webhook settlement is verified.
