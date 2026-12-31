-- 0029_build_story_kit.sql
-- Build Story Kit: links published, approved Blender asset versions to creator-supplied YouTube video IDs.

CREATE TABLE IF NOT EXISTS public.creator_build_stories (
  id BIGSERIAL PRIMARY KEY,
  slug VARCHAR(80) NOT NULL UNIQUE,
  owner_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  asset_project_id INTEGER NOT NULL REFERENCES public.asset_projects(id) ON DELETE CASCADE,
  asset_version_id INTEGER NOT NULL REFERENCES public.blender_asset_versions(id) ON DELETE CASCADE,
  youtube_video_id VARCHAR(20),
  youtube_video_verified BOOLEAN NOT NULL DEFAULT FALSE,
  title VARCHAR(140) NOT NULL,
  summary VARCHAR(1200) NOT NULL DEFAULT '',
  chapters JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(16) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'unpublished')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  UNIQUE (asset_project_id, asset_version_id)
);

CREATE INDEX IF NOT EXISTS idx_creator_build_stories_owner_updated
  ON public.creator_build_stories(owner_user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_creator_build_stories_public
  ON public.creator_build_stories(slug) WHERE status = 'published';

ALTER TABLE public.creator_build_stories ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.creator_build_stories FROM anon;

DROP POLICY IF EXISTS creator_build_stories_owner_all ON public.creator_build_stories;
CREATE POLICY creator_build_stories_owner_all ON public.creator_build_stories
  FOR ALL TO authenticated
  USING (owner_user_id = public.current_sq_user_id() OR public.is_sq_staff())
  WITH CHECK (owner_user_id = public.current_sq_user_id() OR public.is_sq_staff());
