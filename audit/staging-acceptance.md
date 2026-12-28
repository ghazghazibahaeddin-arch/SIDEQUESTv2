# SIDEQUESTv2 — Staging Acceptance Plan & Current Status

## Verdict: `BLOCKED` (Live Sandbox, Migration 0020 & Playwright CI Pending)

| Gate | Requirement | Current Status | Blocker / Evidence |
|------|-------------|----------------|--------------------|
| SA-01 | `GET /api/health/live` & `/api/health/ready` respond `200` | PASS | Verified on `http://127.0.0.1:3000` |
| SA-02 | `DEV_LICENSE_SIGNING_SECRET` configured (`commerceReady: true`) | BLOCKED | Live `/api/health` reports `devLicenseSecretConfigured: false` |
| SA-03 | Apply `supabase/migrations/0020_go_fix_hardening.sql` | BLOCKED | Newly created; `psql` absent in CLI container |
| SA-04 | Run 7 skipped live DB tests (`DATABASE_URL` injected) | BLOCKED | `DATABASE_URL` absent in CLI subshell |
| SA-05 | Whop Sandbox checkout, renewal (inherited `order_ref`), refund, dispute replay | BLOCKED | No Whop Sandbox webhook replay in CLI |
| SA-06 | Discord / GitHub / Twitch / YouTube live OAuth round-trip + disconnect revoke | BLOCKED | Live provider credentials & interactive popup test required |
| SA-07 | Concurrent device reset race test (4 parallel resets -> max 3 allowed, 4th HTTP `429`) | BLOCKED | Requires live PostgreSQL DB |
| SA-08 | Playwright E2E suite on deployed Staging URL | NOT_RUN | Requires CI runner + seeded test accounts |
| SA-09 | `next build` production bundle + Docker image build | NOT_RUN | `next build` deferred on 4GB container; `docker` absent |
