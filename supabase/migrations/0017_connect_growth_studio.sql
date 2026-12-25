-- 0017_connect_growth_studio.sql
-- Additive, idempotent, RLS-protected tables for:
--   1. Smart Link Studio & Safe Redirects + privacy-aware event aggregates
--   2. Viral Growth Engine (Referrals / Invites / Link-in-Bio / Public FIXLOOP Resolutions)
--   3. Cross-Platform Distribution Center (independent per-target deliveries)
--   4. Discord Channel Mappings, Twitch EventSub deduplication, YouTube Quota logs
--   5. OBS Production Studio (profiles, automation rules, clip markers, tasks)
--   6. Blender 3D Asset Studio (server asset requests, team tasks)

CREATE TABLE IF NOT EXISTS public.smart_links (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  owner_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL DEFAULT 'creator_hub',
  link_type TEXT NOT NULL DEFAULT 'custom',
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  target_url TEXT NOT NULL,
  mobile_target_url TEXT,
  desktop_target_url TEXT,
  og_image_url TEXT,
  campaign_id INTEGER,
  entity_type TEXT,
  entity_slug TEXT,
  requires_password_hash TEXT,
  max_clicks INTEGER,
  expires_at TIMESTAMPTZ,
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  click_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.smart_link_events (
  id SERIAL PRIMARY KEY,
  smart_link_id INTEGER NOT NULL REFERENCES public.smart_links(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL DEFAULT 'click',
  device_class TEXT NOT NULL DEFAULT 'unknown',
  referrer_host TEXT,
  utm_source TEXT,
  utm_campaign TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.referral_invites (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  owner_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL DEFAULT 'player',
  invite_type TEXT NOT NULL DEFAULT 'platform_invite',
  target_entity_type TEXT,
  target_entity_slug TEXT,
  label TEXT NOT NULL,
  max_uses INTEGER,
  uses_count INTEGER NOT NULL DEFAULT 0,
  conversions_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.referral_conversions (
  id SERIAL PRIMARY KEY,
  invite_id INTEGER NOT NULL REFERENCES public.referral_invites(id) ON DELETE CASCADE,
  referred_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  action_type TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.creator_link_in_bio (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  display_title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  accent_color TEXT NOT NULL DEFAULT '#3B82F6',
  theme_mode TEXT NOT NULL DEFAULT 'dark',
  is_public BOOLEAN NOT NULL DEFAULT TRUE,
  links_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.fixloop_public_resolutions (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  issue_id INTEGER REFERENCES public.issues(id) ON DELETE SET NULL,
  published_by_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  root_cause TEXT NOT NULL DEFAULT '',
  resolution_steps TEXT NOT NULL DEFAULT '',
  framework TEXT NOT NULL DEFAULT 'Standalone',
  resource_name TEXT NOT NULL DEFAULT '',
  verification_status TEXT NOT NULL DEFAULT 'NOT TESTED',
  is_public BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.distribution_posts (
  id SERIAL PRIMARY KEY,
  author_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL DEFAULT 'creator_hub',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  share_url TEXT,
  media_url TEXT,
  hashtags JSONB NOT NULL DEFAULT '[]'::jsonb,
  target_platforms JSONB NOT NULL DEFAULT '[]'::jsonb,
  overall_status TEXT NOT NULL DEFAULT 'partial',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.distribution_deliveries (
  id SERIAL PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES public.distribution_posts(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  external_url TEXT,
  external_id TEXT,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.discord_channel_mappings (
  id SERIAL PRIMARY KEY,
  community_id INTEGER NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  guild_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  channel_name TEXT NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (community_id, purpose)
);

CREATE TABLE IF NOT EXISTS public.twitch_eventsub_events (
  id SERIAL PRIMARY KEY,
  message_id TEXT NOT NULL UNIQUE,
  subscription_type TEXT NOT NULL,
  broadcaster_user_id TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'processed',
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.youtube_quota_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  endpoint TEXT NOT NULL,
  units_used INTEGER NOT NULL DEFAULT 1,
  day_key TEXT NOT NULL,
  cached_hit BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.obs_production_profiles (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  connection_id INTEGER REFERENCES public.obs_connections(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  preset_type TEXT NOT NULL DEFAULT 'fivem_rp',
  target_platform TEXT NOT NULL DEFAULT 'twitch',
  resolution TEXT NOT NULL DEFAULT '1920x1080',
  fps INTEGER NOT NULL DEFAULT 60,
  bitrate_kbps INTEGER NOT NULL DEFAULT 6000,
  default_scene TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.obs_automation_rules (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  trigger_event TEXT NOT NULL,
  action_type TEXT NOT NULL,
  action_target TEXT NOT NULL DEFAULT '',
  cooldown_sec INTEGER NOT NULL DEFAULT 30,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_triggered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.obs_clip_markers (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  marker_kind TEXT NOT NULL DEFAULT 'recording_marker',
  title TEXT NOT NULL,
  timestamp_sec INTEGER NOT NULL DEFAULT 0,
  source_url TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.obs_production_tasks (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  assignee_label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo',
  priority TEXT NOT NULL DEFAULT 'normal',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.asset_requests (
  id SERIAL PRIMARY KEY,
  requester_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  server_id INTEGER REFERENCES public.servers(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  asset_type TEXT NOT NULL DEFAULT 'MLO',
  framework TEXT NOT NULL DEFAULT 'Qbox',
  budget_note TEXT NOT NULL DEFAULT '',
  brief TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.asset_tasks (
  id SERIAL PRIMARY KEY,
  asset_project_id INTEGER NOT NULL REFERENCES public.asset_projects(id) ON DELETE CASCADE,
  created_by_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  assignee_label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_smart_links_owner ON public.smart_links(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_smart_link_events_link ON public.smart_link_events(smart_link_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_referral_invites_owner ON public.referral_invites(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_distribution_posts_author ON public.distribution_posts(author_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_youtube_quota_day ON public.youtube_quota_logs(day_key, user_id);
CREATE INDEX IF NOT EXISTS idx_obs_markers_user ON public.obs_clip_markers(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_asset_requests_status ON public.asset_requests(status, created_at DESC);

ALTER TABLE public.smart_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.smart_link_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_conversions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creator_link_in_bio ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fixloop_public_resolutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.distribution_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.distribution_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discord_channel_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.twitch_eventsub_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.youtube_quota_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.obs_production_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.obs_automation_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.obs_clip_markers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.obs_production_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_tasks ENABLE ROW LEVEL SECURITY;
