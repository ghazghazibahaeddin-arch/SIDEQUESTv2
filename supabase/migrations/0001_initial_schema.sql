-- SIDEQUEST NETWORK — Initial PostgreSQL Schema for Supabase
-- Matches all 51 tables in src/db/schema.ts with PKs, FKs, UNIQUE constraints, and indexes.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Identity & Organizations
CREATE TABLE IF NOT EXISTS public.users (
  id serial PRIMARY KEY,
  uid text NOT NULL UNIQUE,
  supabase_user_id uuid UNIQUE,
  email text NOT NULL,
  email_verified boolean NOT NULL DEFAULT false,
  display_name text NOT NULL,
  handle text NOT NULL UNIQUE,
  bio text DEFAULT '',
  avatar_color text DEFAULT '#3B82F6',
  locale text NOT NULL DEFAULT 'en',
  theme text NOT NULL DEFAULT 'dark',
  roles jsonb NOT NULL DEFAULT '["Player"]'::jsonb,
  active_workspace text NOT NULL DEFAULT 'player',
  interests jsonb NOT NULL DEFAULT '[]'::jsonb,
  skills jsonb NOT NULL DEFAULT '[]'::jsonb,
  frameworks jsonb NOT NULL DEFAULT '[]'::jsonb,
  languages jsonb NOT NULL DEFAULT '["English"]'::jsonb,
  portfolio_links jsonb NOT NULL DEFAULT '[]'::jsonb,
  message_privacy text NOT NULL DEFAULT 'everyone',
  player_pass_public boolean NOT NULL DEFAULT true,
  player_pass_slug text NOT NULL UNIQUE,
  two_factor_enabled boolean NOT NULL DEFAULT false,
  notification_prefs jsonb NOT NULL DEFAULT '{"followers":true,"friends":true,"messages":true,"mentions":true,"issues":true,"releases":true,"events":true}'::jsonb,
  safety_prefs jsonb NOT NULL DEFAULT '{"blockedUserIds":[],"mutedUserIds":[],"hiddenPostIds":[]}'::jsonb,
  onboarding_state jsonb NOT NULL DEFAULT '{"completedSteps":[],"skipped":false}'::jsonb,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_users_email_lower ON public.users (lower(email));

CREATE TABLE IF NOT EXISTS public.auth_credentials (
  id serial PRIMARY KEY,
  user_id integer NOT NULL UNIQUE REFERENCES public.users(id),
  email_lower text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.organizations (
  id serial PRIMARY KEY,
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  type text NOT NULL,
  owner_id integer NOT NULL REFERENCES public.users(id),
  description text DEFAULT '',
  brand_color text DEFAULT '#0EA5E9',
  custom_domain text,
  white_label_enabled boolean NOT NULL DEFAULT false,
  plan text NOT NULL DEFAULT 'free',
  support_url text,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.organization_members (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES public.organizations(id),
  user_id integer NOT NULL REFERENCES public.users(id),
  role text NOT NULL,
  permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  joined_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_org_members_org_user ON public.organization_members (organization_id, user_id);

CREATE TABLE IF NOT EXISTS public.credentials (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id),
  issued_by_org_id integer REFERENCES public.organizations(id),
  issued_by_name text NOT NULL,
  title text NOT NULL,
  credential_type text NOT NULL,
  scope jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'active',
  consent_visible boolean NOT NULL DEFAULT true,
  expires_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id serial PRIMARY KEY,
  actor_user_id integer REFERENCES public.users(id),
  organization_id integer REFERENCES public.organizations(id),
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_action_target ON public.audit_logs (action, target_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created ON public.audit_logs (actor_user_id, created_at DESC);

-- 2. Servers, Resources, Compatibility & Diagnostics
CREATE TABLE IF NOT EXISTS public.servers (
  id serial PRIMARY KEY,
  organization_id integer REFERENCES public.organizations(id),
  owner_id integer NOT NULL REFERENCES public.users(id),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text DEFAULT '',
  region text NOT NULL DEFAULT 'EU',
  language text NOT NULL DEFAULT 'English',
  framework text NOT NULL DEFAULT 'QBCore',
  artifact_version text NOT NULL DEFAULT '10214',
  availability text NOT NULL DEFAULT 'operational',
  public_status_enabled boolean NOT NULL DEFAULT true,
  public_diagnostics_opt_in boolean NOT NULL DEFAULT false,
  discord_url text,
  website_url text,
  cfx_code text,
  report_command text NOT NULL DEFAULT '/sqreport',
  anonymous_reporting_enabled boolean NOT NULL DEFAULT true,
  public_issues_enabled boolean NOT NULL DEFAULT true,
  cpu_usage integer NOT NULL DEFAULT 0,
  memory_usage integer NOT NULL DEFAULT 0,
  disk_usage integer NOT NULL DEFAULT 0,
  network_latency_ms integer NOT NULL DEFAULT 0,
  uptime_percent text NOT NULL DEFAULT '99.9',
  backup_status text NOT NULL DEFAULT 'not_configured',
  monitoring_connected boolean NOT NULL DEFAULT false,
  maintenance_note text,
  ingest_key text,
  is_demo_data boolean NOT NULL DEFAULT false,
  last_diagnostic_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_servers_owner ON public.servers (owner_id);

CREATE TABLE IF NOT EXISTS public.resources (
  id serial PRIMARY KEY,
  developer_id integer NOT NULL REFERENCES public.users(id),
  organization_id integer REFERENCES public.organizations(id),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text DEFAULT '',
  current_version text NOT NULL DEFAULT '1.0.0',
  release_channel text NOT NULL DEFAULT 'stable',
  framework_compatibility jsonb NOT NULL DEFAULT '[]'::jsonb,
  artifact_compatibility text DEFAULT '>= 7290',
  dependencies jsonb NOT NULL DEFAULT '[]'::jsonb,
  requirements text DEFAULT '',
  install_guide text DEFAULT '',
  config_guide text DEFAULT '',
  official_acquisition_url text,
  documentation_url text,
  support_url text,
  github_repo text,
  github_linked boolean NOT NULL DEFAULT false,
  is_demo_data boolean NOT NULL DEFAULT false,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_resources_developer ON public.resources (developer_id);

CREATE TABLE IF NOT EXISTS public.resource_releases (
  id serial PRIMARY KEY,
  resource_id integer NOT NULL REFERENCES public.resources(id),
  version text NOT NULL,
  channel text NOT NULL DEFAULT 'stable',
  release_notes text NOT NULL,
  linked_issue_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  github_tag text,
  published_by_user_id integer NOT NULL REFERENCES public.users(id),
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.compatibility_tests (
  id serial PRIMARY KEY,
  resource_id integer NOT NULL REFERENCES public.resources(id),
  tested_by_user_id integer NOT NULL REFERENCES public.users(id),
  server_id integer REFERENCES public.servers(id),
  framework text NOT NULL,
  framework_version text NOT NULL,
  fivem_artifact text NOT NULL,
  database_engine text NOT NULL DEFAULT 'oxmysql / MariaDB 10.11',
  dependencies jsonb NOT NULL DEFAULT '[]'::jsonb,
  test_scenario text NOT NULL,
  checks jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL,
  notes text DEFAULT '',
  tested_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.server_resources (
  id serial PRIMARY KEY,
  server_id integer NOT NULL REFERENCES public.servers(id),
  resource_id integer REFERENCES public.resources(id),
  resource_name text NOT NULL,
  declared_version text NOT NULL,
  framework text NOT NULL DEFAULT 'QBCore',
  install_source text DEFAULT 'official_cfx',
  status text NOT NULL DEFAULT 'active',
  last_updated_at timestamp NOT NULL DEFAULT now()
);

-- 3. FIXLOOP — Issues, Correlation & Fix Verification
CREATE TABLE IF NOT EXISTS public.incident_clusters (
  id serial PRIMARY KEY,
  title text NOT NULL,
  resource_name text NOT NULL,
  affected_versions jsonb NOT NULL DEFAULT '[]'::jsonb,
  framework text NOT NULL DEFAULT 'QBCore',
  error_signature text DEFAULT '',
  signals_used jsonb NOT NULL DEFAULT '[]'::jsonb,
  confidence_score integer NOT NULL DEFAULT 0,
  report_count integer NOT NULL DEFAULT 1,
  fix_status text NOT NULL DEFAULT 'investigating',
  known_workaround text DEFAULT '',
  fix_release_ref text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.issues (
  id serial PRIMARY KEY,
  reference_code text NOT NULL UNIQUE,
  tracking_token text NOT NULL UNIQUE,
  server_id integer REFERENCES public.servers(id),
  resource_id integer REFERENCES public.resources(id),
  resource_name text DEFAULT '',
  resource_version text DEFAULT '',
  framework text DEFAULT 'QBCore',
  fivem_artifact text DEFAULT '',
  cluster_id integer REFERENCES public.incident_clusters(id),
  reporter_user_id integer REFERENCES public.users(id),
  reporter_label text NOT NULL DEFAULT 'Anonymous Player',
  is_anonymous boolean NOT NULL DEFAULT false,
  is_public boolean NOT NULL DEFAULT false,
  public_publish_consent_at timestamp,
  category text NOT NULL,
  title text NOT NULL,
  description text NOT NULL,
  reproduction_steps text DEFAULT '',
  map_location text DEFAULT '',
  error_signature text DEFAULT '',
  evidence_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  priority text NOT NULL DEFAULT 'medium',
  status text NOT NULL DEFAULT 'New',
  assigned_staff_id integer REFERENCES public.users(id),
  assigned_developer_id integer REFERENCES public.users(id),
  duplicate_of_issue_id integer,
  resolution_deadline timestamp,
  github_issue_url text,
  fix_verification_state text NOT NULL DEFAULT 'none',
  source_channel text NOT NULL DEFAULT 'web',
  is_demo_data boolean NOT NULL DEFAULT false,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_issues_server_public ON public.issues (server_id, is_public, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_issues_reporter ON public.issues (reporter_user_id);

CREATE TABLE IF NOT EXISTS public.issue_comments (
  id serial PRIMARY KEY,
  issue_id integer NOT NULL REFERENCES public.issues(id),
  author_user_id integer REFERENCES public.users(id),
  author_label text NOT NULL,
  visibility text NOT NULL DEFAULT 'public',
  body text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.issue_history (
  id serial PRIMARY KEY,
  issue_id integer NOT NULL REFERENCES public.issues(id),
  actor_user_id integer REFERENCES public.users(id),
  actor_label text NOT NULL,
  from_status text NOT NULL,
  to_status text NOT NULL,
  note text DEFAULT '',
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fix_verifications (
  id serial PRIMARY KEY,
  issue_id integer NOT NULL REFERENCES public.issues(id),
  cluster_id integer REFERENCES public.incident_clusters(id),
  verifier_user_id integer REFERENCES public.users(id),
  verifier_role text NOT NULL,
  server_id integer REFERENCES public.servers(id),
  verification_type text NOT NULL,
  environment text DEFAULT '',
  notes text DEFAULT '',
  created_at timestamp NOT NULL DEFAULT now()
);

-- 4. Social Hub, Friends, Messages & Communities
CREATE TABLE IF NOT EXISTS public.communities (
  id serial PRIMARY KEY,
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text DEFAULT '',
  category text NOT NULL DEFAULT 'FiveM',
  language text NOT NULL DEFAULT 'English',
  visibility text NOT NULL DEFAULT 'public',
  owner_id integer NOT NULL REFERENCES public.users(id),
  rules jsonb NOT NULL DEFAULT '[]'::jsonb,
  channels jsonb NOT NULL DEFAULT '["General","Help","Questions","Resources","Showcase","Announcements","Events"]'::jsonb,
  onboarding_config jsonb NOT NULL DEFAULT '{"welcomeMessage":"Welcome to our community! Review the rules and connect your Player Pass.","requireRules":true,"collectLanguages":true,"applicationUrl":""}'::jsonb,
  member_count integer NOT NULL DEFAULT 1,
  is_demo_data boolean NOT NULL DEFAULT false,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.community_members (
  id serial PRIMARY KEY,
  community_id integer NOT NULL REFERENCES public.communities(id),
  user_id integer NOT NULL REFERENCES public.users(id),
  role text NOT NULL DEFAULT 'member',
  status text NOT NULL DEFAULT 'active',
  joined_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_community_members_comm_user ON public.community_members (community_id, user_id);

CREATE TABLE IF NOT EXISTS public.posts (
  id serial PRIMARY KEY,
  author_id integer NOT NULL REFERENCES public.users(id),
  community_id integer REFERENCES public.communities(id),
  channel text DEFAULT 'General',
  post_type text NOT NULL DEFAULT 'discussion',
  title text DEFAULT '',
  content text NOT NULL,
  media_url text,
  hashtags jsonb NOT NULL DEFAULT '[]'::jsonb,
  poll_options jsonb NOT NULL DEFAULT '[]'::jsonb,
  linked_entity_type text,
  linked_entity_id text,
  linked_entity_label text,
  visibility text NOT NULL DEFAULT 'public',
  reaction_count integer NOT NULL DEFAULT 0,
  comment_count integer NOT NULL DEFAULT 0,
  repost_count integer NOT NULL DEFAULT 0,
  is_demo_data boolean NOT NULL DEFAULT false,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_posts_created ON public.posts (created_at DESC);

CREATE TABLE IF NOT EXISTS public.post_comments (
  id serial PRIMARY KEY,
  post_id integer NOT NULL REFERENCES public.posts(id),
  parent_comment_id integer,
  author_id integer NOT NULL REFERENCES public.users(id),
  content text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.post_reactions (
  id serial PRIMARY KEY,
  post_id integer NOT NULL REFERENCES public.posts(id),
  user_id integer NOT NULL REFERENCES public.users(id),
  type text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.follows (
  id serial PRIMARY KEY,
  follower_id integer NOT NULL REFERENCES public.users(id),
  target_type text NOT NULL,
  target_id integer NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.friendships (
  id serial PRIMARY KEY,
  requester_id integer NOT NULL REFERENCES public.users(id),
  addressee_id integer NOT NULL REFERENCES public.users(id),
  status text NOT NULL DEFAULT 'pending',
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.conversations (
  id serial PRIMARY KEY,
  is_group boolean NOT NULL DEFAULT false,
  title text,
  creator_id integer NOT NULL REFERENCES public.users(id),
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.conversation_members (
  id serial PRIMARY KEY,
  conversation_id integer NOT NULL REFERENCES public.conversations(id),
  user_id integer NOT NULL REFERENCES public.users(id),
  muted boolean NOT NULL DEFAULT false,
  archived boolean NOT NULL DEFAULT false,
  last_read_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_conv_members_user ON public.conversation_members (user_id, conversation_id);

CREATE TABLE IF NOT EXISTS public.messages (
  id serial PRIMARY KEY,
  conversation_id integer NOT NULL REFERENCES public.conversations(id),
  sender_id integer NOT NULL REFERENCES public.users(id),
  reply_to_id integer,
  body text NOT NULL,
  attachment_type text,
  attachment_url text,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON public.messages (conversation_id, created_at);

CREATE TABLE IF NOT EXISTS public.notifications (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id),
  type text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  link_path text DEFAULT '/',
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON public.notifications (user_id, is_read, created_at DESC);

CREATE TABLE IF NOT EXISTS public.moderation_reports (
  id serial PRIMARY KEY,
  reporter_id integer NOT NULL REFERENCES public.users(id),
  community_id integer REFERENCES public.communities(id),
  target_type text NOT NULL,
  target_id text NOT NULL,
  reason text NOT NULL,
  details text DEFAULT '',
  status text NOT NULL DEFAULT 'open',
  reviewer_id integer REFERENCES public.users(id),
  resolution_note text,
  created_at timestamp NOT NULL DEFAULT now()
);

-- 5. Creator Hub, 3D Studio, Community OS, Managed Ops & Integrations
CREATE TABLE IF NOT EXISTS public.campaigns (
  id serial PRIMARY KEY,
  creator_id integer NOT NULL REFERENCES public.users(id),
  title text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text NOT NULL,
  rules text DEFAULT '',
  start_date timestamp NOT NULL DEFAULT now(),
  end_date timestamp NOT NULL,
  participation_requirements text DEFAULT '',
  submission_requirements text DEFAULT '',
  status text NOT NULL DEFAULT 'active',
  visit_count integer NOT NULL DEFAULT 0,
  share_count integer NOT NULL DEFAULT 0,
  is_demo_data boolean NOT NULL DEFAULT false,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.campaign_submissions (
  id serial PRIMARY KEY,
  campaign_id integer NOT NULL REFERENCES public.campaigns(id),
  participant_user_id integer REFERENCES public.users(id),
  participant_name text NOT NULL,
  evidence_url text NOT NULL,
  notes text DEFAULT '',
  score integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending',
  reviewed_by integer REFERENCES public.users(id),
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.asset_projects (
  id serial PRIMARY KEY,
  owner_id integer NOT NULL REFERENCES public.users(id),
  organization_id integer REFERENCES public.organizations(id),
  name text NOT NULL,
  asset_type text NOT NULL,
  software_used text DEFAULT 'Blender 4.2 + CodeWalker',
  current_version text NOT NULL DEFAULT '1.0.0',
  file_size_mb integer NOT NULL DEFAULT 0,
  poly_count integer NOT NULL DEFAULT 0,
  texture_info text DEFAULT '',
  lod_info text DEFAULT '',
  collision_info text DEFAULT '',
  official_link text,
  qa_checklist jsonb NOT NULL DEFAULT '{"fileIntegrity":"not_checked","missingFiles":"not_checked","textureSizes":"not_checked","polygonCount":"not_checked","lodValidation":"not_checked","collisionValidation":"not_checked","materialValidation":"not_checked","interiorPortals":"not_checked"}'::jsonb,
  tasks jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'wip',
  is_demo_data boolean NOT NULL DEFAULT false,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.community_events (
  id serial PRIMARY KEY,
  community_id integer REFERENCES public.communities(id),
  creator_id integer NOT NULL REFERENCES public.users(id),
  title text NOT NULL,
  description text DEFAULT '',
  event_type text NOT NULL DEFAULT 'Community Event',
  starts_at timestamp NOT NULL,
  location_or_link text DEFAULT '',
  attendee_count integer NOT NULL DEFAULT 0,
  is_demo_data boolean NOT NULL DEFAULT false,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tickets (
  id serial PRIMARY KEY,
  community_id integer REFERENCES public.communities(id),
  server_id integer REFERENCES public.servers(id),
  requester_id integer NOT NULL REFERENCES public.users(id),
  category text NOT NULL,
  priority text NOT NULL DEFAULT 'normal',
  subject text NOT NULL,
  description text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  assigned_to_id integer REFERENCES public.users(id),
  staff_notes text DEFAULT '',
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ticket_replies (
  id serial PRIMARY KEY,
  ticket_id integer NOT NULL REFERENCES public.tickets(id),
  author_id integer NOT NULL REFERENCES public.users(id),
  author_label text NOT NULL,
  body text NOT NULL,
  is_staff_note boolean NOT NULL DEFAULT false,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.clip_projects (
  id serial PRIMARY KEY,
  owner_id integer NOT NULL REFERENCES public.users(id),
  title text NOT NULL,
  source_filename text NOT NULL DEFAULT '',
  aspect_ratio text NOT NULL DEFAULT '9:16 Vertical Short',
  start_time text NOT NULL DEFAULT '00:00:05',
  end_time text NOT NULL DEFAULT '00:00:45',
  subtitle_lang text NOT NULL DEFAULT 'Arabic & English Subtitles',
  captions jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'ready',
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.integrations (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id),
  organization_id integer REFERENCES public.organizations(id),
  server_id integer REFERENCES public.servers(id),
  provider text NOT NULL,
  status text NOT NULL DEFAULT 'disconnected',
  provider_account_id text,
  provider_username text,
  access_token text,
  refresh_token text,
  token_expires_at timestamp,
  scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_sync_at timestamp,
  last_error text,
  data_disclosure text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_integrations_user_provider ON public.integrations (user_id, provider);

CREATE TABLE IF NOT EXISTS public.managed_clients (
  id serial PRIMARY KEY,
  provider_org_id integer REFERENCES public.organizations(id),
  owner_id integer NOT NULL REFERENCES public.users(id),
  client_name text NOT NULL,
  server_id integer REFERENCES public.servers(id),
  plan_name text NOT NULL DEFAULT 'Managed FiveM Pro',
  cpu_alloc text NOT NULL DEFAULT '4 vCPU',
  ram_gb_alloc integer NOT NULL DEFAULT 16,
  storage_gb_alloc integer NOT NULL DEFAULT 120,
  backup_schedule text NOT NULL DEFAULT 'Daily 04:00 UTC',
  agent_webhook_url text,
  last_operation text,
  status text NOT NULL DEFAULT 'active',
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.events_log (
  id serial PRIMARY KEY,
  event_type text NOT NULL,
  actor_id integer REFERENCES public.users(id),
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp NOT NULL DEFAULT now()
);

-- 6. Developer Resmon Profiling & Player Issue Impact Voting
CREATE TABLE IF NOT EXISTS public.resource_benchmarks (
  id serial PRIMARY KEY,
  resource_id integer NOT NULL REFERENCES public.resources(id),
  release_version text NOT NULL,
  tested_by_user_id integer NOT NULL REFERENCES public.users(id),
  framework text NOT NULL DEFAULT 'Qbox',
  player_count integer NOT NULL DEFAULT 0,
  client_idle_ms text NOT NULL DEFAULT '0.01',
  client_active_ms text NOT NULL DEFAULT '0.03',
  server_tick_ms text NOT NULL DEFAULT '0.02',
  sql_queries_per_min integer NOT NULL DEFAULT 0,
  memory_kb integer NOT NULL DEFAULT 0,
  notes text DEFAULT '',
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.issue_votes (
  id serial PRIMARY KEY,
  issue_id integer NOT NULL REFERENCES public.issues(id),
  user_id integer NOT NULL REFERENCES public.users(id),
  watch_updates boolean NOT NULL DEFAULT true,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_issue_votes_issue_user ON public.issue_votes (issue_id, user_id);

-- 7. FiveM Hashed Server API Keys & Persistent Heartbeat Telemetry
CREATE TABLE IF NOT EXISTS public.fivem_server_keys (
  id serial PRIMARY KEY,
  server_id integer NOT NULL REFERENCES public.servers(id),
  key_prefix text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  label text NOT NULL DEFAULT 'Primary Server Key',
  status text NOT NULL DEFAULT 'active',
  created_by_user_id integer NOT NULL REFERENCES public.users(id),
  last_used_at timestamp,
  revoked_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fivem_heartbeats (
  id serial PRIMARY KEY,
  server_id integer NOT NULL REFERENCES public.servers(id),
  resource_version text NOT NULL DEFAULT '1.2.0',
  fx_server_version text NOT NULL DEFAULT '',
  framework text NOT NULL DEFAULT '',
  player_count integer NOT NULL DEFAULT 0,
  max_players integer NOT NULL DEFAULT 64,
  uptime_seconds integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'operational',
  error_message text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  received_at timestamp NOT NULL DEFAULT now()
);

-- 8. OBS Studio Desktop Bridge & Revocable Browser Source Overlays
CREATE TABLE IF NOT EXISTS public.obs_pairing_sessions (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id),
  pairing_code text NOT NULL UNIQUE,
  device_name text NOT NULL DEFAULT 'SIDEQUEST OBS Bridge',
  status text NOT NULL DEFAULT 'pending',
  expires_at timestamp NOT NULL,
  claimed_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.obs_connections (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id),
  device_id text NOT NULL UNIQUE,
  device_name text NOT NULL,
  platform text NOT NULL DEFAULT 'win32',
  bridge_version text NOT NULL DEFAULT '1.0.0',
  bridge_token_hash text NOT NULL UNIQUE,
  overlay_token text NOT NULL UNIQUE,
  obs_connected boolean NOT NULL DEFAULT false,
  obs_websocket_version text NOT NULL DEFAULT '5.x',
  current_scene text NOT NULL DEFAULT '',
  scenes jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_streaming boolean NOT NULL DEFAULT false,
  is_recording boolean NOT NULL DEFAULT false,
  overlay_settings jsonb NOT NULL DEFAULT '{"showChallengeAlerts":true,"showLeaderboard":true,"showSubmissionFeed":true,"campaignSlug":null,"accentColor":"#3B82F6"}'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  last_heartbeat_at timestamp,
  last_error text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

-- 9. Blender Extension PKCE OAuth & Signed Asset Version Pipeline
CREATE TABLE IF NOT EXISTS public.blender_oauth_codes (
  id serial PRIMARY KEY,
  code_hash text NOT NULL UNIQUE,
  user_id integer NOT NULL REFERENCES public.users(id),
  code_challenge text NOT NULL,
  code_challenge_method text NOT NULL DEFAULT 'S256',
  redirect_uri text NOT NULL,
  scope text NOT NULL DEFAULT 'projects:read assets:write qa:write',
  expires_at timestamp NOT NULL,
  used_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.blender_sessions (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id),
  access_token_hash text NOT NULL UNIQUE,
  blender_version text NOT NULL DEFAULT '4.2',
  machine_label text NOT NULL DEFAULT 'Blender Workstation',
  scopes jsonb NOT NULL DEFAULT '["projects:read","assets:write","qa:write"]'::jsonb,
  status text NOT NULL DEFAULT 'active',
  expires_at timestamp NOT NULL,
  last_seen_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.blender_asset_versions (
  id serial PRIMARY KEY,
  asset_project_id integer NOT NULL REFERENCES public.asset_projects(id),
  uploaded_by_user_id integer NOT NULL REFERENCES public.users(id),
  version text NOT NULL,
  release_notes text NOT NULL DEFAULT '',
  file_name text NOT NULL,
  file_size_bytes integer NOT NULL DEFAULT 0,
  sha256 text NOT NULL,
  storage_path text NOT NULL,
  mime_type text NOT NULL DEFAULT 'application/octet-stream',
  qa_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  visibility text NOT NULL DEFAULT 'private',
  publish_approved boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'blender_extension',
  download_count integer NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now()
);

-- 10. YouTube Official Google OAuth2 & Creator-Supplied Captions Index
CREATE TABLE IF NOT EXISTS public.youtube_connections (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id),
  channel_id text NOT NULL,
  channel_title text NOT NULL,
  channel_custom_url text,
  thumbnail_url text,
  subscriber_count integer NOT NULL DEFAULT 0,
  video_count integer NOT NULL DEFAULT 0,
  uploads_playlist_id text,
  encrypted_access_token text NOT NULL,
  encrypted_refresh_token text,
  token_expires_at timestamp,
  granted_scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'connected',
  last_sync_at timestamp,
  last_error text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.youtube_transcripts (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id),
  video_id text NOT NULL,
  video_title text NOT NULL,
  channel_title text NOT NULL DEFAULT '',
  source_format text NOT NULL DEFAULT 'srt',
  language text NOT NULL DEFAULT 'en',
  cues jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamp NOT NULL DEFAULT now()
);

-- 11. Founding Members Program & Idempotent Event RSVPs
CREATE TABLE IF NOT EXISTS public.founding_members (
  id serial PRIMARY KEY,
  user_id integer REFERENCES public.users(id),
  program_tier text NOT NULL,
  entity_name text NOT NULL,
  slug text NOT NULL UNIQUE,
  summary text NOT NULL DEFAULT '',
  website_or_link text NOT NULL DEFAULT '',
  contact_handle text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active',
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.event_rsvps (
  id serial PRIMARY KEY,
  event_id integer NOT NULL REFERENCES public.community_events(id),
  user_id integer NOT NULL REFERENCES public.users(id),
  status text NOT NULL DEFAULT 'attending',
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS event_rsvps_event_user_idx ON public.event_rsvps (event_id, user_id);
