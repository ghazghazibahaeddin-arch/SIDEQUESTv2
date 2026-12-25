-- SIDEQUEST NETWORK — Migration 0004: Centralized Supabase PostgreSQL Rate Limiting
-- Replaces Upstash / Redis with an atomic PostgreSQL counter table & function.
-- Strictly server-side: Row Level Security enabled with zero browser policies and all client grants revoked.

CREATE TABLE IF NOT EXISTS public.rate_limit_counters (
  bucket_key text PRIMARY KEY,
  operation text NOT NULL,
  subject_type text NOT NULL,
  subject_hash text NOT NULL,
  hit_count integer NOT NULL DEFAULT 1,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_counters_expires_at
  ON public.rate_limit_counters (expires_at);

CREATE INDEX IF NOT EXISTS idx_rate_limit_counters_operation_subject
  ON public.rate_limit_counters (operation, subject_hash);

-- Atomic window counter & bounded stale cleanup.
-- Uses single-row INSERT ... ON CONFLICT DO UPDATE so concurrent app instances serialize safely on the row lock.
CREATE OR REPLACE FUNCTION public.consume_rate_limit(
  p_bucket_key text,
  p_operation text,
  p_subject_type text,
  p_subject_hash text,
  p_max_requests integer,
  p_window_ms bigint
)
RETURNS TABLE (
  allowed boolean,
  remaining integer,
  retry_after_seconds integer,
  current_count integer,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_safe_max integer := GREATEST(1, p_max_requests);
  v_window interval := (GREATEST(1000, p_window_ms)::text || ' milliseconds')::interval;
  v_new_expires timestamptz := v_now + v_window;
  v_row public.rate_limit_counters%ROWTYPE;
BEGIN
  -- Opportunistic bounded cleanup of expired counters
  DELETE FROM public.rate_limit_counters AS rlc
  WHERE rlc.ctid IN (
    SELECT old.ctid
    FROM public.rate_limit_counters AS old
    WHERE old.expires_at <= v_now
      AND old.bucket_key <> p_bucket_key
    LIMIT 50
  );

  INSERT INTO public.rate_limit_counters AS rlc (
    bucket_key,
    operation,
    subject_type,
    subject_hash,
    hit_count,
    window_started_at,
    expires_at,
    updated_at
  )
  VALUES (
    p_bucket_key,
    p_operation,
    p_subject_type,
    p_subject_hash,
    1,
    v_now,
    v_new_expires,
    v_now
  )
  ON CONFLICT (bucket_key) DO UPDATE
  SET
    operation = EXCLUDED.operation,
    subject_type = EXCLUDED.subject_type,
    subject_hash = EXCLUDED.subject_hash,
    window_started_at = CASE
      WHEN rlc.expires_at <= v_now THEN v_now
      ELSE rlc.window_started_at
    END,
    expires_at = CASE
      WHEN rlc.expires_at <= v_now THEN v_new_expires
      ELSE rlc.expires_at
    END,
    hit_count = CASE
      WHEN rlc.expires_at <= v_now THEN 1
      ELSE LEAST(rlc.hit_count + 1, v_safe_max + 1)
    END,
    updated_at = v_now
  RETURNING * INTO v_row;

  allowed := v_row.hit_count <= v_safe_max;
  remaining := CASE
    WHEN v_row.hit_count <= v_safe_max THEN GREATEST(0, v_safe_max - v_row.hit_count)
    ELSE 0
  END;
  retry_after_seconds := CASE
    WHEN v_row.hit_count <= v_safe_max THEN 0
    ELSE GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.expires_at - v_now)))::integer)
  END;
  current_count := v_row.hit_count;
  expires_at := v_row.expires_at;

  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.cleanup_expired_rate_limit_counters()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted integer := 0;
BEGIN
  DELETE FROM public.rate_limit_counters
  WHERE expires_at <= clock_timestamp();
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

-- Strict Row Level Security & privilege revocation: prevent any direct PostgREST / browser access or tampering
ALTER TABLE public.rate_limit_counters ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.rate_limit_counters FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consume_rate_limit(text, text, text, text, integer, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cleanup_expired_rate_limit_counters() FROM PUBLIC, anon, authenticated;
