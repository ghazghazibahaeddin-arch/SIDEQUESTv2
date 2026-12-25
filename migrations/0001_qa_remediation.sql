-- Additive, reversible QA remediation migration (SQ-001, SQ-005, idempotent Event RSVPs)
-- Up:
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS onboarding_state jsonb NOT NULL DEFAULT '{"completedSteps":[],"skipped":false}'::jsonb;

ALTER TABLE issues
  ADD COLUMN IF NOT EXISTS public_publish_consent_at timestamp;

ALTER TABLE issues
  ALTER COLUMN is_public SET DEFAULT false;

CREATE TABLE IF NOT EXISTS founding_members (
  id serial PRIMARY KEY,
  user_id integer REFERENCES users(id),
  program_tier text NOT NULL,
  entity_name text NOT NULL,
  slug text NOT NULL UNIQUE,
  summary text NOT NULL DEFAULT '',
  website_or_link text NOT NULL DEFAULT '',
  contact_handle text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active',
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS event_rsvps (
  id serial PRIMARY KEY,
  event_id integer NOT NULL REFERENCES community_events(id),
  user_id integer NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'attending',
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS event_rsvps_event_user_idx ON event_rsvps(event_id, user_id);

-- Down (reversible rollback reference):
-- DROP INDEX IF EXISTS event_rsvps_event_user_idx;
-- DROP TABLE IF EXISTS event_rsvps;
-- DROP TABLE IF EXISTS founding_members;
-- ALTER TABLE issues ALTER COLUMN is_public SET DEFAULT true;
-- ALTER TABLE issues DROP COLUMN IF EXISTS public_publish_consent_at;
-- ALTER TABLE users DROP COLUMN IF EXISTS onboarding_state;
