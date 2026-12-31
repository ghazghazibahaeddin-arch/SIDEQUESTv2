-- 0027_rally_boards.sql
-- SIDEQUEST Rally: free, short-lived universal coordination boards for Play, Test, Build, Watch, and Help.

CREATE TABLE IF NOT EXISTS public.rally_boards (
  id BIGSERIAL PRIMARY KEY,
  owner_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  public_token_hash TEXT NOT NULL UNIQUE,
  template TEXT NOT NULL CHECK (template IN ('play', 'test', 'build', 'watch', 'help')),
  title VARCHAR(90) NOT NULL,
  description VARCHAR(800) NOT NULL DEFAULT '',
  action_label VARCHAR(40) NOT NULL DEFAULT 'Join',
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  max_participants INTEGER NOT NULL DEFAULT 12 CHECK (max_participants BETWEEN 2 AND 50),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'expired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rally_boards_owner_status
  ON public.rally_boards(owner_user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_rally_boards_expiry
  ON public.rally_boards(expires_at) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS public.rally_participants (
  id BIGSERIAL PRIMARY KEY,
  board_id BIGINT NOT NULL REFERENCES public.rally_boards(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  guest_token_hash TEXT,
  display_name VARCHAR(40) NOT NULL,
  role_key VARCHAR(32) NOT NULL,
  status TEXT NOT NULL DEFAULT 'joined' CHECK (status IN ('joined', 'waitlist', 'left')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (user_id IS NOT NULL OR guest_token_hash IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_rally_participants_board
  ON public.rally_participants(board_id, status, created_at ASC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_rally_participants_user_active
  ON public.rally_participants(board_id, user_id)
  WHERE user_id IS NOT NULL AND status <> 'left';

CREATE UNIQUE INDEX IF NOT EXISTS idx_rally_participants_guest_active
  ON public.rally_participants(board_id, guest_token_hash)
  WHERE guest_token_hash IS NOT NULL AND status <> 'left';

ALTER TABLE public.rally_boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rally_participants ENABLE ROW LEVEL SECURITY;

-- Deny direct anon access. Guest pages and mutations use scoped server API routes.
REVOKE ALL ON TABLE public.rally_boards FROM anon;
REVOKE ALL ON TABLE public.rally_participants FROM anon;

DROP POLICY IF EXISTS rally_boards_owner_all ON public.rally_boards;
CREATE POLICY rally_boards_owner_all ON public.rally_boards
  FOR ALL TO authenticated
  USING (owner_user_id = public.current_sq_user_id() OR public.is_sq_staff())
  WITH CHECK (owner_user_id = public.current_sq_user_id() OR public.is_sq_staff());

DROP POLICY IF EXISTS rally_participants_owner_or_self_select ON public.rally_participants;
CREATE POLICY rally_participants_owner_or_self_select ON public.rally_participants
  FOR SELECT TO authenticated
  USING (
    user_id = public.current_sq_user_id()
    OR EXISTS (
      SELECT 1 FROM public.rally_boards b
      WHERE b.id = rally_participants.board_id
        AND b.owner_user_id = public.current_sq_user_id()
    )
    OR public.is_sq_staff()
  );
