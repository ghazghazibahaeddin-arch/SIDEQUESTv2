-- 0028_player_squad_pass.sql
-- Squad Ready Pass: ephemeral free group invite cards for public non-demo FiveM servers.
-- Uses SERIAL/INTEGER to match Drizzle schema parity 100%.

CREATE TABLE IF NOT EXISTS public.player_squad_invites (
  id SERIAL PRIMARY KEY,
  token_hash CHAR(64) NOT NULL UNIQUE,
  server_id INTEGER NOT NULL REFERENCES public.servers(id) ON DELETE CASCADE,
  host_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title VARCHAR(80) NOT NULL,
  max_members SMALLINT NOT NULL DEFAULT 4 CHECK (max_members BETWEEN 2 AND 8),
  expires_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at > created_at),
  CHECK (expires_at <= created_at + INTERVAL '24 hours')
);

CREATE INDEX IF NOT EXISTS idx_player_squad_invites_server_expiry
  ON public.player_squad_invites(server_id, expires_at)
  WHERE closed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.player_squad_members (
  id SERIAL PRIMARY KEY,
  squad_id INTEGER NOT NULL REFERENCES public.player_squad_invites(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (squad_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_player_squad_members_user
  ON public.player_squad_members(user_id, joined_at DESC);

ALTER TABLE public.player_squad_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_squad_members ENABLE ROW LEVEL SECURITY;

-- Deny direct anon access; public DTOs are returned by server-side API checking token_hash and expiry.
REVOKE ALL ON TABLE public.player_squad_invites FROM anon;
REVOKE ALL ON TABLE public.player_squad_members FROM anon;

DROP POLICY IF EXISTS player_squad_invites_host_all ON public.player_squad_invites;
CREATE POLICY player_squad_invites_host_all ON public.player_squad_invites
  FOR ALL TO authenticated
  USING (host_user_id = public.current_sq_user_id() OR public.is_sq_staff())
  WITH CHECK (host_user_id = public.current_sq_user_id() OR public.is_sq_staff());

DROP POLICY IF EXISTS player_squad_members_self_or_host_select ON public.player_squad_members;
CREATE POLICY player_squad_members_self_or_host_select ON public.player_squad_members
  FOR SELECT TO authenticated
  USING (
    user_id = public.current_sq_user_id()
    OR EXISTS (
      SELECT 1 FROM public.player_squad_invites i
      WHERE i.id = player_squad_members.squad_id
        AND i.host_user_id = public.current_sq_user_id()
    )
    OR public.is_sq_staff()
  );
