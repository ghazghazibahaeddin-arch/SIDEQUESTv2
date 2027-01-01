-- ============================================================================
-- Migration 0030: Master Audit 100 Fixes (Forward-Only, Idempotent, RLS)
-- Never modifies migrations 0001..0029.
-- Covers:
--   - Item 3: Safe backfill of issue_watchers from issue_votes (watch_updates = true)
--   - Item 4: billing_orders change_kind, effective_timing, effective_at
--   - Item 11: fivem_ops_snapshots validity/truncation/expected/received/source_version
--   - Item 17: rally_reports table with dedup + RLS + REVOKE anon
--   - Item 20: rally_boards template_version
--   - Item 28: community_events is_published
--   - Item 30/31/32: creator_build_stories revoked_at, unpublished_at, license, framework
-- ============================================================================

-- 1. Item 3: Backfill issue_watchers from legacy issue_votes rows without deleting votes
INSERT INTO public.issue_watchers (issue_id, user_id, created_at)
SELECT iv.issue_id, iv.user_id, COALESCE(iv.created_at, NOW())
FROM public.issue_votes iv
WHERE iv.watch_updates = true
ON CONFLICT (issue_id, user_id) DO NOTHING;

-- 2. Item 4: Track true plan change kind & scheduled period-end downgrade fields
ALTER TABLE public.billing_orders
  ADD COLUMN IF NOT EXISTS change_kind text,
  ADD COLUMN IF NOT EXISTS effective_timing text,
  ADD COLUMN IF NOT EXISTS effective_at timestamptz;

-- 3. Item 11: Track FiveM Restart Readiness completeness & source version
ALTER TABLE public.fivem_ops_snapshots
  ADD COLUMN IF NOT EXISTS snapshot_valid boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS checks_expected integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS checks_received integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS truncated boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS source_version text;

-- 4. Item 20: Versioned template metadata on Rally boards
ALTER TABLE public.rally_boards
  ADD COLUMN IF NOT EXISTS template_version integer NOT NULL DEFAULT 1;

-- 5. Item 17: Persistent Rally moderation reports
CREATE TABLE IF NOT EXISTS public.rally_reports (
  id bigserial PRIMARY KEY,
  board_id bigint NOT NULL REFERENCES public.rally_boards(id) ON DELETE CASCADE,
  participant_id bigint REFERENCES public.rally_participants(id) ON DELETE SET NULL,
  reporter_user_id integer REFERENCES public.users(id) ON DELETE SET NULL,
  reporter_guest_hash text,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed', 'actioned')),
  created_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rally_reports_board_status
  ON public.rally_reports (board_id, status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS ux_rally_reports_board_user
  ON public.rally_reports (board_id, reporter_user_id)
  WHERE reporter_user_id IS NOT NULL AND status = 'open';

CREATE UNIQUE INDEX IF NOT EXISTS ux_rally_reports_board_guest
  ON public.rally_reports (board_id, reporter_guest_hash)
  WHERE reporter_guest_hash IS NOT NULL AND status = 'open';

ALTER TABLE public.rally_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.rally_reports FROM PUBLIC, anon;

-- 6. Item 28: Explicit publish flag on community_events
ALTER TABLE public.community_events
  ADD COLUMN IF NOT EXISTS is_published boolean NOT NULL DEFAULT true;

-- 7. Items 30/31/32: Build Story withdrawal/revocation timestamps and canonical license/framework
ALTER TABLE public.creator_build_stories
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS unpublished_at timestamptz,
  ADD COLUMN IF NOT EXISTS license text,
  ADD COLUMN IF NOT EXISTS framework text;

-- 8. Item 3/18: Ensure issue_watchers never leaks to anon
REVOKE ALL ON TABLE public.issue_watchers FROM PUBLIC, anon;

-- 9. Item 18: Unique partial index to protect against duplicate active participants per user on a Rally board
CREATE UNIQUE INDEX IF NOT EXISTS ux_rally_participants_board_user_active
  ON public.rally_participants (board_id, user_id)
  WHERE user_id IS NOT NULL AND status IN ('joined', 'waitlist');

CREATE UNIQUE INDEX IF NOT EXISTS ux_rally_participants_board_guest_active
  ON public.rally_participants (board_id, guest_token_hash)
  WHERE guest_token_hash IS NOT NULL AND status IN ('joined', 'waitlist');
