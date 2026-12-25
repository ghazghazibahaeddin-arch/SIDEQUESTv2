-- SIDEQUEST NETWORK Audit Fixes & Performance Indexes Migration (Idempotent)
-- Adds resource-scoped tickets, private cluster isolation, and indexes on hot query paths.

ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS resource_id integer REFERENCES public.resources(id);

ALTER TABLE public.incident_clusters
  ADD COLUMN IF NOT EXISTS is_public boolean DEFAULT true NOT NULL;

ALTER TABLE public.incident_clusters
  ADD COLUMN IF NOT EXISTS server_id integer REFERENCES public.servers(id);

CREATE INDEX IF NOT EXISTS idx_issues_public_created ON public.issues (is_public, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_issues_server_id ON public.issues (server_id);
CREATE INDEX IF NOT EXISTS idx_issues_resource_id ON public.issues (resource_id);
CREATE INDEX IF NOT EXISTS idx_issues_cluster_id ON public.issues (cluster_id);
CREATE INDEX IF NOT EXISTS idx_incident_clusters_public_server ON public.incident_clusters (is_public, server_id);
CREATE INDEX IF NOT EXISTS idx_tickets_community_server_resource ON public.tickets (community_id, server_id, resource_id);
CREATE INDEX IF NOT EXISTS idx_server_resources_server_id ON public.server_resources (server_id);
CREATE INDEX IF NOT EXISTS idx_messages_conversation_created ON public.messages (conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read_created ON public.notifications (user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fivem_heartbeats_server_received ON public.fivem_heartbeats (server_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_integrations_user_provider_server ON public.integrations (user_id, provider, server_id);
CREATE INDEX IF NOT EXISTS idx_post_reactions_user_post ON public.post_reactions (user_id, post_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created ON public.audit_logs (actor_user_id, created_at DESC);
