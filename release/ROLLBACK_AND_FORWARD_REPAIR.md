# SIDEQUESTv2 — Rollback & Forward Repair Guide

## Application Rollback
- Re-deploy the previous verified container image / artifact.
- Because `0020_go_fix_hardening.sql` is purely additive (new tables + tightened RLS), older code remains compatible without dropping tables.

## Forward Repair Principles
- **Never** weaken `community_events_read` back to `USING (true)` in Production. If a legitimate query fails, add the missing membership/ownership branch via a new migration (`0021_*.sql`).
- **Never** disable `WHOP_PRICES_JSON` validation or skip `cookieNonce` verification on OAuth callbacks as a hotfix. Fix the misconfigured env var or redirect URI at the source.
- If a Whop webhook succeeded payment arrives without entitlement fulfillment, replay the webhook from Whop Dashboard — the A8 recovery guard (`entitlementFulfilled === false`) will idempotently complete fulfillment without double-charging or duplicating invoices.
- If `DEV_LICENSE_SIGNING_SECRET` is rotated, keep track that previously issued signed device tokens will require re-verification by desktop clients.
