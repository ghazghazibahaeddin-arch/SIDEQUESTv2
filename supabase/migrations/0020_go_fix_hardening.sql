-- =============================================================================
-- Migration 0020: GO FIX Production Hardening (Additive & Idempotent)
-- Covers:
--   E1: Distributed single-use OAuth nonce replay store (public.oauth_nonces)
--   E3: Durable user policy consent records (public.policy_consents)
--   C4: Tighten public.community_events RLS to hide private/invite-only events
-- =============================================================================

-- 1. Distributed single-use OAuth nonce table (server-only access via service role / DATABASE_URL)
CREATE TABLE IF NOT EXISTS public.oauth_nonces (
  nonce_hash TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_oauth_nonces_expires_at
  ON public.oauth_nonces (expires_at);

ALTER TABLE public.oauth_nonces ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.oauth_nonces FROM anon, authenticated;

-- 2. Durable policy consents table (supports non-swallowed legal acceptance history)
CREATE TABLE IF NOT EXISTS public.policy_consents (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  policy_version TEXT NOT NULL,
  privacy_accepted BOOLEAN NOT NULL DEFAULT TRUE,
  terms_accepted BOOLEAN NOT NULL DEFAULT TRUE,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_policy_consents_user_accepted
  ON public.policy_consents (user_id, accepted_at DESC);

ALTER TABLE public.policy_consents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS policy_consents_self_read ON public.policy_consents;
CREATE POLICY policy_consents_self_read ON public.policy_consents
  FOR SELECT TO authenticated
  USING (user_id = public.current_sq_user_id() OR public.is_sq_staff());

-- 3. Tighten community_events SELECT policy so private/invite-only community events
--    cannot be queried directly via PostgREST by non-members (C4).
DROP POLICY IF EXISTS community_events_read ON public.community_events;
CREATE POLICY community_events_read ON public.community_events
  FOR SELECT TO anon, authenticated
  USING (
    community_id IS NULL
    OR creator_id = public.current_sq_user_id()
    OR public.is_sq_staff()
    OR EXISTS (
      SELECT 1
      FROM public.communities c
      WHERE c.id = community_events.community_id
        AND (
          LOWER(COALESCE(c.visibility, 'public')) = 'public'
          OR c.owner_id = public.current_sq_user_id()
          OR EXISTS (
            SELECT 1
            FROM public.community_members cm
            WHERE cm.community_id = c.id
              AND cm.user_id = public.current_sq_user_id()
          )
        )
    )
  );
