-- SIDEQUEST NETWORK External Integrations Enhancement Migration (Idempotent)
-- Adds Discord Community OS / Bot config and Campaign featured YouTube/Twitch media columns.

ALTER TABLE public.communities
  ADD COLUMN IF NOT EXISTS discord_config jsonb DEFAULT '{}'::jsonb NOT NULL;

ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS featured_media jsonb DEFAULT NULL;
