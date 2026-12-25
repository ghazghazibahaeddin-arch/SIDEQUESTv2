-- SIDEQUEST NETWORK — Private Supabase Storage Bucket & Policies
-- Bucket `sidequest-assets` is private by default; downloads go through backend RBAC + Signed URLs.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'sidequest-assets',
  'sidequest-assets',
  false,
  104857600,
  ARRAY[
    'application/octet-stream',
    'application/zip',
    'application/x-zip-compressed',
    'model/gltf-binary',
    'model/gltf+json',
    'application/json',
    'text/plain'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Restrict direct storage.objects access to service_role and authorized asset uploaders/owners.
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
          )
      )
    )
  );
