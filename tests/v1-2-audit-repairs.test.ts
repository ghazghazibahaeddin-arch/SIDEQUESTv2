import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isEntitlementActive,
  evaluateResourceDownloadAccess,
  type ResourceAccessCandidate,
} from '../src/lib/resource-access.ts';
import {
  resolveResourceVisibilityAndAccess,
  sanitizeResourceForStorefront,
  type ResourceScopeContext,
} from '../src/lib/resource-access-scope.ts';

function readText(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

describe('V1.2 Audit & Security Repairs', () => {
  it('fails closed when entitlement expiresAt is an unparseable non-empty string', () => {
    const status = isEntitlementActive({
      userId: 1,
      organizationId: null,
      status: 'active',
      expiresAt: 'not-a-valid-date',
    });
    assert.equal(status, 'expired');

    const activeNull = isEntitlementActive({
      userId: 1,
      organizationId: null,
      status: 'active',
      expiresAt: null,
    });
    assert.equal(activeNull, 'active');

    const activeFuture = isEntitlementActive(
      {
        userId: 1,
        organizationId: null,
        status: 'active',
        expiresAt: new Date(Date.now() + 60_000),
      },
      Date.now()
    );
    assert.equal(activeFuture, 'active');
  });

  it('keeps paid resources discoverable on storefront while locking manifest/downloads and redacting sensitive guides', () => {
    const paidResource: ResourceAccessCandidate & {
      id: number;
      installGuide: string;
      configGuide: string;
      requirements: string;
      documentationUrl: string;
      supportUrl: string;
      officialAcquisitionUrl: string;
      githubRepo: string;
      dependencySpecs: unknown[];
    } = {
      id: 42,
      developerId: 7,
      organizationId: null,
      visibility: 'paid',
      requiresEntitlement: true,
      priceMinor: 2500,
      planTierRequired: null,
      installGuide: 'SECRET INSTALL STEPS',
      configGuide: 'SECRET CONFIG KEYS',
      requirements: 'SECRET REQS',
      documentationUrl: 'https://example.com/private-docs',
      supportUrl: 'https://example.com/private-support',
      officialAcquisitionUrl: 'https://example.com/raw-zip',
      githubRepo: 'private-org/secret-repo',
      dependencySpecs: [{ name: 'secret_dep', version: '1.0.0', required: true }],
    };

    const privateResource: ResourceAccessCandidate = {
      id: 43,
      developerId: 7,
      organizationId: null,
      visibility: 'private',
      requiresEntitlement: false,
      priceMinor: 0,
      planTierRequired: null,
    };

    const anonCtx: ResourceScopeContext = {
      caller: null,
      orgIds: new Set(),
      managerOrgIds: new Set(),
      entitlementsByResourceId: new Map(),
      activePlanTier: null,
    };

    const scope = resolveResourceVisibilityAndAccess([paidResource, privateResource], anonCtx);
    assert.equal(scope.visibleResourceIds.has(42), true, 'paid resource must appear as storefront card');
    assert.equal(scope.accessibleResourceIds.has(42), false, 'paid resource must NOT grant access without entitlement');
    assert.equal(scope.visibleResourceIds.has(43), false, 'private resource must stay completely hidden');
    assert.equal(scope.accessibleResourceIds.has(43), false, 'private resource must NOT grant access');

    const redacted = sanitizeResourceForStorefront(paidResource, false);
    assert.equal(redacted.accessLocked, true);
    assert.equal(redacted.installGuide, '');
    assert.equal(redacted.configGuide, '');
    assert.equal(redacted.requirements, '');
    assert.equal(redacted.documentationUrl, null);
    assert.equal(redacted.supportUrl, null);
    assert.equal(redacted.officialAcquisitionUrl, null);
    assert.equal(redacted.githubRepo, null);

    const downloadDecision = evaluateResourceDownloadAccess({
      resource: paidResource,
      caller: null,
    });
    assert.equal(downloadDecision.allowed, false);
    assert.equal(downloadDecision.httpStatus, 401);
  });

  it('enforces strict active accountStatus in verifyBearerUser', () => {
    const authSrc = readText('src/lib/auth.ts');
    assert.match(authSrc, /if\s*\(\s*user\.accountStatus\s*!==\s*'active'\s*\)\s*\{\s*return null;/);
    assert.doesNotMatch(authSrc, /user\.accountStatus\s*&&\s*user\.accountStatus\s*!==\s*'active'/);
  });

  it('does not expose missingConfigVars or missingPlanMappings on public unauth billing catalog route', () => {
    const src = readText('app/api/billing/catalog/route.ts');
    assert.match(src, /missingConfigVars:\s*\[\]/);
    assert.match(src, /missingPlanMappings:\s*\[\]/);
  });

  it('returns 503 when rate limiter backend is unavailable in dev-products/run', () => {
    const src = readText('app/api/dev-products/run/route.ts');
    assert.match(src, /rl\.backend\s*===\s*'unavailable'/);
    assert.match(src, /status:\s*503/);
  });

  it('wraps DELETE /api/me cleanup in transaction and clears auth/roles on anonymization fallback', () => {
    const src = readText('app/api/me/route.ts');
    assert.match(src, /await db\.transaction\(async \(tx\) =>/);
    assert.match(src, /supabaseUserId:\s*null/);
    assert.match(src, /emailVerified:\s*false/);
    assert.match(src, /accountStatus:\s*'deleted'/);
    assert.match(src, /roles:\s*\['Player'\]/);
  });

  it('hardens resources route defaults, slug randomness, transactions, and private manifest 404', () => {
    const src = readText('app/api/resources/route.ts');
    assert.match(src, /consumeWorkspaceQuotaAtomicWithTx/);
    assert.match(src, /crypto\.randomBytes\(3\)\.toString\('hex'\)/);
    assert.match(src, /let resolvedVisibility:\s*'public' \| 'private' \| 'paid'\s*=\s*'private'/);
    assert.match(src, /if \(resRow\.visibility === 'private'\)/);
    assert.match(src, /sanitizeGithubRepoField/);
    assert.match(src, /MAX_GUIDE_CHARS/);
    assert.match(src, /canManageServerRow/);
  });

  it('tracks failed old membership cancellation and unknown Whop variants in webhook handler', () => {
    const src = readText('app/api/billing/webhook/whop/route.ts');
    assert.match(src, /pendingCancelOldMembershipId/);
    assert.match(src, /Action Needed: Cancel Previous Subscription/);
    assert.match(src, /unknownVariantId/);
  });

  it('guards GitHub OAuth expiry on App token 401 and surfaces partial sync failures', () => {
    const src = readText('app/api/integrations/github/sync/route.ts');
    assert.match(src, /if \(!verifiedViaApp && repoRes\.status === 401 && ghInt\)/);
    assert.match(src, /partialFailures/);
    assert.match(src, /partialSync:\s*partialFailures\.length > 0/);
  });

  it('validates checkoutUrl protocol in BillingView and excludes deliverables from .dockerignore', () => {
    const billingView = readText('src/components/BillingView.tsx');
    assert.match(billingView, /\^https\?:\\\/\\\//);
    const dockerIgnore = readText('.dockerignore');
    assert.match(dockerIgnore, /\*\.zip/);
    assert.match(dockerIgnore, /\*\.patch/);
    const e2eWorkflow = readText('.github/workflows/playwright-e2e.yml');
    assert.match(e2eWorkflow, /bun test tests\/\*\.test\.ts/);
  });
});
