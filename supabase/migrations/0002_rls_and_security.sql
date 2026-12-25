-- SIDEQUEST NETWORK — Row Level Security (RLS), Helper Functions, & Realtime Publication
-- Server routes connect with DATABASE_URL (privileged postgres/service role) AND enforce backend RBAC.
-- RLS provides defense-in-depth for PostgREST (anon/authenticated JWTs) and Supabase Realtime.

-- 1. Security Helper Functions
CREATE OR REPLACE FUNCTION public.current_sq_user_id()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id
  FROM public.users u
  WHERE u.supabase_user_id = auth.uid()
     OR u.uid = auth.uid()::text
  ORDER BY (u.supabase_user_id = auth.uid()) DESC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_sq_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE (u.supabase_user_id = auth.uid() OR u.uid = auth.uid()::text)
      AND (
        u.roles ? 'SIDEQUEST Administrator'
        OR u.roles ? 'SIDEQUEST Moderator'
      )
  );
$$;

REVOKE ALL ON FUNCTION public.current_sq_user_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_sq_user_id() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_sq_staff() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_sq_staff() TO authenticated, service_role;

-- 2. Enable RLS on ALL 51 tables in public schema
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.servers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resource_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compatibility_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.server_resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incident_clusters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issue_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issue_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fix_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.communities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friendships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.moderation_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ticket_replies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clip_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.managed_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resource_benchmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issue_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fivem_server_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fivem_heartbeats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.obs_pairing_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.obs_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blender_oauth_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blender_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blender_asset_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.youtube_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.youtube_transcripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.founding_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_rsvps ENABLE ROW LEVEL SECURITY;

-- 3. Strict Isolation Policies

-- users: only self or platform staff may select/update directly via PostgREST (prevents email/safetyPrefs scraping).
-- NOTE: Non-staff updates may not escalate roles directly via PostgREST; API handles safe updates.
DROP POLICY IF EXISTS users_select_self_or_staff ON public.users;
CREATE POLICY users_select_self_or_staff ON public.users
  FOR SELECT TO authenticated
  USING (id = public.current_sq_user_id() OR public.is_sq_staff());

DROP POLICY IF EXISTS users_update_self ON public.users;
CREATE POLICY users_update_self ON public.users
  FOR UPDATE TO authenticated
  USING (id = public.current_sq_user_id())
  WITH CHECK (id = public.current_sq_user_id());

-- auth_credentials, integrations, fivem_server_keys, obs_*, blender_oauth_codes, blender_sessions, youtube_connections:
-- Server-only secrets & token vaults (NO direct anon/authenticated PostgREST policies -> deny all client PostgREST access).

-- organizations & organization_members
DROP POLICY IF EXISTS organizations_public_read ON public.organizations;
CREATE POLICY organizations_public_read ON public.organizations
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS organizations_owner_write ON public.organizations;
CREATE POLICY organizations_owner_write ON public.organizations
  FOR ALL TO authenticated
  USING (owner_id = public.current_sq_user_id() OR public.is_sq_staff())
  WITH CHECK (owner_id = public.current_sq_user_id() OR public.is_sq_staff());

DROP POLICY IF EXISTS org_members_scoped_read ON public.organization_members;
CREATE POLICY org_members_scoped_read ON public.organization_members
  FOR SELECT TO authenticated
  USING (
    user_id = public.current_sq_user_id()
    OR EXISTS (
      SELECT 1 FROM public.organizations o
      WHERE o.id = organization_id AND o.owner_id = public.current_sq_user_id()
    )
    OR public.is_sq_staff()
  );

-- credentials
DROP POLICY IF EXISTS credentials_read ON public.credentials;
CREATE POLICY credentials_read ON public.credentials
  FOR SELECT TO anon, authenticated
  USING (
    (consent_visible = true AND status = 'active')
    OR user_id = public.current_sq_user_id()
    OR public.is_sq_staff()
  );

-- audit_logs & events_log (staff/owner read only)
DROP POLICY IF EXISTS audit_logs_read ON public.audit_logs;
CREATE POLICY audit_logs_read ON public.audit_logs
  FOR SELECT TO authenticated
  USING (actor_user_id = public.current_sq_user_id() OR public.is_sq_staff());

DROP POLICY IF EXISTS events_log_read ON public.events_log;
CREATE POLICY events_log_read ON public.events_log
  FOR SELECT TO authenticated
  USING (actor_id = public.current_sq_user_id() OR public.is_sq_staff());

-- servers, resources, releases, compatibility, server_resources, benchmarks, fivem_heartbeats
DROP POLICY IF EXISTS servers_read ON public.servers;
CREATE POLICY servers_read ON public.servers
  FOR SELECT TO anon, authenticated
  USING (
    public_status_enabled = true
    OR owner_id = public.current_sq_user_id()
    OR (organization_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = servers.organization_id AND om.user_id = public.current_sq_user_id()
    ))
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS servers_owner_manage ON public.servers;
CREATE POLICY servers_owner_manage ON public.servers
  FOR ALL TO authenticated
  USING (owner_id = public.current_sq_user_id() OR public.is_sq_staff())
  WITH CHECK (owner_id = public.current_sq_user_id() OR public.is_sq_staff());

DROP POLICY IF EXISTS resources_public_read ON public.resources;
CREATE POLICY resources_public_read ON public.resources
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS resource_releases_public_read ON public.resource_releases;
CREATE POLICY resource_releases_public_read ON public.resource_releases
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS compatibility_tests_public_read ON public.compatibility_tests;
CREATE POLICY compatibility_tests_public_read ON public.compatibility_tests
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS server_resources_public_read ON public.server_resources;
CREATE POLICY server_resources_public_read ON public.server_resources
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS resource_benchmarks_public_read ON public.resource_benchmarks;
CREATE POLICY resource_benchmarks_public_read ON public.resource_benchmarks
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS fivem_heartbeats_scoped_read ON public.fivem_heartbeats;
CREATE POLICY fivem_heartbeats_scoped_read ON public.fivem_heartbeats
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = fivem_heartbeats.server_id
        AND (
          s.public_diagnostics_opt_in = true
          OR s.owner_id = public.current_sq_user_id()
          OR (s.organization_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.organization_members om
            WHERE om.organization_id = s.organization_id AND om.user_id = public.current_sq_user_id()
          ))
        )
    )
    OR public.is_sq_staff()
  );

-- FIXLOOP: incident_clusters, issues, issue_comments, issue_history, fix_verifications, issue_votes
DROP POLICY IF EXISTS incident_clusters_read ON public.incident_clusters;
CREATE POLICY incident_clusters_read ON public.incident_clusters
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS issues_scoped_read ON public.issues;
CREATE POLICY issues_scoped_read ON public.issues
  FOR SELECT TO anon, authenticated
  USING (
    is_public = true
    OR reporter_user_id = public.current_sq_user_id()
    OR assigned_staff_id = public.current_sq_user_id()
    OR assigned_developer_id = public.current_sq_user_id()
    OR EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = issues.server_id
        AND (
          s.owner_id = public.current_sq_user_id()
          OR (s.organization_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.organization_members om
            WHERE om.organization_id = s.organization_id AND om.user_id = public.current_sq_user_id()
          ))
        )
    )
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS issue_comments_scoped_read ON public.issue_comments;
CREATE POLICY issue_comments_scoped_read ON public.issue_comments
  FOR SELECT TO anon, authenticated
  USING (
    (
      visibility = 'public'
      AND EXISTS (
        SELECT 1 FROM public.issues i
        WHERE i.id = issue_comments.issue_id AND i.is_public = true
      )
    )
    OR author_user_id = public.current_sq_user_id()
    OR EXISTS (
      SELECT 1 FROM public.issues i
      JOIN public.servers s ON s.id = i.server_id
      WHERE i.id = issue_comments.issue_id
        AND (s.owner_id = public.current_sq_user_id()
          OR (s.organization_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.organization_members om
            WHERE om.organization_id = s.organization_id AND om.user_id = public.current_sq_user_id()
          )))
    )
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS issue_history_scoped_read ON public.issue_history;
CREATE POLICY issue_history_scoped_read ON public.issue_history
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.issues i
      WHERE i.id = issue_history.issue_id
        AND (i.is_public = true OR i.reporter_user_id = public.current_sq_user_id() OR public.is_sq_staff())
    )
  );

DROP POLICY IF EXISTS fix_verifications_read ON public.fix_verifications;
CREATE POLICY fix_verifications_read ON public.fix_verifications
  FOR SELECT TO anon, authenticated
  USING (
    verifier_user_id = public.current_sq_user_id()
    OR EXISTS (
      SELECT 1 FROM public.issues i
      WHERE i.id = fix_verifications.issue_id AND i.is_public = true
    )
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS issue_votes_self ON public.issue_votes;
CREATE POLICY issue_votes_self ON public.issue_votes
  FOR ALL TO authenticated
  USING (user_id = public.current_sq_user_id())
  WITH CHECK (user_id = public.current_sq_user_id());

-- Social Hub, Communities & Events
DROP POLICY IF EXISTS communities_read ON public.communities;
CREATE POLICY communities_read ON public.communities
  FOR SELECT TO anon, authenticated
  USING (
    visibility = 'public'
    OR owner_id = public.current_sq_user_id()
    OR EXISTS (
      SELECT 1 FROM public.community_members cm
      WHERE cm.community_id = communities.id AND cm.user_id = public.current_sq_user_id()
    )
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS community_members_read ON public.community_members;
CREATE POLICY community_members_read ON public.community_members
  FOR SELECT TO authenticated
  USING (
    user_id = public.current_sq_user_id()
    OR EXISTS (
      SELECT 1 FROM public.communities c
      WHERE c.id = community_members.community_id AND (c.visibility = 'public' OR c.owner_id = public.current_sq_user_id())
    )
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS posts_read ON public.posts;
CREATE POLICY posts_read ON public.posts
  FOR SELECT TO anon, authenticated
  USING (
    visibility = 'public'
    OR author_id = public.current_sq_user_id()
    OR (
      visibility = 'community' AND community_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.community_members cm
        WHERE cm.community_id = posts.community_id AND cm.user_id = public.current_sq_user_id() AND cm.status = 'active'
      )
    )
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS post_comments_read ON public.post_comments;
CREATE POLICY post_comments_read ON public.post_comments
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.posts p
      WHERE p.id = post_comments.post_id AND (p.visibility = 'public' OR p.author_id = public.current_sq_user_id())
    )
  );

DROP POLICY IF EXISTS post_reactions_self ON public.post_reactions;
CREATE POLICY post_reactions_self ON public.post_reactions
  FOR ALL TO authenticated
  USING (user_id = public.current_sq_user_id())
  WITH CHECK (user_id = public.current_sq_user_id());

DROP POLICY IF EXISTS follows_self ON public.follows;
CREATE POLICY follows_self ON public.follows
  FOR ALL TO authenticated
  USING (follower_id = public.current_sq_user_id())
  WITH CHECK (follower_id = public.current_sq_user_id());

DROP POLICY IF EXISTS friendships_self ON public.friendships;
CREATE POLICY friendships_self ON public.friendships
  FOR ALL TO authenticated
  USING (requester_id = public.current_sq_user_id() OR addressee_id = public.current_sq_user_id())
  WITH CHECK (requester_id = public.current_sq_user_id());

-- Messaging & Notifications (strictly private, used by Realtime)
DROP POLICY IF EXISTS conversations_member_read ON public.conversations;
CREATE POLICY conversations_member_read ON public.conversations
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.conversation_members cm
      WHERE cm.conversation_id = conversations.id AND cm.user_id = public.current_sq_user_id()
    )
  );

DROP POLICY IF EXISTS conv_members_scoped_read ON public.conversation_members;
CREATE POLICY conv_members_scoped_read ON public.conversation_members
  FOR SELECT TO authenticated
  USING (
    user_id = public.current_sq_user_id()
    OR EXISTS (
      SELECT 1 FROM public.conversation_members cm
      WHERE cm.conversation_id = conversation_members.conversation_id AND cm.user_id = public.current_sq_user_id()
    )
  );

DROP POLICY IF EXISTS messages_member_read ON public.messages;
CREATE POLICY messages_member_read ON public.messages
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.conversation_members cm
      WHERE cm.conversation_id = messages.conversation_id AND cm.user_id = public.current_sq_user_id()
    )
  );

DROP POLICY IF EXISTS notifications_owner_all ON public.notifications;
CREATE POLICY notifications_owner_all ON public.notifications
  FOR ALL TO authenticated
  USING (user_id = public.current_sq_user_id())
  WITH CHECK (user_id = public.current_sq_user_id());

-- Moderation, Tickets, Managed Clients, Clips, Transcripts
DROP POLICY IF EXISTS moderation_reports_scoped ON public.moderation_reports;
CREATE POLICY moderation_reports_scoped ON public.moderation_reports
  FOR SELECT TO authenticated
  USING (reporter_id = public.current_sq_user_id() OR public.is_sq_staff());

DROP POLICY IF EXISTS tickets_scoped_read ON public.tickets;
CREATE POLICY tickets_scoped_read ON public.tickets
  FOR SELECT TO authenticated
  USING (
    requester_id = public.current_sq_user_id()
    OR assigned_to_id = public.current_sq_user_id()
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS ticket_replies_scoped_read ON public.ticket_replies;
CREATE POLICY ticket_replies_scoped_read ON public.ticket_replies
  FOR SELECT TO authenticated
  USING (
    author_id = public.current_sq_user_id()
    OR (
      is_staff_note = false AND EXISTS (
        SELECT 1 FROM public.tickets t WHERE t.id = ticket_replies.ticket_id AND t.requester_id = public.current_sq_user_id()
      )
    )
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS clip_projects_owner ON public.clip_projects;
CREATE POLICY clip_projects_owner ON public.clip_projects
  FOR ALL TO authenticated
  USING (owner_id = public.current_sq_user_id())
  WITH CHECK (owner_id = public.current_sq_user_id());

DROP POLICY IF EXISTS managed_clients_owner ON public.managed_clients;
CREATE POLICY managed_clients_owner ON public.managed_clients
  FOR ALL TO authenticated
  USING (owner_id = public.current_sq_user_id() OR public.is_sq_staff())
  WITH CHECK (owner_id = public.current_sq_user_id() OR public.is_sq_staff());

DROP POLICY IF EXISTS youtube_transcripts_owner ON public.youtube_transcripts;
CREATE POLICY youtube_transcripts_owner ON public.youtube_transcripts
  FOR ALL TO authenticated
  USING (user_id = public.current_sq_user_id())
  WITH CHECK (user_id = public.current_sq_user_id());

-- Campaigns, Events, Asset Projects & Blender Versions, Founding Members
DROP POLICY IF EXISTS campaigns_read ON public.campaigns;
CREATE POLICY campaigns_read ON public.campaigns
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS campaign_submissions_read ON public.campaign_submissions;
CREATE POLICY campaign_submissions_read ON public.campaign_submissions
  FOR SELECT TO anon, authenticated
  USING (status = 'verified' OR participant_user_id = public.current_sq_user_id() OR public.is_sq_staff());

DROP POLICY IF EXISTS asset_projects_read ON public.asset_projects;
CREATE POLICY asset_projects_read ON public.asset_projects
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS blender_asset_versions_read ON public.blender_asset_versions;
CREATE POLICY blender_asset_versions_read ON public.blender_asset_versions
  FOR SELECT TO authenticated, anon
  USING (
    (visibility = 'public' AND publish_approved = true)
    OR uploaded_by_user_id = public.current_sq_user_id()
    OR EXISTS (
      SELECT 1 FROM public.asset_projects ap
      WHERE ap.id = blender_asset_versions.asset_project_id AND ap.owner_id = public.current_sq_user_id()
    )
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS community_events_read ON public.community_events;
CREATE POLICY community_events_read ON public.community_events
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS event_rsvps_self ON public.event_rsvps;
CREATE POLICY event_rsvps_self ON public.event_rsvps
  FOR ALL TO authenticated
  USING (user_id = public.current_sq_user_id())
  WITH CHECK (user_id = public.current_sq_user_id());

DROP POLICY IF EXISTS founding_members_read ON public.founding_members;
CREATE POLICY founding_members_read ON public.founding_members
  FOR SELECT TO anon, authenticated
  USING (status = 'active' OR user_id = public.current_sq_user_id() OR public.is_sq_staff());

-- 4. Enable Supabase Realtime ONLY for messages and notifications
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'messages'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
    END IF;
  END IF;
END $$;
