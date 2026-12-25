# SIDEQUEST NETWORK — Deployment, Backup & Privacy Architecture

## 1. Deployment Architecture
- **Runtime**: Next.js 15+ App Router (`npm run build && npm run start` on port 3000).
- **Database**: Supabase PostgreSQL (`DATABASE_URL`) using Drizzle ORM (`src/db/schema.ts`), pooled connections (`src/db/index.ts`), and strict PostgreSQL Row Level Security (`supabase/migrations/0002_rls_and_security.sql`).
- **Authentication**: Supabase Auth (`@supabase/supabase-js` + `@supabase/ssr`) for Email/Password verification, password reset, and Google OAuth, integrated alongside Discord/GitHub/Twitch/YouTube OAuth2 with HMAC-signed state and HTTP-only `sq_session` cookies (`src/lib/auth.ts`).
- **Persistent Asset Storage**: Supabase Storage (`SUPABASE_ASSETS_BUCKET`, defaulting to `sidequest-assets`) with private bucket policies (`public = false`), `sb://` object paths, magic-byte + SHA-256 verification, and short-lived signed download URLs (`src/lib/asset-storage.ts`). In Staging/Production, uploads fail safely with HTTP `503` if Supabase Storage credentials are unset (no ephemeral `/tmp` fallback).
- **Realtime Updates**: Supabase Realtime enabled strictly for live `public.messages` and `public.notifications` delivery.
- **Centralized Rate Limiting**: Supabase PostgreSQL atomic counter table (`public.rate_limit_counters`) and SQL function (`public.consume_rate_limit(...)`) over server-side `DATABASE_URL` (`src/lib/rate-limit.ts`), with hashed IP/user identifiers, strict RLS isolation, and fail-closed enforcement on sensitive routes (no Redis/Upstash and no in-memory fallback in Staging/Production). Authentication routes rely on Supabase Auth's built-in limits.

## 2. Secrets & Key Management
- **Strict Runtime Enforcement (`src/lib/secrets.ts`)**:
  - `SIDEQUEST_ENV`: Must be `development`, `staging`, or `production` (unknown values are rejected in deployment environments).
  - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, and `DATABASE_URL`: Required for Supabase Auth, Storage, and PostgreSQL. `SUPABASE_SECRET_KEY` and `DATABASE_URL` are strictly server-side secrets.
  - `SESSION_SECRET`: Required persistent >=32-character secret in Staging and Production for OAuth state & `sq_session` HMAC signing.
  - `INTEGRATION_ENCRYPTION_KEY`: Required persistent 64-character hex key or >=32-character secret in Staging and Production for AES-256-GCM integration token encryption and Blender upload grants.
  - Ephemeral process secrets are strictly gated to local `development`/`test` runtimes (`NODE_ENV !== 'production'`).
  - `GEMINI_API_KEY` is never used as a fallback for session signing or token encryption.
- **Secret Rotation**: Verify whether encrypted records exist in `integrations` or `youtube_connections` before rotating `INTEGRATION_ENCRYPTION_KEY`, and store persistent staging/production keys in Google AI Studio Secrets / Secret Manager.

## 3. Database Migrations, RLS & Schema Management
- Schema changes are tracked in `src/db/schema.ts`, Drizzle Kit (`src/db/drizzle.config.ts`), and additive SQL migrations under `supabase/migrations/`.
- All 52 public tables enable Row Level Security (`ENABLE ROW LEVEL SECURITY`), locking down token/secret tables (`auth_credentials`, `integrations`, `fivem_server_keys`, `obs_*`, `blender_oauth_codes`, `blender_sessions`, `youtube_connections`, `rate_limit_counters`) from direct client PostgREST access.
- Staging and Production must use isolated Supabase projects/databases (`DATABASE_URL`)—never share a mutable staging DB with live production data.

## 4. Backup & Disaster Recovery Plan
- **Automated Daily Snapshots & Point-in-Time Recovery (PITR)**: Enabled on Supabase PostgreSQL (`supabase.com`).
- **Logical Backups**: Create read-only PostgreSQL dumps (`pg_dump "$DATABASE_URL"`) stored outside version control (`backups/`, gitignored).
- **Recovery Point Objective (RPO)**: <= 5 minutes via PITR WAL archiving.
- **Recovery Time Objective (RTO)**: <= 30 minutes via project/database restore and container redeployment.

## 5. Privacy & Data Handling
- **No Credential Harvesting**: Never stores Rockstar, PlayStation, Xbox, Discord, or third-party passwords.
- **Minimal Diagnostic Scope**: FiveM `/sqreport` collects `Config.CollectRawIdentifiers = false` by default; server diagnostics require explicit opt-in.
- **Tenant & Moderation Isolation**: Internal server notes, direct messages (enforcing `everyone` / `friends` / `followed` / `nobody`), and community moderation queues are strictly scoped—no shared global blacklists.
- **Player Pass Consent**: Users control credential visibility, duration, and instant revocation.
