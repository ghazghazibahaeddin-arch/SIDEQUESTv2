-- SIDEQUEST NETWORK — Migration 0013: Drop Legacy Ambiguous Rate-Limit Overload
-- Removes the obsolete 6-argument overload of public.consume_rate_limit ending in
-- `p_window_seconds integer` so only the canonical `0004_supabase_rate_limiting.sql`
-- signature `(text, text, text, text, integer, bigint)` remains.
-- Safe & idempotent: uses IF EXISTS and preserves the canonical function and table data.

DROP FUNCTION IF EXISTS public.consume_rate_limit(text, text, text, text, integer, integer);
