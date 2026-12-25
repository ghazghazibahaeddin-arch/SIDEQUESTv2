# SIDEQUEST NETWORK — Complete Supabase Migration & Rollback Guide

## 1. Architecture Overview (Supabase-First)
SIDEQUEST NETWORK runs on **Supabase** for authentication, relational persistence, file storage, and selective live channels:
- **Supabase Auth (`@supabase/supabase-js` + `@supabase/ssr`)**: Email/Password sign-up (with email confirmation & resend), sign-in, sign-out, password reset (`/auth/reset-password`), PKCE Google OAuth popup flow (`/auth/supabase/callback`), and HTTP-only SSR cookie refresh via `middleware.ts`.
- **Supabase PostgreSQL (`DATABASE_URL`)**: Accessed through **Drizzle ORM** (`src/db/schema.ts`, `src/db/index.ts`, `src/db/drizzle.config.ts`). All 51 tables have strict **Row Level Security (RLS)** enabled (`supabase/migrations/0002_rls_and_security.sql`), complemented by server-side RBAC enforcement.
- **Supabase Storage**: Private bucket (`sidequest-assets` by default, configurable via `SUPABASE_ASSETS_BUCKET`) using `sb://<bucket>/<objectKey>` references, magic-byte validation, SHA-256 verification, and short-lived signed URLs (`src/lib/asset-storage.ts`).
- **Supabase Realtime**: Enabled strictly for live `public.messages` and `public.notifications` delivery (`supabase_realtime` publication).
- **Independent Integrations Preserved**: Discord, GitHub, Twitch, and YouTube Data API v3 (`GOOGLE_YOUTUBE_*`) OAuth2 integrations, FiveM `/sqreport`, OBS Bridge, and Blender PKCE continue operating seamlessly using AES-256-GCM encrypted token storage and `sq_session` HMAC cookies.

---

## 2. Exact Environment Variables & Where to Extract Them

Configure these keys in **Google AI Studio Secrets** or **Cloud Run / Secret Manager**:

1. **`NEXT_PUBLIC_SUPABASE_URL`**
   - Where to find: **Supabase Dashboard -> Project Settings -> API -> Project URL** (e.g. `https://<project-ref>.supabase.co`).
2. **`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`**
   - Where to find: **Supabase Dashboard -> Project Settings -> API -> Project API keys -> `anon` / `publishable` key**.
3. **`SUPABASE_SECRET_KEY`** *(Server-only — NEVER expose in browser code or `NEXT_PUBLIC_*`)*
   - Where to find: **Supabase Dashboard -> Project Settings -> API -> Project API keys -> `service_role` / `secret` key**.
4. **`DATABASE_URL`**
   - Where to find: **Supabase Dashboard -> Project Settings -> Database -> Connection string -> URI**.
   - Recommended for Next.js serverless/Cloud Run: **Transaction Pooler (port `6543`)** or **Session Pooler (port `5432`)** with SSL enabled. Replace `[YOUR-PASSWORD]` with your database password.
5. **`APP_URL`**
   - Set per environment:
     - **Platform / Production**: `https://networkofgta.ai.studio`
     - **Development**: `https://ais-dev-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app`
6. **Signing & Encryption Secrets (Required in Staging & Production)**
   - **`SESSION_SECRET`**: Persistent >=32-char random hex secret (`openssl rand -hex 32`).
   - **`INTEGRATION_ENCRYPTION_KEY`**: Persistent 64-char hex key (`openssl rand -hex 32`).

### Supabase Auth URL Configuration
In **Supabase Dashboard -> Authentication -> URL Configuration**:
- **Site URL**: `https://networkofgta.ai.studio`
- **Additional Redirect URLs**:
  - `https://networkofgta.ai.studio/auth/supabase/callback`
  - `https://ais-dev-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app/auth/supabase/callback`
  - `https://networkofgta.ai.studio/auth/reset-password`

### Supabase Google OAuth Provider
In **Supabase Dashboard -> Authentication -> Providers -> Google**:
- Enable Google provider using your Google Cloud OAuth Client ID & Secret, and register Supabase's authorized redirect URI (`https://<project-ref>.supabase.co/auth/v1/callback`) in Google Cloud Console.

---

## 3. Applying SQL Migrations & Running the Data Migration

### Order of SQL Migrations
Run in order against Supabase PostgreSQL (via Supabase SQL Editor or `psql "$DATABASE_URL"`):
1. `supabase/migrations/0001_initial_schema.sql` — Core 51 tables, PKs, FKs, unique keys, and indexes.
2. `supabase/migrations/0002_rls_and_security.sql` — Security helper functions (`current_sq_user_id()`, `is_sq_staff()`), `ENABLE ROW LEVEL SECURITY`, strict tenant policies, locked-down secret tables, and `supabase_realtime` publication for `messages` & `notifications`.
3. `supabase/migrations/0003_storage_buckets_and_policies.sql` — Private `sidequest-assets` Storage bucket (`public = false`, 100 MiB file limit, allowed 3D/archive MIME types) and `storage.objects` owner/published-asset policy.
4. `supabase/migrations/0004_supabase_rate_limiting.sql` — Centralized `public.rate_limit_counters` table (table #52), atomic `public.consume_rate_limit(...)` & `public.cleanup_expired_rate_limit_counters()` SQL functions, strict RLS, and revoked `anon`/`authenticated` PostgREST privileges.

### Verification Checklist
Run in order against Supabase PostgreSQL (via Supabase SQL Editor or `psql "$DATABASE_URL"`):
1. Apply all SQL migrations in `supabase/migrations/` in numeric order (`0001_initial_schema.sql` through the latest migration).
2. Confirm RLS is enabled across all public tables and verify `/api/health` returns `ok: true` and `schemaReady: true`.

---

## 4. Backup & Recovery Plan
1. Keep Supabase automated daily backups and Point-in-Time Recovery (PITR) enabled on the production project.
2. Before major schema migrations, take a manual logical snapshot (`pg_dump`) outside version control under `backups/` (gitignored).
3. To roll back a failed deployment revision without altering data, redeploy the previous container revision and restore from Supabase PITR if a schema change must be reverted.
