import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { normalizeResourceVisibility } from '../src/lib/resource-access.ts';
import {
  isOpenPublicResource,
  isPublicActiveCampaign,
  isPublicCommunity,
  sanitizeResourceForStorefront,
} from '../src/lib/resource-access-scope.ts';
import { parseWhopPriceOverrideMinor } from '../src/lib/billing/catalog.ts';
import { evaluateCancelAtPeriodEndResponse } from '../src/lib/billing/provider.ts';
import { evaluateIdempotencyReplay } from '../src/lib/billing/quota-store.ts';
import { evaluateCreatorStudioAccess } from '../src/lib/billing/entitlements.ts';
import { runDeveloperTool } from '../src/lib/dev-products/engine/index.ts';

describe('V1.1 Security & Privacy Fail-Closed Contracts', () => {
  test('normalizeResourceVisibility fails closed to private for unknown/missing values', () => {
    assert.equal(normalizeResourceVisibility('public'), 'public');
    assert.equal(normalizeResourceVisibility('paid'), 'paid');
    assert.equal(normalizeResourceVisibility('private'), 'private');
    assert.equal(normalizeResourceVisibility('unlisted'), 'private');
    assert.equal(normalizeResourceVisibility(''), 'private');
    assert.equal(normalizeResourceVisibility(null), 'private');
    assert.equal(normalizeResourceVisibility(undefined), 'private');
    assert.equal(normalizeResourceVisibility('PUBLIC '), 'private');
  });

  test('isPublicCommunity strictly allows explicit public only', () => {
    assert.equal(isPublicCommunity({ visibility: 'public' }), true);
    assert.equal(isPublicCommunity({ visibility: 'invite_only' }), false);
    assert.equal(isPublicCommunity({ visibility: 'private' }), false);
    assert.equal(isPublicCommunity({ visibility: 'unknown' }), false);
    assert.equal(isPublicCommunity({ visibility: null }), false);
  });

  test('isPublicActiveCampaign checks status and date window strictly', () => {
    const nowMs = Date.parse('2026-12-26T12:00:00Z');
    assert.equal(
      isPublicActiveCampaign(
        {
          status: 'active',
          startDate: new Date('2026-12-01T00:00:00Z'),
          endDate: new Date('2027-01-01T00:00:00Z'),
        },
        nowMs
      ),
      true
    );
    assert.equal(
      isPublicActiveCampaign({ status: 'draft', startDate: null, endDate: null }, nowMs),
      false
    );
    assert.equal(
      isPublicActiveCampaign(
        { status: 'active', startDate: new Date('2027-02-01T00:00:00Z'), endDate: null },
        nowMs
      ),
      false
    );
    assert.equal(
      isPublicActiveCampaign(
        { status: 'active', startDate: null, endDate: new Date('2026-12-01T00:00:00Z') },
        nowMs
      ),
      false
    );
  });

  test('isOpenPublicResource and sanitizeResourceForStorefront strip restricted fields when locked', () => {
    const paidRes = {
      id: 42,
      name: 'Secret Garage',
      visibility: 'paid',
      installGuide: 'Secret install steps',
      configGuide: 'Secret config',
      requirements: 'Secret reqs',
      documentationUrl: 'https://docs.example.com/private',
      supportUrl: 'https://support.example.com/private',
      officialAcquisitionUrl: 'https://cdn.example.com/secret.zip',
      githubRepo: 'https://github.com/org/private-repo',
      dependencySpecs: [{ name: 'oxmysql' }],
    };
    assert.equal(isOpenPublicResource(paidRes), false);
    const sanitized = sanitizeResourceForStorefront(paidRes, false);
    assert.equal(sanitized.accessLocked, true);
    assert.equal(sanitized.installGuide, '');
    assert.equal(sanitized.configGuide, '');
    assert.equal(sanitized.requirements, '');
    assert.equal(sanitized.documentationUrl, null);
    assert.equal(sanitized.supportUrl, null);
    assert.equal(sanitized.officialAcquisitionUrl, null);
    assert.equal(sanitized.githubRepo, null);
    assert.deepEqual(sanitized.dependencySpecs, []);
  });
});

describe('V1.1 Billing, Downgrade & Idempotency Contracts', () => {
  test('parseWhopPriceOverrideMinor enforces zero on free and bounds [50%, 200%] on paid plans', () => {
    const raw = JSON.stringify({ free: 500, creator: 1500, server: 100, business: 999999 });
    assert.equal(parseWhopPriceOverrideMinor(raw, 'free', 0).ok, false);
    assert.deepEqual(parseWhopPriceOverrideMinor(JSON.stringify({ free: 0 }), 'free', 0), { ok: true, value: 0 });
    assert.deepEqual(parseWhopPriceOverrideMinor(raw, 'creator', 1900), { ok: true, value: 1500 });
    // Out of bounds rejected when promo flag is false
    assert.equal(parseWhopPriceOverrideMinor(raw, 'server', 2900, { allowPromo: false }).ok, false);
    assert.equal(parseWhopPriceOverrideMinor(raw, 'business', 9900, { allowPromo: false }).ok, false);
    // Explicit promo override allows valid positive integer
    assert.deepEqual(parseWhopPriceOverrideMinor(raw, 'server', 2900, { allowPromo: true }), { ok: true, value: 100 });
  });

  test('evaluateCancelAtPeriodEndResponse fails closed unless confirmed true', () => {
    assert.equal(
      evaluateCancelAtPeriodEndResponse({ cancel_at_period_end: true }, null).cancelAtPeriodEnd,
      true
    );
    assert.equal(
      evaluateCancelAtPeriodEndResponse(
        { cancel_at_period_end: false },
        {
          ok: true,
          membershipId: 'mem_1',
          whopUserId: 'user_1',
          variantId: 'plan_1',
          status: 'active',
          cancelAtPeriodEnd: true,
          currentPeriodStart: null,
          currentPeriodEnd: null,
          manageUrl: null,
          metadata: {},
        }
      ).cancelAtPeriodEnd,
      true
    );
    assert.equal(
      evaluateCancelAtPeriodEndResponse(
        { cancel_at_period_end: false },
        {
          ok: true,
          membershipId: 'mem_1',
          whopUserId: 'user_1',
          variantId: 'plan_1',
          status: 'active',
          cancelAtPeriodEnd: false,
          currentPeriodStart: null,
          currentPeriodEnd: null,
          manageUrl: null,
          metadata: {},
        }
      ).ok,
      false
    );
    assert.equal(evaluateCancelAtPeriodEndResponse({}, null).ok, false);
  });

  test('evaluateIdempotencyReplay rejects mismatched workspace, metric, delta, actor, or payloadHash', () => {
    const base = {
      workspaceType: 'personal',
      workspaceId: 10,
      metric: 'community_members',
      delta: 1,
      actorUserId: 10,
      metadata: { payloadHash: 'abc123' },
    };
    assert.equal(
      evaluateIdempotencyReplay(base, {
        workspaceType: 'personal',
        workspaceId: 10,
        metric: 'community_members',
        delta: 1,
        actorUserId: 10,
        payloadHash: 'abc123',
      }).ok,
      true
    );
    assert.equal(
      evaluateIdempotencyReplay(base, {
        workspaceType: 'personal',
        workspaceId: 10,
        metric: 'community_members',
        delta: 2,
        actorUserId: 10,
        payloadHash: 'abc123',
      }).ok,
      false
    );
    assert.equal(
      evaluateIdempotencyReplay(base, {
        workspaceType: 'personal',
        workspaceId: 10,
        metric: 'community_members',
        delta: 1,
        actorUserId: 99,
        payloadHash: 'abc123',
      }).ok,
      false
    );
    assert.equal(
      evaluateIdempotencyReplay(base, {
        workspaceType: 'personal',
        workspaceId: 10,
        metric: 'community_members',
        delta: 1,
        actorUserId: 10,
        payloadHash: 'different_hash',
      }).ok,
      false
    );
  });
});

describe('V1.1 Clip Studio Gate & Dev Tool Honesty Contracts', () => {
  test('evaluateCreatorStudioAccess blocks pure Player on free plan and suspended accounts', () => {
    assert.equal(
      evaluateCreatorStudioAccess({ accountStatus: 'active', roles: ['Player'], effectivePlanId: 'free' }).allowed,
      false
    );
    assert.equal(
      evaluateCreatorStudioAccess({ accountStatus: 'suspended', roles: ['Creator'], effectivePlanId: 'business' })
        .allowed,
      false
    );
    assert.equal(
      evaluateCreatorStudioAccess({ accountStatus: 'active', roles: ['Creator'], effectivePlanId: 'free' }).allowed,
      true
    );
    assert.equal(
      evaluateCreatorStudioAccess({ accountStatus: 'active', roles: ['Player'], effectivePlanId: 'creator' }).allowed,
      true
    );
    assert.equal(
      evaluateCreatorStudioAccess({ accountStatus: 'active', roles: ['Player'], effectivePlanId: 'community' }).allowed,
      false
    );
  });

  test('SQD-042 preserves declared column types and SQD-100 never claims CERTIFIED from self-reported booleans', () => {
    const diffRes = runDeveloperTool({
      productId: 'SQD-042',
      input: 'CREATE TABLE t (id INT PRIMARY KEY, score BIGINT);',
      secondaryInput: 'CREATE TABLE t (id INT PRIMARY KEY, score BIGINT, payload JSON);',
    });
    assert.ok((diffRes.generatedOutput || '').includes('JSON'));
    assert.ok(!(diffRes.generatedOutput || '').includes('`payload` TEXT'));

    const qaRes = runDeveloperTool({
      productId: 'SQD-100',
      input: [
        'product: demo',
        'version: 1.0.0',
        'unit_tests_passed: true',
        'security_scan_passed: true',
        'lint_passed: true',
        'build_passed: true',
        'desktop_packaging_verified: true',
      ].join('\n'),
    });
    const out = qaRes.generatedOutput || '';
    assert.ok(out.includes('SELF_DECLARED_OK'));
    assert.ok(!out.includes('Full release certification granted'));
  });
});
