# SIDEQUESTv2 — Rollback & Forward Repair Guide

## Application Rollback
- Re-deploy the last known-good revision / commit SHA recorded in `docs/ai-studio/RELEASE_FINGERPRINT.md`.
- Because `0020_go_fix_hardening.sql`, `0021_go_fix_deep_hardening.sql`, and `0022_security_hardening.sql` are forward-only hardening migrations (new tables, pinned `search_path = public`, tightened RLS), older code remains safer without dropping live tables.
- After any rollback, confirm the live fingerprint matches the intended rollback revision with `scripts/verify-deployment-fingerprint.mjs`.

## Forward Repair Principles
- **Never** weaken `community_events_read` back to `USING (true)` or drop `SET search_path = public` on `is_sq_admin` / `is_sq_org_resource_reader` in Production. If a legitimate query fails, add the missing membership/ownership branch via a new forward migration (`0023_*.sql`).
- **Never** disable `WHOP_PRICES_JSON` validation, webhook HMAC/Ed25519 verification, or `cookieNonce` verification on OAuth callbacks as a hotfix. Fix the misconfigured env var or redirect URI at the source.
- If a Whop webhook succeeded payment arrives without entitlement fulfillment, replay the webhook from Whop Dashboard — the idempotency & recovery guard (`entitlementFulfilled === false`) completes fulfillment without double-charging or duplicating invoices.
- If `DEV_LICENSE_SIGNING_SECRET` is rotated, note that previously issued signed device tokens will require re-verification by desktop clients.
- Never run `git push --force`, `git reset --hard`, or destructive SQL drops on live tables during incident recovery.
