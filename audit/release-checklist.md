# SIDEQUESTv2 — Release Checklist

- [x] `npx tsc --noEmit` exits `0`
- [x] `npm run lint` exits `0`
- [x] `bun test tests/*.test.ts` exits `0` (`107 pass, 0 fail`)
- [x] `node --test tests/*.test.mjs` exits `0` (`84 pass, 0 fail, 7 skipped [no DATABASE_URL]`)
- [x] `packages/sidequest-managed-agent` & `packages/sidequest-obs-bridge` tests exit `0` (`11 pass, 0 fail`)
- [x] `python3 -B -m unittest tests/test_blender_extension.py -v` exits `0` (`5 pass, 0 fail`)
- [x] Dev server restarted; `/api/health/live`, `/api/health`, `/api/health/ready`, `/api/billing/catalog` return `HTTP 200`
- [x] Unauthenticated `/api/bootstrap` leaks zero `ingestKey` / `agentWebhookUrl`; unauthenticated `POST /api/dev-products/run` and `POST /api/privacy` return `HTTP 401`
- [x] Prior V1.1 & V1.2 archives untouched
- [ ] `DEV_LICENSE_SIGNING_SECRET` configured in Staging/Prod (`commerceReady: true`)
- [ ] `supabase/migrations/0020_go_fix_hardening.sql` applied on Staging & verified
- [ ] 7 live DB tests + concurrency race test passed
- [ ] Whop Sandbox checkout, renewal, refund, dispute E2E passed
- [ ] Live OAuth round-trips + token revocation passed
- [ ] `next build` + Docker build + Playwright E2E passed in CI
- [ ] `bun audit` advisories triaged
