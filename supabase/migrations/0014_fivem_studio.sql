-- 0014_fivem_studio.sql
-- Additive, non-destructive schema for SIDEQUEST FiveM Developer Studio
-- Safe to run multiple times (idempotent IF NOT EXISTS).
-- RLS is enabled with NO unsafe public policies; access goes strictly through
-- authenticated server-side API routes checking owner/organization membership.

CREATE TABLE IF NOT EXISTS public.fivem_studio_projects (
  id SERIAL PRIMARY KEY,
  owner_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  organization_id INTEGER REFERENCES public.organizations(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  framework TEXT NOT NULL DEFAULT 'Standalone',
  version TEXT NOT NULL DEFAULT '0.1.0',
  github_repo TEXT,
  github_branch TEXT DEFAULT 'main',
  build_status TEXT NOT NULL DEFAULT 'NOT TESTED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_user_id, slug)
);

CREATE TABLE IF NOT EXISTS public.fivem_studio_files (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES public.fivem_studio_projects(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  file_kind TEXT NOT NULL DEFAULT 'other',
  content TEXT NOT NULL DEFAULT '',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  updated_by_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, file_path)
);

CREATE TABLE IF NOT EXISTS public.fivem_studio_scans (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES public.fivem_studio_projects(id) ON DELETE CASCADE,
  triggered_by_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  scan_type TEXT NOT NULL DEFAULT 'compatibility', -- 'compatibility' | 'security' | 'migration'
  overall_status TEXT NOT NULL DEFAULT 'NOT TESTED',
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  report JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.fivem_studio_findings (
  id SERIAL PRIMARY KEY,
  scan_id INTEGER NOT NULL REFERENCES public.fivem_studio_scans(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES public.fivem_studio_projects(id) ON DELETE CASCADE,
  rule_id TEXT NOT NULL,
  severity TEXT NOT NULL,
  confidence_class TEXT NOT NULL,
  file_path TEXT,
  line_number INTEGER,
  title TEXT NOT NULL,
  recommended_fix TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open', -- 'open' | 'acknowledged' | 'resolved' | 'false_positive'
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.fivem_studio_patches (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES public.fivem_studio_projects(id) ON DELETE CASCADE,
  author_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  patch_ref TEXT NOT NULL UNIQUE,
  mode TEXT NOT NULL DEFAULT 'repair',
  model TEXT NOT NULL,
  summary TEXT NOT NULL,
  explanation TEXT NOT NULL DEFAULT '',
  proposed_changes JSONB NOT NULL DEFAULT '[]'::jsonb,
  tests_required JSONB NOT NULL DEFAULT '[]'::jsonb,
  risks JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft', -- 'draft' | 'applied' | 'rejected'
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.fivem_studio_test_jobs (
  id SERIAL PRIMARY KEY,
  project_id INTEGER REFERENCES public.fivem_studio_projects(id) ON DELETE CASCADE,
  requested_by_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  job_type TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'QUEUED', -- 'QUEUED' | 'PREPARING' | 'RUNNING' | 'PASSED' | 'FAILED' | 'BLOCKED' | 'CANCELLED'
  detail TEXT NOT NULL DEFAULT '',
  logs JSONB NOT NULL DEFAULT '[]'::jsonb,
  resource_hash TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.fivem_studio_releases (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES public.fivem_studio_projects(id) ON DELETE CASCADE,
  published_by_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  version TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'draft', -- 'draft' | 'internal_test' | 'beta' | 'rc' | 'stable' | 'deprecated'
  release_notes TEXT NOT NULL DEFAULT '',
  escrow_status TEXT NOT NULL DEFAULT 'NOT TESTED',
  tebex_product_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, version)
);

CREATE TABLE IF NOT EXISTS public.fivem_studio_members (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES public.fivem_studio_projects(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'viewer', -- 'owner' | 'maintainer' | 'reviewer' | 'viewer'
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_fivem_studio_projects_owner ON public.fivem_studio_projects(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_fivem_studio_files_project ON public.fivem_studio_files(project_id);
CREATE INDEX IF NOT EXISTS idx_fivem_studio_scans_project ON public.fivem_studio_scans(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fivem_studio_findings_project ON public.fivem_studio_findings(project_id, status);
CREATE INDEX IF NOT EXISTS idx_fivem_studio_patches_project ON public.fivem_studio_patches(project_id, status);
CREATE INDEX IF NOT EXISTS idx_fivem_studio_test_jobs_project ON public.fivem_studio_test_jobs(project_id, created_at DESC);

-- Enable Row Level Security (default-deny for anon/authenticated PostgREST clients)
ALTER TABLE public.fivem_studio_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fivem_studio_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fivem_studio_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fivem_studio_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fivem_studio_patches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fivem_studio_test_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fivem_studio_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fivem_studio_members ENABLE ROW LEVEL SECURITY;
