-- SIDEQUEST NETWORK — FiveM Developer Ecosystem Resource Metadata & Archive Storage Migration
-- Adds resource catalog metadata (category, license, preview images, versioned dependency specs, download counts)
-- and immutable SemVer release package metadata for private Supabase Storage distribution.

ALTER TABLE public.resources
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'Scripts',
  ADD COLUMN IF NOT EXISTS license text NOT NULL DEFAULT 'MIT',
  ADD COLUMN IF NOT EXISTS image_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS dependency_specs jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS download_count integer NOT NULL DEFAULT 0;

ALTER TABLE public.resource_releases
  ADD COLUMN IF NOT EXISTS package_file_name text,
  ADD COLUMN IF NOT EXISTS package_size_bytes integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS package_sha256 text,
  ADD COLUMN IF NOT EXISTS package_storage_path text,
  ADD COLUMN IF NOT EXISTS package_mime_type text,
  ADD COLUMN IF NOT EXISTS download_count integer NOT NULL DEFAULT 0;

-- Enforce SemVer release immutability per resource (cannot overwrite an existing release version).
-- Note: runs safely if existing data has unique (resource_id, version) pairs.
CREATE UNIQUE INDEX IF NOT EXISTS resource_releases_resource_id_version_uidx
  ON public.resource_releases (resource_id, version);
