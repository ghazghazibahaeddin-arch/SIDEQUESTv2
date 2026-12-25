-- SIDEQUEST NETWORK — OBS Streaming Ecosystem Migration (0007)
-- Adds multi-preset Overlay Studio layouts, strict permissioned OBS control commands,
-- real OBS session technical telemetry, and live SIDEQUEST Creator Alerts with full RLS.

ALTER TABLE public.obs_connections
  ADD COLUMN IF NOT EXISTS telemetry jsonb DEFAULT '{"fps":null,"cpuUsage":null,"memoryUsageMb":null,"renderSkippedFrames":null,"renderTotalFrames":null,"outputSkippedFrames":null,"outputTotalFrames":null,"streamDurationSec":null,"streamBitrateKbps":null,"recordDurationSec":null,"sceneItems":[],"reportedAt":null}'::jsonb NOT NULL,
  ADD COLUMN IF NOT EXISTS control_permissions jsonb DEFAULT '{"allowSceneSwitch":false,"allowSourceToggle":false,"allowBrowserRefresh":false,"allowedScenes":[],"allowedSources":[]}'::jsonb NOT NULL,
  ADD COLUMN IF NOT EXISTS token_revoked_at timestamp,
  ADD COLUMN IF NOT EXISTS active_preset_id integer;

CREATE TABLE IF NOT EXISTS public.obs_overlay_presets (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  connection_id integer REFERENCES public.obs_connections(id) ON DELETE SET NULL,
  name text NOT NULL,
  slug text NOT NULL,
  preset_token text NOT NULL UNIQUE,
  is_active boolean DEFAULT false NOT NULL,
  is_revoked boolean DEFAULT false NOT NULL,
  canvas_width integer DEFAULT 1920 NOT NULL,
  canvas_height integer DEFAULT 1080 NOT NULL,
  theme_mode text DEFAULT 'dark' NOT NULL,
  accent_color text DEFAULT '#3B82F6' NOT NULL,
  font_family text DEFAULT 'Plus Jakarta Sans' NOT NULL,
  elements jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamp DEFAULT now() NOT NULL,
  updated_at timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS obs_overlay_presets_user_idx
  ON public.obs_overlay_presets (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.obs_control_commands (
  id serial PRIMARY KEY,
  connection_id integer NOT NULL REFERENCES public.obs_connections(id) ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  command_type text NOT NULL,
  payload jsonb DEFAULT '{}'::jsonb NOT NULL,
  status text DEFAULT 'pending' NOT NULL,
  result_message text DEFAULT '' NOT NULL,
  created_at timestamp DEFAULT now() NOT NULL,
  executed_at timestamp
);

CREATE INDEX IF NOT EXISTS obs_control_commands_conn_status_idx
  ON public.obs_control_commands (connection_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.obs_stream_sessions (
  id serial PRIMARY KEY,
  connection_id integer NOT NULL REFERENCES public.obs_connections(id) ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  campaign_id integer REFERENCES public.campaigns(id) ON DELETE SET NULL,
  started_at timestamp DEFAULT now() NOT NULL,
  ended_at timestamp,
  duration_sec integer DEFAULT 0 NOT NULL,
  avg_fps text DEFAULT '0' NOT NULL,
  peak_dropped_frames integer DEFAULT 0 NOT NULL,
  avg_bitrate_kbps integer DEFAULT 0 NOT NULL,
  peak_cpu_usage text DEFAULT '0' NOT NULL,
  scenes_used jsonb DEFAULT '[]'::jsonb NOT NULL,
  overlay_views_count integer DEFAULT 0 NOT NULL,
  campaign_joins_during_stream integer DEFAULT 0 NOT NULL,
  submissions_during_stream integer DEFAULT 0 NOT NULL,
  status text DEFAULT 'live' NOT NULL,
  updated_at timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS obs_stream_sessions_user_idx
  ON public.obs_stream_sessions (user_id, started_at DESC);

CREATE TABLE IF NOT EXISTS public.obs_creator_alerts (
  id serial PRIMARY KEY,
  creator_user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  actor_name text DEFAULT '' NOT NULL,
  metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
  triggered_at timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS obs_creator_alerts_creator_idx
  ON public.obs_creator_alerts (creator_user_id, triggered_at DESC);

-- Enable Row Level Security on all new OBS tables
ALTER TABLE public.obs_overlay_presets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.obs_control_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.obs_stream_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.obs_creator_alerts ENABLE ROW LEVEL SECURITY;

-- Strict Owner-Scoped Policies (API routes enforce token & RBAC checks; commands remain server-only)
DROP POLICY IF EXISTS obs_overlay_presets_owner ON public.obs_overlay_presets;
CREATE POLICY obs_overlay_presets_owner ON public.obs_overlay_presets
  FOR ALL TO authenticated
  USING (user_id = public.current_sq_user_id() OR public.is_sq_staff())
  WITH CHECK (user_id = public.current_sq_user_id() OR public.is_sq_staff());

DROP POLICY IF EXISTS obs_stream_sessions_owner ON public.obs_stream_sessions;
CREATE POLICY obs_stream_sessions_owner ON public.obs_stream_sessions
  FOR SELECT TO authenticated
  USING (user_id = public.current_sq_user_id() OR public.is_sq_staff());

DROP POLICY IF EXISTS obs_creator_alerts_owner ON public.obs_creator_alerts;
CREATE POLICY obs_creator_alerts_owner ON public.obs_creator_alerts
  FOR SELECT TO authenticated
  USING (creator_user_id = public.current_sq_user_id() OR public.is_sq_staff());

-- Add obs_creator_alerts & obs_overlay_presets to Realtime publication when present
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'obs_creator_alerts'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.obs_creator_alerts;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'obs_overlay_presets'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.obs_overlay_presets;
    END IF;
  END IF;
END $$;
