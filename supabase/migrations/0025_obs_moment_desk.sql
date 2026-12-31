-- 0025_obs_moment_desk.sql
-- OBS Moment Desk: server-timestamped stream markers and revocable read-only editor handoff shares.
-- Note: obs_stream_sessions.id, obs_connections.id, and users.id are SERIAL/INTEGER in this schema.

CREATE TABLE IF NOT EXISTS public.obs_session_markers (
  id BIGSERIAL PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES public.obs_stream_sessions(id) ON DELETE CASCADE,
  connection_id INTEGER NOT NULL REFERENCES public.obs_connections(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(80) NOT NULL,
  offset_seconds INTEGER NOT NULL CHECK (offset_seconds >= 0),
  category TEXT NOT NULL CHECK (category IN (
    'highlight', 'funny', 'bug', 'question', 'sponsor', 'editor_note'
  )),
  note VARCHAR(240) NOT NULL DEFAULT '',
  scene_name VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (connection_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_obs_markers_session_offset
  ON public.obs_session_markers(session_id, offset_seconds ASC);

CREATE INDEX IF NOT EXISTS idx_obs_markers_user_created
  ON public.obs_session_markers(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.obs_session_shares (
  id BIGSERIAL PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES public.obs_stream_sessions(id) ON DELETE CASCADE,
  owner_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  include_scene_names BOOLEAN NOT NULL DEFAULT FALSE,
  vod_url TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_obs_session_shares_session
  ON public.obs_session_shares(session_id);

ALTER TABLE public.obs_session_markers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.obs_session_shares ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS obs_markers_owner_select ON public.obs_session_markers;
CREATE POLICY obs_markers_owner_select ON public.obs_session_markers
  FOR SELECT TO authenticated
  USING (user_id = public.current_sq_user_id() OR public.is_sq_staff());

DROP POLICY IF EXISTS obs_shares_owner_all ON public.obs_session_shares;
CREATE POLICY obs_shares_owner_all ON public.obs_session_shares
  FOR ALL TO authenticated
  USING (owner_user_id = public.current_sq_user_id() OR public.is_sq_staff())
  WITH CHECK (owner_user_id = public.current_sq_user_id() OR public.is_sq_staff());

-- Do not grant anon direct read access to either table.
-- Public read-only handoff is served solely via server-side API / page checking token_hash, expires_at, revoked_at, and returning allowlisted columns.
REVOKE ALL ON TABLE public.obs_session_markers FROM anon;
REVOKE ALL ON TABLE public.obs_session_shares FROM anon;
