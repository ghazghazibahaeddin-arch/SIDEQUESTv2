# SIDEQUEST NETWORK — Implementation Changelog

- **Environment / Commit Note:** `NO_GIT` inside container (no commit SHA pinning available). Pre-edit backups are saved under `.audit-backups/pre-phase1/`.
- **Production Build Status:** `PASS` (`NODE_ENV=production next build --turbopack`).
- **Automated Tests:**
  - `node --test`: **95 tests — 88 PASS / 0 FAIL / 7 SKIPPED (DB-gated)**.
  - `npx --yes tsx --test tests/security-phase1.test.ts tests/billing-and-quotas.test.ts`: **15/15 PASS / 0 FAIL**.
  - `npx eslint` on all new/modified Phase 1 & 2 modules: **0 errors, 0 warnings**.

## Files Added
- `supabase/migrations/0011_security_admin_billing_quotas.sql` — additive, idempotent migration (NOT yet applied to Supabase live DB) adding `users.account_status`, `resources` visibility/pricing columns, 8 billing/entitlement/quota tables, `is_sq_admin()`, and RLS policies.
- `src/lib/resource-access.ts` — pure resource download authorization engine (`public` / `private` / `paid`).
- `src/lib/billing/catalog.ts` — central server-side Pricing Catalog (15 user types × Starter / Pro / Business in USD integer cents) + top-ups + team/workspace deduplication.
- `src/lib/billing/provider.ts` — pluggable `PaymentProviderAdapter` + Konnect Tunisia API v2 adapter (`init-payment`, server-to-server `GET /api/v2/payments/:ref`, explicit `blocked` state without credentials).
- `src/lib/billing/integrity.ts` — payment verification guards (idempotency, foreign ref, amount/currency mismatch, refunds/disputes) + 8-state subscription lifecycle machine.
- `src/lib/billing/quotas.ts` & `src/lib/billing/quota-store.ts` — atomic quota evaluator, 80%/95%/100% alerts, opt-in auto top-up spend cap, transactional PostgreSQL consumption helper.
- `app/api/admin/route.ts` — Platform Admin API (user search, suspend/ban/reactivate, role assignment/revocation, resource entitlements, full platform audit log for `SIDEQUEST Administrator`).
- `app/api/billing/catalog/route.ts`, `app/api/billing/route.ts`, `app/api/billing/webhook/konnect/route.ts` — server-authoritative Billing APIs & idempotent Konnect webhook (`GET` & `POST`).
- `src/components/PlatformAdminPanel.tsx` — admin console UI wired into `CreatorsAndStudioView.tsx`.
- `src/components/BillingView.tsx` & `app/billing/page.tsx` — dedicated `/billing` UI with responsive mobile stacked cards (`md:hidden`) and desktop matrix table.
- `tests/security-phase1.test.ts` & `tests/billing-and-quotas.test.ts` — 15 new security, RBAC, billing, payment integrity, and quota tests.

## Files Modified
- `src/db/schema.ts` — added `accountStatus` fields on `users`, visibility/price fields on `resources`, and 8 new billing/entitlement/quota Drizzle tables (total: **69** `pgTable` definitions).
- `src/lib/rbac.ts` — added `isPlatformAdmin`, `isPlatformModeratorOnly`, `validateAdminRoleUpdate`.
- `src/lib/auth.ts` — added `verifyBearerUserIncludeRestricted` and enforced `accountStatus === 'active'` inside `verifyBearerUser`.
- `app/api/resources/download/[releaseId]/route.ts` — hardened with session auth, visibility/entitlement/expiry enforcement, signed URLs (120s), rate limit, and audit logging.
- `app/api/resources/route.ts` — protected private/paid `?manifest=` queries and added visibility/price/entitlement fields on create/update.
- `app/api/ecosystem/route.ts` — restricted `update_org_plan` strictly to `SIDEQUEST Administrator` and added `recordAuditLog` to `review_moderation_report`.
- `app/api/bootstrap/route.ts` — granted `SIDEQUEST Administrator` full recent platform `auditLogs` (no longer scoped only to `actorUserId`).
- `app/api/health/route.ts` — added `billingSchemaReady`, `missingBillingTables`, and `paymentProvider` diagnostics.
- `src/components/CreatorsAndStudioView.tsx` — mounted `PlatformAdminPanel` inside `admin` tab.
- `src/components/MessagesAndProfileViews.tsx` — linked org plan card directly to `/billing`.
- `src/db/index.ts` & `src/components/SidequestApp.tsx` — updated missing-schema hint to reference `0011_security_admin_billing_quotas.sql`.
- `.env.example` — added `KONNECT_*` placeholders (no secrets).
- `scripts/verify-routes.mjs` — added `/billing`, `/api/billing/catalog`, `401` guards for `/api/billing` and `/api/admin`.
- `tests/external-integrations-ecosystem.test.mjs` & `tests/staging-infra-hardening.test.mjs` — updated schema table count to **69** and included `0011` in RLS coverage check.
