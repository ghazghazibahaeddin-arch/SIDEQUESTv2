-- SIDEQUEST NETWORK — Blender & 3D Asset Ecosystem Migration (0006)
-- Adds 3D asset lifecycle metadata, collaborators, review audit trail, FiveM resource-asset links,
-- FIXLOOP asset issue references, and strict RLS policies for private/draft isolation.

ALTER TABLE public.asset_projects
  ADD COLUMN IF NOT EXISTS slug text DEFAULT '' NOT NULL,
  ADD COLUMN IF NOT EXISTS description text DEFAULT '' NOT NULL,
  ADD COLUMN IF NOT EXISTS license text DEFAULT 'Custom / Source-Available' NOT NULL,
  ADD COLUMN IF NOT EXISTS compatibility jsonb DEFAULT '{"fivemFrameworks":["Standalone"],"blenderMinVersion":"4.2","fivemArtifact":"Latest Recommended","engines":["FiveM","Blender"]}'::jsonb NOT NULL,
  ADD COLUMN IF NOT EXISTS preview_images jsonb DEFAULT '[]'::jsonb NOT NULL,
  ADD COLUMN IF NOT EXISTS visibility text DEFAULT 'private' NOT NULL,
  ADD COLUMN IF NOT EXISTS review_status text DEFAULT 'draft' NOT NULL,
  ADD COLUMN IF NOT EXISTS published_version_id integer,
  ADD COLUMN IF NOT EXISTS pricing_model text DEFAULT 'free' NOT NULL,
  ADD COLUMN IF NOT EXISTS qa_source text DEFAULT 'none' NOT NULL,
  ADD COLUMN IF NOT EXISTS last_qa_report jsonb DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS download_count integer DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS updated_at timestamp DEFAULT now() NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS asset_projects_slug_uidx
  ON public.asset_projects (slug)
  WHERE slug <> '';

ALTER TABLE public.blender_asset_versions
  ADD COLUMN IF NOT EXISTS is_current boolean DEFAULT true NOT NULL,
  ADD COLUMN IF NOT EXISTS restored_from_version_id integer,
  ADD COLUMN IF NOT EXISTS review_status text DEFAULT 'draft' NOT NULL,
  ADD COLUMN IF NOT EXISTS reviewed_by_user_id integer REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS reviewed_at timestamp,
  ADD COLUMN IF NOT EXISTS review_note text DEFAULT '' NOT NULL;

ALTER TABLE public.issues
  ADD COLUMN IF NOT EXISTS asset_project_id integer REFERENCES public.asset_projects(id),
  ADD COLUMN IF NOT EXISTS asset_version_id integer REFERENCES public.blender_asset_versions(id);

CREATE INDEX IF NOT EXISTS issues_asset_project_idx
  ON public.issues (asset_project_id)
  WHERE asset_project_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.asset_collaborators (
  id serial PRIMARY KEY,
  asset_project_id integer NOT NULL REFERENCES public.asset_projects(id) ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role text DEFAULT 'contributor' NOT NULL,
  invited_by_user_id integer REFERENCES public.users(id),
  created_at timestamp DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS asset_collaborators_project_user_uidx
  ON public.asset_collaborators (asset_project_id, user_id);

CREATE TABLE IF NOT EXISTS public.asset_reviews (
  id serial PRIMARY KEY,
  asset_project_id integer NOT NULL REFERENCES public.asset_projects(id) ON DELETE CASCADE,
  version_id integer REFERENCES public.blender_asset_versions(id) ON DELETE SET NULL,
  author_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  decision text DEFAULT 'comment' NOT NULL,
  comment text DEFAULT '' NOT NULL,
  qa_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS asset_reviews_project_idx
  ON public.asset_reviews (asset_project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.resource_asset_links (
  id serial PRIMARY KEY,
  resource_id integer NOT NULL REFERENCES public.resources(id) ON DELETE CASCADE,
  asset_project_id integer NOT NULL REFERENCES public.asset_projects(id) ON DELETE CASCADE,
  asset_version_id integer REFERENCES public.blender_asset_versions(id) ON DELETE SET NULL,
  linked_by_user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  relationship text DEFAULT 'required_mlo' NOT NULL,
  notes text DEFAULT '' NOT NULL,
  created_at timestamp DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS resource_asset_links_res_asset_uidx
  ON public.resource_asset_links (resource_id, asset_project_id);

-- Backfill existing published projects safely while keeping WIP/unapproved projects private
UPDATE public.asset_projects
SET
  visibility = CASE WHEN status = 'published' THEN 'public' ELSE 'private' END,
  review_status = CASE
    WHEN status = 'published' THEN 'published'
    WHEN status = 'approved' THEN 'approved'
    WHEN status = 'qa_review' THEN 'in_review'
    ELSE 'draft'
  END
WHERE slug = '' AND visibility = 'private';

-- Enable RLS on all new tables
ALTER TABLE public.asset_collaborators ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resource_asset_links ENABLE ROW LEVEL SECURITY;

-- Strict RLS: private/draft 3D assets are ONLY visible to owner, org members, collaborators, or SIDEQUEST staff
DROP POLICY IF EXISTS asset_projects_read ON public.asset_projects;
CREATE POLICY asset_projects_read ON public.asset_projects
  FOR SELECT TO anon, authenticated
  USING (
    (visibility = 'public' AND review_status = 'published')
    OR owner_id = public.current_sq_user_id()
    OR EXISTS (
      SELECT 1 FROM public.asset_collaborators ac
      WHERE ac.asset_project_id = asset_projects.id AND ac.user_id = public.current_sq_user_id()
    )
    OR (
      organization_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.organization_members om
        WHERE om.organization_id = asset_projects.organization_id AND om.user_id = public.current_sq_user_id()
      )
    )
    OR public.is_sq_staff()
  );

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
    OR EXISTS (
      SELECT 1 FROM public.asset_collaborators ac
      WHERE ac.asset_project_id = blender_asset_versions.asset_project_id AND ac.user_id = public.current_sq_user_id()
    )
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS asset_collaborators_read ON public.asset_collaborators;
CREATE POLICY asset_collaborators_read ON public.asset_collaborators
  FOR SELECT TO authenticated
  USING (
    user_id = public.current_sq_user_id()
    OR EXISTS (
      SELECT 1 FROM public.asset_projects ap
      WHERE ap.id = asset_collaborators.asset_project_id
        AND (
          ap.owner_id = public.current_sq_user_id()
          OR EXISTS (
            SELECT 1 FROM public.asset_collaborators ac2
            WHERE ac2.asset_project_id = ap.id AND ac2.user_id = public.current_sq_user_id()
          )
        )
    )
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS asset_reviews_read ON public.asset_reviews;
CREATE POLICY asset_reviews_read ON public.asset_reviews
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.asset_projects ap
      WHERE ap.id = asset_reviews.asset_project_id
        AND (
          (ap.visibility = 'public' AND ap.review_status = 'published')
          OR ap.owner_id = public.current_sq_user_id()
          OR EXISTS (
            SELECT 1 FROM public.asset_collaborators ac
            WHERE ac.asset_project_id = ap.id AND ac.user_id = public.current_sq_user_id()
          )
        )
    )
    OR public.is_sq_staff()
  );

DROP POLICY IF EXISTS resource_asset_links_read ON public.resource_asset_links;
CREATE POLICY resource_asset_links_read ON public.resource_asset_links
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.asset_projects ap
      WHERE ap.id = resource_asset_links.asset_project_id
        AND (
          (ap.visibility = 'public' AND ap.review_status = 'published')
          OR ap.owner_id = public.current_sq_user_id()
          OR EXISTS (
            SELECT 1 FROM public.asset_collaborators ac
            WHERE ac.asset_project_id = ap.id AND ac.user_id = public.current_sq_user_id()
          )
        )
    )
    OR public.is_sq_staff()
  );

-- Update storage.objects policy so asset collaborators & org members also have scoped read access if queried directly
DROP POLICY IF EXISTS sq_assets_owner_select ON storage.objects;
CREATE POLICY sq_assets_owner_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'sidequest-assets'
    AND (
      public.is_sq_staff()
      OR EXISTS (
        SELECT 1
        FROM public.blender_asset_versions v
        JOIN public.asset_projects p ON p.id = v.asset_project_id
        WHERE v.storage_path = ('sb://sidequest-assets/' || storage.objects.name)
          AND (
            (v.visibility = 'public' AND v.publish_approved = true)
            OR v.uploaded_by_user_id = public.current_sq_user_id()
            OR p.owner_id = public.current_sq_user_id()
            OR EXISTS (
              SELECT 1 FROM public.asset_collaborators ac
              WHERE ac.asset_project_id = p.id AND ac.user_id = public.current_sq_user_id()
            )
          )
      )
    )
  );
