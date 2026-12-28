# SIDEQUESTv2 — Persistent Project Context

> **Source labels:** Every fact below is marked `VERIFIED_IN_SOURCE`, `VERIFIED_IN_DEPLOYMENT`, or `USER_REPORTED` based on direct inspection on `2026-12-28`. Contains **zero secrets**.

## 1. Identity & Stack (`VERIFIED_IN_SOURCE`)
- **Product:** `SIDEQUEST NETWORK` (`SIDEQUESTv2`) — FiveM & GTA ecosystem combining FIXLOOP issue intelligence, Social Hub, Server OS, Developer Workbench, Creator Hub, Community OS, FiveM Studio, Billing (Whop), and 3D Asset Studio. (`metadata.json`)
- **Framework:** Next.js `^15.4.9` (runtime `15.5.31` reported in `docs/security/SECURITY_TEST_EVIDENCE.md`), React `19.2.1`, TypeScript `5.9.3`, Tailwind CSS `4.1.11`, `motion` `^12.23.24`, `lucide-react` `^0.553.0`. (`package.json`)
- **Database / Auth / Storage:** Supabase + PostgreSQL (`pg ^8.23.1`, `drizzle-orm ^0.45.4`, `@supabase/ssr`, `@supabase/supabase-js`). Migrations live in `supabase/migrations/0001_initial_schema.sql` through `0022_security_hardening.sql`.
- **Billing:** Whop TypeScript SDK (`@whop/sdk ^2.8.1`) — single product with 7 membership variants (`Free`, `Player Plus`, `Creator`, `Community`, `Developer`, `Server`, `Business`) plus 10 standalone developer tool bundles (`WHOP_DEV_BUNDLE_01..10`). (`src/lib/billing/`, `src/lib/dev-products/`, `.env.example`)
- **AI / Analysis:** `@google/genai ^2.4.0` used strictly server-side (`process.env.GEMINI_API_KEY`, capability `MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API` in `metadata.json`).
- **Build Output:** `output: 'standalone'` (`next.config.mjs`), containerized via `Dockerfile` (`oven/bun:1-slim` → `node:22-bookworm-slim`, port `8080`).

## 2. Key Directories & Responsibilities (`VERIFIED_IN_SOURCE`)
- `app/` — 44 App Router pages + 84 API route handlers (including newly added `/api/version`).
- `src/db/` — Drizzle ORM schema (`schema.ts`) and PostgreSQL connection helpers (`index.ts`).
- `src/lib/` — 139+ source modules covering auth, RBAC, security, billing, OAuth, integrations, FiveM Studio, OBS streaming, and build fingerprinting (`src/lib/build-fingerprint.ts`).
- `src/lib/security/` — Unified security layer (`types`, `errors`, `authorization`, `request-context`, `secret-access`, `webhook-security`, `audit`, `index`).
- `packages/` — Companion artifacts:
  - `sidequest/` (FiveM Lua resource)
  - `sidequest-resources/` (`sq_bridge`, `sq_event_guard`, `sq_inventory_audit`, `sq_startup_planner`)
  - `sidequest-blender-extension/` (Blender Python add-on)
  - `sidequest-obs-bridge/` (Electron OBS WebSocket v5 bridge)
  - `sidequest-managed-agent/` & `sidequest-desktop-agent/` & `sidequest-test-agent/`
- `supabase/migrations/` — Canonical ordered SQL migrations (`0001`–`0022`). Note legacy `migrations/0001_qa_remediation.sql` also exists.
- `public/downloads/` — Generated ZIP archives built by `scripts/build-packages.mjs`.
- `public/assets/aistudio/` — Imported reference screenshot/text files (do not delete without human review).
- `docs/security/` — Security Master Register, Threat Model, Control Matrix, Fix Log, Test Evidence, Post-Fix Independent Review.
- `docs/ai-studio/` — Persistent AI Studio continuity & sync governance docs (this folder).
- `recovery/` — Read-only recovery snapshots, hash matrices, diff reports, and chat-history status.
- `scripts/` — `verify-routes.mjs`, `build-packages.mjs`, `project-integrity.mjs`, `sync-safety-check.mjs`, `verify-deployment-fingerprint.mjs`.
- `.github/workflows/` — `playwright-e2e.yml`, `build-obs-bridge-win.yml`, `sync-safety.yml`.

## 3. Business & Security Invariants (Do Not Break)
- Never expose secrets or internal diagnostic stacks on unauthenticated `staging`/`production` endpoints (`/api/health` gates diagnostics behind `HEALTH_CHECK_SECRET`; `/api/bootstrap` redacts setup hints when `strict` is true).
- Keep `src/lib/security/secret-access.ts` redaction intact (camelCase-safe `SENSITIVE_KEY_RE`).
- Keep GitHub webhook `ping` HMAC-verified before `claimWebhookDeliveryOnce`; keep fail-closed `503` on state-mutating webhook events when DB is unreachable.
- Keep Discord HTTP Interactions Ed25519 signature verification (`±5m` timestamp skew) and `BigInt` guild permission checks (`src/lib/discord-interactions.ts`).
- Keep YouTube OAuth scoped to `youtube.readonly` (no `force-ssl`).
- Keep `supabase/migrations/0022_security_hardening.sql` invariants: `webhook_deliveries` table, `SET search_path = public` on `is_sq_admin` and `is_sq_org_resource_reader`.
- Keep all billing/entitlement mutations server-authoritative with idempotency keys and webhook signature validation.

## 4. Integrations & Environment Variable Names Only
- **Core:** `APP_URL`, `NEXT_PUBLIC_APP_URL`, `SIDEQUEST_ENV`, `SESSION_SECRET`, `INTEGRATION_ENCRYPTION_KEY`, `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`.
- **OAuth & Bots:** `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN`, `DISCORD_BOT_CLIENT_ID`, `DISCORD_PUBLIC_KEY`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY_BASE64`, `GITHUB_WEBHOOK_SECRET`, `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`, `TWITCH_EVENTSUB_SECRET`, `GOOGLE_YOUTUBE_CLIENT_ID`, `GOOGLE_YOUTUBE_CLIENT_SECRET`, `GOOGLE_YOUTUBE_REDIRECT_URI`, `YOUTUBE_API_KEY`.
- **Billing & Licensing:** `WHOP_API_KEY`, `WHOP_WEBHOOK_SECRET`, `WHOP_ACCOUNT_ID`, `WHOP_ENV`, `WHOP_PRODUCT_ID`, `WHOP_PLAN_ID_*`, `WHOP_PRICES_JSON`, `WHOP_DEV_BUNDLE_01..10`, `DEV_LICENSE_SIGNING_SECRET`, `BILLING_RECONCILE_SECRET`.
- **Ops & Build Fingerprint:** `HEALTH_CHECK_SECRET`, `APP_BUILD_ID`, `APP_COMMIT_SHA`, `APP_GIT_BRANCH`, `APP_BUILD_TIME`.

## 5. Standard Commands (`package.json`)
- Install (frozen): `bun install --frozen-lockfile`
- Typecheck: `npx tsc --noEmit` (run standalone, not in parallel with lint/tests on 4 GB container)
- Lint: `npm run lint`
- Unit/TS tests: `bun test tests/*.test.ts`
- Node/MJS tests: `node --test tests/*.test.mjs`
- Sync safety tests: `node --test tests/sync-safety.test.mjs`
- Package tests: `npm run test:packages`
- Python Blender tests: `npm run test:python`
- Build: `npm run build`
- Integrity manifest: `node scripts/project-integrity.mjs --write-manifest backups/manifest.json --deterministic`
- Sync gate: `node scripts/sync-safety-check.mjs --baseline backups/manifest.json`
- Deployment check: `node scripts/verify-deployment-fingerprint.mjs --url https://networkofgta.ai.studio --expected-build <id>`

## 6. Known Blockers (`2026-12-28`)
1. **`https://networkofgta.ai.studio` is stale (`VERIFIED_IN_DEPLOYMENT`):** Still serving legacy build `oS27_mqugPCIlJAqpjETM`, returning `404` on 7+ newer pages and 7+ newer API routes, `503` on `/api/health` (`environment: "development"`, `database: "unconfigured"`, 6 missing secrets).
2. **No `.git` directory in container (`VERIFIED_IN_SOURCE`):** Remote GitHub repository commit SHA and branch binding cannot be inspected from `/app/applet`.
3. **AI Studio chat history unavailable from container (`BLOCKED`):** Stored outside workspace in Google AI Studio backend / Google Drive.
4. **`DISCORD_PUBLIC_KEY` unset locally (`RECOVERED_FROM_VISIBLE_CONTEXT`):** Discord HTTP Interactions endpoint returns `503` until set.
5. **`bun audit`:** 29 advisories (23 high, 6 moderate) in transitive `tar@7.5.24` (`@tailwindcss/postcss > @tailwindcss/oxide > tar`).
6. **Container RAM constraint:** Do not run Playwright Chromium concurrently with the Next.js dev server inside this container. Run E2E in GitHub Actions (`playwright-e2e.yml`).
