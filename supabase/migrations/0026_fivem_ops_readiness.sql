-- 0026_fivem_ops_readiness.sql
-- FiveM Restart Readiness: preflight snapshots reported by FXServer resource (/sqready), kept separate from fivem_heartbeats.

CREATE TABLE IF NOT EXISTS public.fivem_ops_snapshots (
  id BIGSERIAL PRIMARY KEY,
  server_id INTEGER NOT NULL REFERENCES public.servers(id) ON DELETE CASCADE,
  request_id VARCHAR(100) NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ready', 'warning', 'blocked')),
  blocker_count INTEGER NOT NULL DEFAULT 0 CHECK (blocker_count >= 0),
  warning_count INTEGER NOT NULL DEFAULT 0 CHECK (warning_count >= 0),
  checks JSONB NOT NULL DEFAULT '[]'::jsonb,
  resource_version VARCHAR(32) NOT NULL DEFAULT 'unknown',
  fx_server_version VARCHAR(80) NOT NULL DEFAULT '',
  framework VARCHAR(40) NOT NULL DEFAULT '',
  player_count INTEGER NOT NULL DEFAULT 0 CHECK (player_count >= 0),
  max_players INTEGER NOT NULL DEFAULT 64 CHECK (max_players > 0),
  reported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (server_id, request_id)
);

CREATE INDEX IF NOT EXISTS idx_fivem_ops_snapshots_server_time
  ON public.fivem_ops_snapshots(server_id, reported_at DESC);

ALTER TABLE public.fivem_ops_snapshots ENABLE ROW LEVEL SECURITY;

-- Deny direct anon/authenticated access. All reads/writes go through server API checking ingest key or owner/org membership.
REVOKE ALL ON TABLE public.fivem_ops_snapshots FROM anon;
REVOKE ALL ON TABLE public.fivem_ops_snapshots FROM authenticated;
