# SIDEQUESTv2 — Migration & Rollback Plan (`0020` & `0021`)

## 1. `supabase/migrations/0020_go_fix_hardening.sql` (Additive & Idempotent)
1. Creates `public.oauth_nonces` (`nonce_hash PRIMARY KEY, expires_at, consumed_at`), index `idx_oauth_nonces_expires_at`, enables RLS, and runs `REVOKE ALL ON TABLE public.oauth_nonces FROM anon, authenticated`.
2. Creates `public.policy_consents` (`id, user_id, policy_version, privacy_accepted, terms_accepted, accepted_at`), index `idx_policy_consents_user_accepted`, enables RLS with self/staff read policy `policy_consents_self_read`.
3. Replaces `community_events_read` policy on `public.community_events` to hide private/invite-only community events from non-members querying PostgREST directly.
   - **Bug fixed in deep pass:** Corrected policy column reference from non-existent `created_by_user_id` to actual schema column `creator_id`.

## 2. `supabase/migrations/0021_go_fix_deep_hardening.sql` (Additive & Idempotent)
1. **A2 (`public.billing_webhook_events`):** Adds `attempt_count`, `lease_owner`, `lease_expires_at`, `next_retry_at`, `last_error_code` + retry index.
2. **A1/A5 (`public.billing_orders`):** Adds `fulfillment_status`, `idempotency_key` + unique partial indexes `uq_billing_orders_idempotency_key` and `uq_billing_orders_one_pending_ws`.
3. **A11 (`public.billing_membership_cancellations`):** Durable retry queue for old Whop membership cancellations (RLS enabled, revoked from `PUBLIC, anon, authenticated`).
4. **A14 (`public.workspace_upgrade_requests`):** Owner approval workflow table (RLS enabled, revoked from `PUBLIC, anon, authenticated`).
5. **B1 (`public.dev_product_licenses`):** Adds `encrypted_key_once`, `key_delivered_at`, `key_version`, `key_expires_at` for atomic one-time AES-256-GCM key reveal and key rotation.
6. **E2 (`public.account_deletion_jobs`):** Durable account deletion step tracking table (RLS enabled, revoked from `PUBLIC, anon, authenticated`).

## Live DB Status (Verified via `GET /api/health/dependencies`)
- `migration0021.ready`: **`false`** (pending apply on live Supabase).
- Missing items reported live: `billing_membership_cancellations`, `workspace_upgrade_requests`, `policy_consents`, `account_deletion_jobs`, `billing_webhook_events.lease_owner`, `billing_webhook_events.lease_expires_at`, `billing_orders.fulfillment_status`, `billing_orders.idempotency_key`, `dev_product_licenses.encrypted_key_once`, `dev_product_licenses.key_version`.
- **CRITICAL DEPLOYMENT ORDER:** Because `app/api/billing/webhook/whop/route.ts` and `app/api/billing/route.ts` now reference the new `0021` columns in Drizzle, **`0020` and `0021` MUST be applied to Staging/Production Supabase BEFORE serving live billing checkout or webhook writes**. Read-only and auxiliary routes (`/api/billing/catalog`, `/api/health`, `/api/health/dependencies`, `/api/dev-products/purchases`, `/api/dev-products/licenses/rotate`, `/api/privacy`, `/api/me`) remain safe pre-`0021` via `42P01`/`42703` handling.

## Forward Apply
```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0020_go_fix_hardening.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0021_go_fix_deep_hardening.sql
```

## Safe Rollback (Only if Necessary)
- Take a logical backup / snapshot before running in Staging or Production.
- To revert **only** the new `0021` objects (avoid running after live data exists in retry/consent tables):
```sql
DROP TABLE IF EXISTS public.account_deletion_jobs;
DROP TABLE IF EXISTS public.workspace_upgrade_requests;
DROP TABLE IF EXISTS public.billing_membership_cancellations;
DROP INDEX IF EXISTS uq_billing_orders_idempotency_key;
DROP INDEX IF EXISTS uq_billing_orders_one_pending_ws;
ALTER TABLE public.billing_orders DROP COLUMN IF EXISTS idempotency_key, DROP COLUMN IF EXISTS fulfillment_status;
ALTER TABLE public.billing_webhook_events DROP COLUMN IF EXISTS last_error_code, DROP COLUMN IF EXISTS next_retry_at, DROP COLUMN IF EXISTS lease_expires_at, DROP COLUMN IF EXISTS lease_owner, DROP COLUMN IF EXISTS attempt_count;
ALTER TABLE public.dev_product_licenses DROP COLUMN IF EXISTS key_expires_at, DROP COLUMN IF EXISTS key_version, DROP COLUMN IF EXISTS key_delivered_at, DROP COLUMN IF EXISTS encrypted_key_once;
```
- To revert **only** the new `0020` tables:
```sql
DROP POLICY IF EXISTS policy_consents_self_read ON public.policy_consents;
DROP TABLE IF EXISTS public.policy_consents;
DROP TABLE IF EXISTS public.oauth_nonces;
-- Note: Do NOT revert community_events_read back to USING (true) in Production;
-- apply a forward policy fix instead if a legitimate query is blocked.
```
