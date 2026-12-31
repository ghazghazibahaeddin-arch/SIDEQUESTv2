import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import {
  buildBillingHref,
  getOrganizationOwnerRole,
  getWorkspaceEligibility,
  isValidOrganizationType,
  parseTenantContextFromParams,
  resolveExplicitTenantSelection,
} from '../src/lib/workspaces.ts';
import {
  deriveWorkspaceEligibilityRoles,
  evaluateCreatorStudioAccess,
  pickScopedDownloadPlan,
} from '../src/lib/billing/entitlements.ts';
import { evaluateResourceDownloadAccess } from '../src/lib/resource-access.ts';
import { resolveResourceVisibilityAndAccess } from '../src/lib/resource-access-scope.ts';
import { extractClientIp } from '../src/lib/rate-limit.ts';
import { parseJsonBody, parseJsonBodyResult } from '../src/lib/validation.ts';

const ROOT = process.cwd();
const read = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

describe('Prompt 1 — Tenant Context & Workspace Mode Separation', () => {
  test('1. parseTenantContextFromParams supports tenantType/tenantId and legacy aliases without guessing IDs', () => {
    const explicit = parseTenantContextFromParams(
      new URLSearchParams('workspace=server_os&tenantType=organization&tenantId=42')
    );
    assert.deepEqual(explicit, { type: 'organization', id: 42 });

    const missingId = parseTenantContextFromParams(
      new URLSearchParams('workspace=developer_workbench&tenantType=organization')
    );
    assert.deepEqual(missingId, { type: 'organization', id: null });

    const legacy = parseTenantContextFromParams(
      new URLSearchParams('workspaceType=server&workspaceId=7')
    );
    assert.deepEqual(legacy, { type: 'server', id: 7 });

    const personal = parseTenantContextFromParams(new URLSearchParams('tenantType=personal'));
    assert.deepEqual(personal, { type: 'personal', id: null });
  });

  test('2. buildBillingHref keeps workspaceMode and explicit tenantContext distinct', () => {
    const hrefA = buildBillingHref('developer_workbench', { type: 'organization', id: 101 });
    assert.equal(hrefA, '/billing?workspace=developer_workbench&tenantType=organization&tenantId=101');

    const hrefModeChanged = buildBillingHref('creator_hub', { type: 'organization', id: 101 });
    assert.equal(hrefModeChanged, '/billing?workspace=creator_hub&tenantType=organization&tenantId=101');

    const hrefPersonal = buildBillingHref('player', { type: 'personal', id: 9 });
    assert.equal(hrefPersonal, '/billing?workspace=player&tenantType=personal');
  });

  test('3. Billing never auto-picks the first organization/server/community when multiple entities exist', () => {
    const tenants = [
      { workspaceType: 'personal' as const, workspaceId: 1, name: 'Personal', isOwner: true },
      { workspaceType: 'organization' as const, workspaceId: 10, name: 'Org A', isOwner: true },
      { workspaceType: 'organization' as const, workspaceId: 20, name: 'Org B', isOwner: false },
      { workspaceType: 'server' as const, workspaceId: 101, name: 'S1', isOwner: true },
      { workspaceType: 'server' as const, workspaceId: 102, name: 'S2', isOwner: true },
      { workspaceType: 'server' as const, workspaceId: 103, name: 'S3', isOwner: true },
      { workspaceType: 'community' as const, workspaceId: 201, name: 'C1', isOwner: true },
      { workspaceType: 'community' as const, workspaceId: 202, name: 'C2', isOwner: false },
    ];

    const ambiguousOrg = resolveExplicitTenantSelection(tenants, 'organization', null);
    assert.equal(ambiguousOrg.status, 'selection_required');
    assert.equal(ambiguousOrg.tenant, null);
    assert.equal(ambiguousOrg.options.length, 2);

    const exactOrgB = resolveExplicitTenantSelection(tenants, 'organization', 20);
    assert.equal(exactOrgB.status, 'resolved');
    assert.equal(exactOrgB.tenant?.workspaceId, 20);

    const ambiguousServer = resolveExplicitTenantSelection(tenants, 'server', null);
    assert.equal(ambiguousServer.status, 'selection_required');
    assert.equal(ambiguousServer.options.length, 3);

    const unknownOrg = resolveExplicitTenantSelection(tenants, 'organization', 999);
    assert.equal(unknownOrg.status, 'not_found');
    assert.equal(unknownOrg.tenant, null);

    // Verify BillingView source no longer uses .find() auto-pick for billingScope
    const billingView = read('src/components/BillingView.tsx');
    assert.equal(
      billingView.includes('account.workspaces.find((w) => w.workspaceType === def.billingScope)'),
      false
    );
    assert.equal(billingView.includes('resolveExplicitTenantSelection('), true);

    const billingRoute = read('app/api/billing/route.ts');
    assert.equal(billingRoute.includes('workspaceSelectionRequired'), true);
    assert.equal(billingRoute.includes('tenantSelectionRequired: true'), true);
  });
});

describe('Prompt 1 — Cross-Organization Entitlement Isolation & Clip Studio Scope', () => {
  test('4. Org A Developer plan NEVER unlocks Org B or personal Developer-gated resource downloads', () => {
    const orgPlanByOrgId = new Map<number, 'free' | 'developer' | 'business'>([
      [10, 'developer'], // Org A
      [20, 'free'], // Org B
    ]);
    const activeOrgIds = [10, 20];

    // Resource owned by Org A -> covered by Org A's developer plan
    const planForOrgA = pickScopedDownloadPlan({
      personalPlanId: 'free',
      resourceOrganizationId: 10,
      orgPlanByOrgId,
      activeOrgIds,
    });
    assert.equal(planForOrgA, 'developer');

    // Resource owned by Org B -> MUST remain 'free' (no leakage from Org A!)
    const planForOrgB = pickScopedDownloadPlan({
      personalPlanId: 'free',
      resourceOrganizationId: 20,
      orgPlanByOrgId,
      activeOrgIds,
    });
    assert.equal(planForOrgB, 'free');

    // Independent resource (no org) -> MUST remain 'free' (no leakage from Org A!)
    const planForIndependent = pickScopedDownloadPlan({
      personalPlanId: 'free',
      resourceOrganizationId: null,
      orgPlanByOrgId,
      activeOrgIds,
    });
    assert.equal(planForIndependent, 'free');

    // Non-member of Org A cannot use Org A's plan even if orgPlanByOrgId contains it
    const planForNonMember = pickScopedDownloadPlan({
      personalPlanId: 'free',
      resourceOrganizationId: 10,
      orgPlanByOrgId,
      activeOrgIds: [20],
    });
    assert.equal(planForNonMember, 'free');

    // End-to-end pure decision check via resolveResourceVisibilityAndAccess
    const resources = [
      {
        id: 1,
        developerId: 900,
        organizationId: 10,
        visibility: 'public',
        requiresEntitlement: false,
        priceMinor: 0,
        planTierRequired: 'developer',
      },
      {
        id: 2,
        developerId: 901,
        organizationId: 20,
        visibility: 'public',
        requiresEntitlement: false,
        priceMinor: 0,
        planTierRequired: 'developer',
      },
      {
        id: 3,
        developerId: 902,
        organizationId: null,
        visibility: 'public',
        requiresEntitlement: false,
        priceMinor: 0,
        planTierRequired: 'developer',
      },
    ];
    const { accessibleResourceIds } = resolveResourceVisibilityAndAccess(resources, {
      caller: { id: 5, roles: ['Player'], accountStatus: 'active' },
      orgIds: new Set([10, 20]),
      managerOrgIds: new Set<number>(), // viewer/non-manager in Org B
      activePlanTier: 'free',
      orgPlanById: orgPlanByOrgId,
      entitlementsByResourceId: new Map(),
    });
    assert.equal(accessibleResourceIds.has(1), true);
    assert.equal(accessibleResourceIds.has(2), false);
    assert.equal(accessibleResourceIds.has(3), false);

    // Download route no longer uses global resolveUserEffectiveDownloadPlan
    const dlRoute = read('app/api/resources/download/[releaseId]/route.ts');
    assert.equal(dlRoute.includes('resolveScopedDownloadPlan('), true);
    assert.equal(dlRoute.includes('resolveUserEffectiveDownloadPlan('), false);
  });

  test('5. Org Business plan does NOT unlock personal Clip Studio without Creator role or personal plan', () => {
    const decision = evaluateCreatorStudioAccess({
      accountStatus: 'active',
      roles: ['Player'],
      effectivePlanId: 'free',
    });
    assert.equal(decision.allowed, false);

    const entLib = read('src/lib/billing/entitlements.ts');
    assert.match(
      entLib,
      /export async function hasCreatorStudioAccess[\s\S]*workspaceType,\s*'personal'/
    );
    assert.equal(
      entLib.includes('const effectivePlanId = await resolveUserEffectiveDownloadPlan(user.id, activeOrgIds);'),
      false
    );
  });

  test('6. Quota store removes cross-tenant ownerUserId boost while preserving team_seats invite check', () => {
    const quotaStore = read('src/lib/billing/quota-store.ts');
    assert.equal(
      quotaStore.includes('.where(eq(billingSubscriptions.ownerUserId, params.actorUserId))'),
      false
    );
    assert.equal(quotaStore.includes('Strict per-tenant quota policy'), true);

    const serversRoute = read('app/api/servers/route.ts');
    assert.equal(serversRoute.includes("metric: 'team_seats'"), true);
  });
});

describe('Prompt 1 — asset_studio Org Creation & Role Mapping', () => {
  test('7. asset_studio is officially allowed and maps to 3D Artist; unknown org types are rejected', () => {
    assert.equal(isValidOrganizationType('asset_studio'), true);
    assert.equal(isValidOrganizationType('dev_studio'), true);
    assert.equal(isValidOrganizationType('creator_team'), true);
    assert.equal(isValidOrganizationType('community_org'), true);
    assert.equal(isValidOrganizationType('managed_provider'), true);
    assert.equal(isValidOrganizationType('server_network'), true);
    assert.equal(isValidOrganizationType('bogus_org_type'), false);

    assert.equal(getOrganizationOwnerRole('asset_studio'), '3D Artist');
    assert.equal(getOrganizationOwnerRole('creator_team'), 'Creator');
    assert.equal(getOrganizationOwnerRole('community_org'), 'Community Owner');

    const roles = deriveWorkspaceEligibilityRoles({
      baseRoles: ['Player'],
      workspaceScope: 'organization',
      isWorkspaceOwner: true,
      organizationType: 'asset_studio',
    });
    assert.equal(roles.includes('3D Artist'), true);

    const serversRoute = read('app/api/servers/route.ts');
    assert.equal(serversRoute.includes('isValidOrganizationType(rawOrgType)'), true);
    assert.equal(serversRoute.includes('status: 400'), true);
    assert.equal(serversRoute.includes('getOrganizationOwnerRole(orgType)'), true);
  });
});

describe('Prompt 1 — CSRF, Bearer Separation, SQL Security & CI Hardening', () => {
  test('8. middleware.ts removes session-authenticated routes from blanket CSRF exemptions and auth.ts refuses cookie fallback on bad Bearer', () => {
    const mw = read('middleware.ts');
    const exemptMatch = mw.match(/const CSRF_EXEMPT_PREFIXES = \[([\s\S]*?)\];/);
    assert.ok(exemptMatch, 'CSRF_EXEMPT_PREFIXES block must exist');
    const exemptList = exemptMatch[1];
    assert.equal(exemptList.includes('/api/integrations/discord/webhook'), false);
    assert.equal(exemptList.includes('/api/integrations/fivem'), false);
    assert.equal(exemptList.includes('/api/integrations/blender/upload'), false);
    assert.equal(exemptList.includes('/api/integrations/obs/sync'), false);
    assert.equal(exemptList.includes('/api/billing/webhook/'), true);
    assert.equal(exemptList.includes('/api/integrations/github/webhook'), true);
    assert.equal(exemptList.includes('/api/integrations/twitch/eventsub'), true);

    const authLib = read('src/lib/auth.ts');
    assert.match(authLib, /verifySupabaseAccessToken\(token\)[\s\S]*?return null;/);
  });

  test('9. Migration 0023 hardens is_sq_org_resource_reader against cross-user probing, pins search_path, allows asset_studio, and documents rollback', () => {
    const mig0023 = read('supabase/migrations/0023_tenant_context_and_security_hardening.sql');
    assert.match(mig0023, /p_user_id <> public\.current_sq_user_id\(\)/i);
    assert.match(mig0023, /SECURITY DEFINER\s+SET search_path = public/i);
    assert.match(mig0023, /REVOKE ALL ON FUNCTION public\.is_sq_org_resource_reader\(integer, integer\) FROM PUBLIC, anon/i);
    assert.match(mig0023, /is_sq_org_resource_reader_self\(p_org_id integer\)/i);
    assert.match(mig0023, /'asset_studio'/i);
    assert.match(mig0023, /ROLLBACK SQL/i);
    assert.match(mig0023, /NOT VALID/i);
  });

  test('10. GitHub Actions restrict staging secrets off pull_request and isolate contents: write to release job only', () => {
    const pw = read('.github/workflows/playwright-e2e.yml');
    assert.match(pw, /^permissions:\s*\n\s*contents:\s*read/m);
    assert.match(pw, /if:\s*github\.event_name != 'pull_request'/);
    // Non-secret pr-checks job must not reference STAGING_ secrets
    const prChecksBlock = pw.split('playwright-e2e:')[0];
    assert.equal(prChecksBlock.includes('secrets.STAGING_'), false);

    const obs = read('.github/workflows/build-obs-bridge-win.yml');
    assert.match(obs, /^permissions:\s*\n\s*contents:\s*read/m);
    const buildBlock = obs.split('publish-release:')[0];
    assert.equal(buildBlock.includes('contents: write'), false);
    const publishBlock = obs.split('publish-release:')[1] || '';
    assert.match(publishBlock, /contents:\s*write/);
  });

  test('11. Unauthorized direct download decision denies non-member and viewer on private org resource', () => {
    const privateOrgResource = {
      id: 99,
      developerId: 777,
      organizationId: 10,
      visibility: 'private',
      requiresEntitlement: false,
      priceMinor: 0,
      planTierRequired: null,
    };

    const nonMember = evaluateResourceDownloadAccess({
      resource: privateOrgResource,
      caller: { id: 5, roles: ['Player'], accountStatus: 'active', isOrgMember: false },
      entitlements: [],
      activePlanTier: 'business',
    });
    assert.equal(nonMember.allowed, false);
    assert.equal(nonMember.httpStatus, 403);

    const viewer = evaluateResourceDownloadAccess({
      resource: privateOrgResource,
      caller: { id: 6, roles: ['Viewer'], accountStatus: 'active', isOrgMember: false },
      entitlements: [],
      activePlanTier: 'free',
    });
    assert.equal(viewer.allowed, false);
    assert.equal(viewer.httpStatus, 403);
  });

  test('12. Item #8 — Workspace eligibility labels unheld roles as preview_only and admin as restricted', () => {
    const playerOnly = getWorkspaceEligibility('player', ['Player'], { isSignedIn: true });
    assert.equal(playerOnly.eligible, true);
    assert.equal(playerOnly.accessState, 'active');

    const playerViewingDev = getWorkspaceEligibility('developer_workbench', ['Player'], { isSignedIn: true });
    assert.equal(playerViewingDev.eligible, false);
    assert.equal(playerViewingDev.accessState, 'preview_only');
    assert.ok(playerViewingDev.reasonEn && playerViewingDev.reasonAr);

    const playerViewingAdmin = getWorkspaceEligibility('admin', ['Player'], { isSignedIn: true });
    assert.equal(playerViewingAdmin.eligible, false);
    assert.equal(playerViewingAdmin.accessState, 'restricted');

    const devViewingDev = getWorkspaceEligibility('developer_workbench', ['Developer'], { isSignedIn: true });
    assert.equal(devViewingDev.eligible, true);
    assert.equal(devViewingDev.accessState, 'active');

    const staffViewingAdmin = getWorkspaceEligibility('admin', ['SIDEQUEST Administrator'], { isSignedIn: true });
    assert.equal(staffViewingAdmin.eligible, true);
    assert.equal(staffViewingAdmin.accessState, 'active');
  });

  test('13. Item #10 — Integration hub & Settings disclose account-level vs entity-scoped connections truthfully', () => {
    const hub = read('src/lib/integrations-hub.ts');
    assert.equal(hub.includes("scopeLevel: 'account'"), true);
    assert.equal(hub.includes("scopeLevel: 'entity'"), true);
    assert.equal(hub.includes("scopeLevel: 'hybrid'"), true);

    const settings = read('src/components/MessagesAndProfileViews.tsx');
    assert.equal(settings.includes('with dedicated connections and billing'), false);
    assert.equal(settings.includes('account-level (shared across modes)'), true);
  });

  test('14. Item #15 — Public search endpoint enforces rate limit, query cap, and safe caching headers', () => {
    const searchRoute = read('app/api/search/route.ts');
    assert.equal(searchRoute.includes('checkEndpointRateLimit('), true);
    assert.equal(searchRoute.includes('MAX_SEARCH_QUERY_LENGTH'), true);
    assert.equal(searchRoute.includes('public, max-age=15, stale-while-revalidate=30'), true);
    assert.equal(searchRoute.includes('parseJsonBodyResult'), true);
    assert.equal(searchRoute.includes('status: 429'), true);
  });

  test('15. Item #16 — parseJsonBodyResult enforces streaming byte cap and reports HTTP 413 on oversized payloads', async () => {
    const bigPayload = JSON.stringify({ query: 'x'.repeat(2048) });
    const req = new Request('https://sidequest.test/api/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: bigPayload,
    });
    const res = await parseJsonBodyResult(req, { maxBytes: 256 });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 413);
    }

    const reqThrow = new Request('https://sidequest.test/api/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: bigPayload,
    });
    await assert.rejects(
      () => parseJsonBody(reqThrow, { maxBytes: 256, onTooLarge: 'throw' }),
      (err: unknown) => (err as { httpStatus?: number })?.httpStatus === 413
    );

    const reqLegacy = new Request('https://sidequest.test/api/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: bigPayload,
    });
    assert.equal(await parseJsonBody(reqLegacy, { maxBytes: 256 }), null);

    const validReq = new Request('https://sidequest.test/api/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: 'qbcore' }),
    });
    assert.deepEqual(await parseJsonBody(validReq, { maxBytes: 256 }), { q: 'qbcore' });
  });

  test('16. Item #17 — extractClientIp resists spoofed leftmost X-Forwarded-For and rejects malformed values', () => {
    const prevHops = process.env.TRUSTED_PROXY_HOPS;
    try {
      process.env.TRUSTED_PROXY_HOPS = '1';
      const spoofed = {
        headers: new Headers({
          'x-forwarded-for': '203.0.113.99, 198.51.100.42',
        }),
      };
      assert.equal(extractClientIp(spoofed), '198.51.100.42');

      process.env.TRUSTED_PROXY_HOPS = '2';
      const twoHops = {
        headers: new Headers({
          'x-forwarded-for': '203.0.113.1, 198.51.100.2, 192.0.2.3',
        }),
      };
      assert.equal(extractClientIp(twoHops), '198.51.100.2');

      const ipv4Mapped = {
        headers: new Headers({ 'x-real-ip': '::ffff:198.51.100.7' }),
      };
      assert.equal(extractClientIp(ipv4Mapped), '198.51.100.7');

      const garbage = {
        headers: new Headers({ 'x-forwarded-for': 'not-an-ip, <script>' }),
      };
      assert.equal(extractClientIp(garbage), 'unknown');
    } finally {
      if (prevHops === undefined) delete process.env.TRUSTED_PROXY_HOPS;
      else process.env.TRUSTED_PROXY_HOPS = prevHops;
    }
  });

  test('17. Item #18 — RLS remains enabled across SQL migrations and team_seats guard stays intact', () => {
    const migrationsDir = path.join(ROOT, 'supabase/migrations');
    const sqlFiles = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'));
    const allSql = sqlFiles.map((f) => fs.readFileSync(path.join(migrationsDir, f), 'utf8')).join('\n');

    const rlsEnabledTables = new Set<string>();
    for (const match of allSql.matchAll(/ALTER TABLE\s+(?:IF EXISTS\s+)?(?:public\.)?([a-z_0-9]+)\s+ENABLE ROW LEVEL SECURITY/gi)) {
      rlsEnabledTables.add(match[1].toLowerCase());
    }

    const coreTenantTables = [
      'users',
      'organizations',
      'organization_members',
      'servers',
      'resources',
      'resource_releases',
      'communities',
      'integrations',
      'rate_limit_counters',
      'blender_upload_grants',
    ];
    for (const table of coreTenantTables) {
      assert.equal(rlsEnabledTables.has(table), true, `Expected RLS enabled on public.${table}`);
    }

    // Preserve team_seats invite enforcement & billing owner-only checkout guard
    const serversRoute = read('app/api/servers/route.ts');
    assert.equal(serversRoute.includes("metric: 'team_seats'"), true);
    const billingRoute = read('app/api/billing/route.ts');
    assert.equal(billingRoute.includes('workspaceSelectionRequired'), true);
  });
});
