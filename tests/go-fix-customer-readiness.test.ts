import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hasOrgPermission } from '@/src/lib/rbac';
import {
  evaluateWorkspaceBillingDedup,
  validateWhopPricesJsonEnv,
} from '@/src/lib/billing/catalog';
import { verifyWhopPaymentAgainstOrder } from '@/src/lib/billing/integrity';
import { getPaymentProviderAdapter } from '@/src/lib/billing/provider';
import { isDisallowedIpOrHostname, safePinnedFetch } from '@/src/lib/validation';
import { resolveResourceVisibilityAndAccess } from '@/src/lib/resource-access-scope';
import { ALL_TOOL_RUNNERS, runDeveloperTool } from '@/src/lib/dev-products/engine/index';

const ROOT = process.cwd();
const readSource = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

describe('GO FIX — Category C: RBAC & Multi-Tenant Isolation', () => {
  it('C1: read-only/member org roles are denied write & secret actions even with stray permissions', () => {
    for (const roRole of ['viewer', 'readonly', 'read_only', 'guest', 'member']) {
      assert.equal(hasOrgPermission(roRole, [], 'manage_servers'), false);
      assert.equal(hasOrgPermission(roRole, [], 'manage_resources'), false);
      assert.equal(hasOrgPermission(roRole, [], 'manage_clients'), false);
      assert.equal(hasOrgPermission(roRole, [], 'manage_team'), false);
      assert.equal(hasOrgPermission(roRole, [], 'view_secrets'), false);
      assert.equal(hasOrgPermission(roRole, ['manage_issues'], 'manage_issues'), false);
      assert.equal(hasOrgPermission(roRole, []), false);
    }
  });

  it('C1: specialized org roles are strictly scoped to their actions', () => {
    assert.equal(hasOrgPermission('Server Staff', [], 'manage_issues'), true);
    assert.equal(hasOrgPermission('Server Staff', [], 'manage_servers'), false);
    assert.equal(hasOrgPermission('Server Staff', [], 'view_secrets'), false);
    // Explicit permission array grants on non-readonly roles work for the granted action only
    assert.equal(hasOrgPermission('Server Staff', ['manage_servers'], 'manage_servers'), true);
    assert.equal(hasOrgPermission('Server Staff', ['manage_servers'], 'view_secrets'), false);

    assert.equal(hasOrgPermission('Asset Team Member', [], 'manage_assets'), true);
    assert.equal(hasOrgPermission('Asset Team Member', [], 'manage_servers'), false);
    assert.equal(hasOrgPermission('Asset Team Member', [], 'manage_clients'), false);

    assert.equal(hasOrgPermission('Provider Support Agent', [], 'manage_clients'), false);
    assert.equal(hasOrgPermission('Provider Support Agent', [], 'view_secrets'), false);
  });

  it('C1: owner/admin hold full org permissions', () => {
    assert.equal(hasOrgPermission('owner', [], 'manage_org'), true);
    assert.equal(hasOrgPermission('owner', [], 'view_secrets'), true);
    assert.equal(hasOrgPermission('admin', [], 'manage_clients'), true);
    assert.equal(hasOrgPermission('manager', [], 'view_secrets'), false);
    assert.equal(hasOrgPermission('manager', ['view_secrets'], 'view_secrets'), true);
  });

  it('C2: bootstrap strips server ingestKey and gates agentWebhookUrl behind secretReadableClientIds (contract)', () => {
    const src = readSource('app/api/bootstrap/route.ts');
    assert.ok(src.includes('accessScope.accessibleServerIds'));
    assert.ok(src.includes('ingestKey: undefined'));
    assert.ok(src.includes('accessScope.secretReadableClientIds'));
  });

  it('C4: migration 0020 tightens community_events_read RLS policy (contract)', () => {
    const sql = readSource('supabase/migrations/0020_go_fix_hardening.sql');
    assert.ok(sql.includes('DROP POLICY IF EXISTS community_events_read ON public.community_events;'));
    assert.ok(sql.includes('community_members'));
    assert.ok(sql.includes("LOWER(COALESCE(c.visibility, 'public')) = 'public'"));
    assert.ok(sql.includes('public.is_sq_staff()'));
  });
});

describe('GO FIX — Category A: Billing Integrity, Catalog, and Refunds', () => {
  const baseOrder = {
    id: 10,
    orderRef: 'sq_ord_100',
    ownerUserId: 7,
    workspaceType: 'server',
    workspaceId: 42,
    catalogPriceId: 'server',
    amountMinor: 2900,
    currency: 'USD',
    status: 'pending',
    providerPaymentRef: null,
    expectedWhopPlanId: 'plan_srv_001',
    expectedWhopProductId: 'prod_sq_001',
    originalOrderRef: null,
    isRenewal: false,
    entitlementFulfilled: false,
  };

  const basePayment = {
    ok: true as const,
    paymentId: 'pay_valid_12345',
    membershipId: 'mem_12345',
    whopUserId: 'usr_whop_7',
    variantId: 'plan_srv_001',
    productId: 'prod_sq_001',
    status: 'completed' as const,
    amountMinor: 2900,
    currency: 'USD',
    rawStatus: 'paid',
    rawSubstatus: 'succeeded',
    createdAt: null,
    paidAt: new Date().toISOString(),
    billingReason: 'subscription_create',
    metadata: {
      order_ref: 'sq_ord_100',
      workspace_type: 'server',
      workspace_id: 42,
    },
  };

  it('A1: fails closed when payment is missing variantId while expectedWhopPlanId is set', () => {
    const out = verifyWhopPaymentAgainstOrder({
      order: baseOrder,
      payment: { ...basePayment, variantId: null },
    });
    assert.equal(out.accepted, false);
    assert.equal(out.shouldGrantEntitlement, false);
    assert.equal(out.reason, 'variant_mismatch');
  });

  it('A7: rejects mismatched Whop productId', () => {
    const out = verifyWhopPaymentAgainstOrder({
      order: baseOrder,
      payment: { ...basePayment, productId: 'prod_other_999' },
    });
    assert.equal(out.accepted, false);
    assert.equal(out.shouldGrantEntitlement, false);
    assert.equal(out.reason, 'product_mismatch');
  });

  it('A3: allows originalOrderRef ONLY on renewals and blocks foreign order_ref otherwise', () => {
    const renewalOut = verifyWhopPaymentAgainstOrder({
      order: {
        ...baseOrder,
        orderRef: 'sq_ren_200',
        originalOrderRef: 'sq_ord_100',
        isRenewal: true,
      },
      payment: {
        ...basePayment,
        paymentId: 'pay_ren_200',
        metadata: { ...basePayment.metadata, order_ref: 'sq_ord_100' },
      },
    });
    assert.equal(renewalOut.accepted, true);
    assert.equal(renewalOut.shouldGrantEntitlement, true);

    const nonRenewalOut = verifyWhopPaymentAgainstOrder({
      order: {
        ...baseOrder,
        orderRef: 'sq_ord_200',
        originalOrderRef: 'sq_ord_100',
        isRenewal: false,
      },
      payment: {
        ...basePayment,
        paymentId: 'pay_nonren_200',
        metadata: { ...basePayment.metadata, order_ref: 'sq_ord_100' },
      },
    });
    assert.equal(nonRenewalOut.accepted, false);
    assert.equal(nonRenewalOut.reason, 'order_ref_mismatch');
  });

  it('A8/A9: recovers succeeded order with unfulfilled entitlement, deduplicates when fulfilled', () => {
    const recovery = verifyWhopPaymentAgainstOrder({
      order: {
        ...baseOrder,
        status: 'succeeded',
        providerPaymentRef: 'pay_valid_12345',
        entitlementFulfilled: false,
      },
      payment: basePayment,
    });
    assert.equal(recovery.accepted, true);
    assert.equal(recovery.shouldGrantEntitlement, true);

    const duplicate = verifyWhopPaymentAgainstOrder({
      order: {
        ...baseOrder,
        status: 'succeeded',
        providerPaymentRef: 'pay_valid_12345',
        entitlementFulfilled: true,
      },
      payment: basePayment,
    });
    assert.equal(duplicate.accepted, true);
    assert.equal(duplicate.shouldGrantEntitlement, false);
    assert.equal(duplicate.reason, 'duplicate_already_succeeded');
  });

  it('A4: validateWhopPricesJsonEnv rejects malformed JSON, unknown planId, non-zero free override, and out-of-bounds price', () => {
    assert.equal(validateWhopPricesJsonEnv('').ok, true);
    assert.equal(validateWhopPricesJsonEnv('{bad json').ok, false);
    assert.equal(validateWhopPricesJsonEnv('[]').ok, false);
    assert.equal(validateWhopPricesJsonEnv('{"unknown_plan":1000}').ok, false);
    assert.equal(validateWhopPricesJsonEnv('{"free":500}').ok, false);
    assert.equal(validateWhopPricesJsonEnv('{"server":1}').ok, false);
    assert.equal(validateWhopPricesJsonEnv('{"server":2900}').ok, true);
  });

  it('A5: evaluateWorkspaceBillingDedup classifies changeKind accurately', () => {
    assert.equal(
      evaluateWorkspaceBillingDedup({
        callerIsWorkspaceOwner: true,
        callerIsInvitedSeatMember: false,
        targetPlanId: 'server',
        existingWorkspaceSubscription: null,
      }).changeKind,
      'new'
    );

    assert.equal(
      evaluateWorkspaceBillingDedup({
        callerIsWorkspaceOwner: true,
        callerIsInvitedSeatMember: false,
        targetPlanId: 'server',
        existingWorkspaceSubscription: { planId: 'server', status: 'active' },
      }).changeKind,
      'same_plan'
    );

    assert.equal(
      evaluateWorkspaceBillingDedup({
        callerIsWorkspaceOwner: true,
        callerIsInvitedSeatMember: false,
        targetPlanId: 'business',
        existingWorkspaceSubscription: { planId: 'server', status: 'active' },
      }).changeKind,
      'upgrade'
    );

    assert.equal(
      evaluateWorkspaceBillingDedup({
        callerIsWorkspaceOwner: true,
        callerIsInvitedSeatMember: false,
        targetPlanId: 'community',
        existingWorkspaceSubscription: { planId: 'server', status: 'active' },
      }).changeKind,
      'downgrade'
    );

    assert.equal(
      evaluateWorkspaceBillingDedup({
        callerIsWorkspaceOwner: false,
        callerIsInvitedSeatMember: true,
        targetPlanId: 'server',
        existingWorkspaceSubscription: null,
      }).changeKind,
      'blocked'
    );
  });

  it('A10: WhopPaymentAdapter honestly reports supportsProgrammaticRefund = false', () => {
    assert.equal(getPaymentProviderAdapter().supportsProgrammaticRefund, false);
  });
});

describe('GO FIX — Categories B, D, E, F, G Contracts', () => {
  it('F2: isDisallowedIpOrHostname blocks private, loopback, metadata, octal, integer, hex, and IPv4-mapped IPv6', () => {
    const blocked = [
      'localhost',
      '127.0.0.1',
      '0177.0.0.1',
      '10.0.0.1',
      '192.168.1.1',
      '172.16.0.1',
      '169.254.169.254',
      '100.64.0.1',
      '2130706433',
      '0x7f000001',
      '::1',
      '::ffff:127.0.0.1',
      'fe80::1',
      'fc00::1',
    ];
    for (const host of blocked) {
      assert.equal(isDisallowedIpOrHostname(host), true, `Expected blocked: ${host}`);
    }
    assert.equal(isDisallowedIpOrHostname('93.184.216.34'), false);
  });

  it('B2/B3/B4: license run verifies active device row, reset locks inside transaction, UI checks res.ok (contract)', () => {
    const runSrc = readSource('app/api/dev-products/run/route.ts');
    assert.ok(runSrc.includes('JOIN public.dev_product_devices d ON d.license_id = l.id'));
    assert.ok(runSrc.includes('d.device_hash = ${tokenClaims.deviceHash}'));
    assert.ok(runSrc.includes('d.is_active = TRUE'));

    const resetSrc = readSource('app/api/dev-products/devices/reset/route.ts');
    assert.ok(resetSrc.includes('db.transaction('));
    assert.ok(resetSrc.includes('FOR UPDATE'));

    const uiSrc = readSource('src/components/fivem-studio/FiveMStudioView.tsx');
    assert.ok(uiSrc.includes('if (!res.ok)'));
    assert.ok(uiSrc.includes('setDeviceResetFeedback'));
  });

  it('D1/D2/D3: OBS overlay hides unverified submissions & private events, pairing is transactional (contract)', () => {
    const obsData = readSource('src/lib/obs-overlay-data.ts');
    assert.ok(obsData.includes('publicCommunityIds'));
    assert.ok(obsData.includes('locationOrLink: null'));

    const pairSrc = readSource('app/api/integrations/obs/pair/route.ts');
    assert.ok(pairSrc.includes('db.transaction('));
  });

  it('E1/E3/E5: OAuth callback requires cookieNonce & DB nonce helper; privacy consent fails closed & revokes tokens (contract)', () => {
    const cbSrc = readSource('app/auth/[provider]/callback/route.ts');
    assert.ok(cbSrc.includes('if (!cookieNonce || !verifyOAuthNonceMatch(state.nonce, cookieNonce))'));
    assert.ok(cbSrc.includes('consumeOAuthNonceOnceDb(state.nonce)'));

    const ytCbSrc = readSource('app/auth/youtube/callback/route.ts');
    assert.ok(ytCbSrc.includes('if (!cookieNonce || !verifyOAuthNonceMatch(state.nonce, cookieNonce))'));
    assert.ok(ytCbSrc.includes('consumeOAuthNonceOnceDb(state.nonce)'));

    const oauthSrc = readSource('src/lib/oauth.ts');
    assert.ok(oauthSrc.includes('INSERT INTO public.oauth_nonces'));

    const privacySrc = readSource('app/api/privacy/route.ts');
    assert.ok(privacySrc.includes('.insert(auditLogs)'));
    assert.ok(privacySrc.includes('revokeOAuthProviderToken('));
    assert.ok(privacySrc.includes('localDeleted: true'));
    assert.ok(privacySrc.includes('remoteRevoked'));
  });

  it('F1/G2: SSRF check runs before managed_ops quota; health live/ready endpoints exist (contract)', () => {
    const ecoSrc = readSource('app/api/ecosystem/route.ts');
    const ssrfIdx = ecoSrc.indexOf('await resolveAndVerifyExternalUrl(client.agentWebhookUrl, 400)');
    const quotaIdx = ecoSrc.indexOf("metric: 'managed_ops'");
    assert.ok(ssrfIdx > -1);
    assert.ok(quotaIdx > -1);
    assert.ok(ssrfIdx < quotaIdx);

    const healthSrc = readSource('app/api/health/route.ts');
    assert.ok(healthSrc.includes('validateWhopPricesJsonEnv()'));
    assert.ok(healthSrc.includes('whopPricesJsonValid'));
    assert.equal(fs.existsSync(path.join(ROOT, 'app/api/health/live/route.ts')), true);
    assert.equal(fs.existsSync(path.join(ROOT, 'app/api/health/ready/route.ts')), true);
  });
});

describe('GO FIX — Deep Hardening Batch 1–3 Verification', () => {
  it('B5: executes ALL 100 developer tools cleanly with non-empty output and unique IDs', () => {
    assert.equal(ALL_TOOL_RUNNERS.length, 100, `Expected 100 dev tools, got ${ALL_TOOL_RUNNERS.length}`);
    const seenIds = new Set<string>();
    const seenSlugs = new Set<string>();
    for (const runner of ALL_TOOL_RUNNERS) {
      assert.equal(seenIds.has(runner.productId), false, `Duplicate productId: ${runner.productId}`);
      assert.equal(seenSlugs.has(runner.slug), false, `Duplicate slug: ${runner.slug}`);
      seenIds.add(runner.productId);
      seenSlugs.add(runner.slug);

      const res = runDeveloperTool({
        productId: runner.productId,
        input: runner.sampleInput,
        secondaryInput: runner.sampleSecondaryInput,
      });
      assert.equal(res.ok, true, `Tool ${runner.productId} failed`);
      assert.equal(res.productId, runner.productId);
      assert.ok(typeof res.summary === 'string' && res.summary.trim().length > 0, `Empty summary for ${runner.productId}`);
    }
  });

  it('C3: org viewer/readonly member (in orgIds only, not managerOrgIds) is denied private/paid org resources', () => {
    const privateOrgRes = {
      id: 101,
      developerId: 999,
      organizationId: 50,
      visibility: 'private',
      requiresEntitlement: false,
      priceMinor: 0,
      planTierRequired: null,
    };
    const paidOrgRes = {
      id: 102,
      developerId: 999,
      organizationId: 50,
      visibility: 'paid',
      requiresEntitlement: true,
      priceMinor: 2500,
      planTierRequired: null,
    };

    const viewerResult = resolveResourceVisibilityAndAccess([privateOrgRes, paidOrgRes], {
      caller: { id: 10, roles: ['Player'], accountStatus: 'active' },
      orgIds: new Set([50]),
      managerOrgIds: new Set(),
      activePlanTier: null,
      entitlementsByResourceId: new Map(),
    });
    assert.equal(viewerResult.accessibleResourceIds.has(101), false);
    assert.equal(viewerResult.visibleResourceIds.has(101), false);
    assert.equal(viewerResult.accessibleResourceIds.has(102), false);

    const managerResult = resolveResourceVisibilityAndAccess([privateOrgRes, paidOrgRes], {
      caller: { id: 11, roles: ['Developer'], accountStatus: 'active' },
      orgIds: new Set([50]),
      managerOrgIds: new Set([50]),
      activePlanTier: null,
      entitlementsByResourceId: new Map(),
    });
    assert.equal(managerResult.accessibleResourceIds.has(101), true);
    assert.equal(managerResult.accessibleResourceIds.has(102), true);

    const dlSrc = readSource('app/api/resources/download/[releaseId]/route.ts');
    assert.ok(dlSrc.includes("canUserActInOrg(caller.id, parentRes.organizationId, 'manage_resources')"));
  });

  it('A2/A5/A6/A9/A11/A14: deep billing migration 0021, atomic lease, idempotency, reconcile, and upgrade request', () => {
    const mig0020 = readSource('supabase/migrations/0020_go_fix_hardening.sql');
    assert.ok(mig0020.includes('creator_id = public.current_sq_user_id()'));
    assert.ok(!mig0020.includes('created_by_user_id'));

    const mig = readSource('supabase/migrations/0021_go_fix_deep_hardening.sql');
    assert.ok(mig.includes('attempt_count'));
    assert.ok(mig.includes('lease_owner'));
    assert.ok(mig.includes('uq_billing_orders_idempotency_key'));
    assert.ok(mig.includes('uq_billing_orders_one_pending_ws'));
    assert.ok(mig.includes('billing_membership_cancellations'));
    assert.ok(mig.includes('workspace_upgrade_requests'));
    assert.ok(mig.includes('encrypted_key_once'));
    assert.ok(mig.includes('account_deletion_jobs'));

    const billingSrc = readSource('app/api/billing/route.ts');
    assert.ok(billingSrc.includes('idempotencyKey'));
    assert.ok(billingSrc.includes('verifyPlanVariantSnapshot(') || billingSrc.includes('verifyPlanVariantPrice('));

    const webhookSrc = readSource('app/api/billing/webhook/whop/route.ts');
    assert.ok(webhookSrc.includes('billingMembershipCancellations'));
    assert.ok(webhookSrc.includes('entitlement_pending'));
    assert.ok(webhookSrc.includes('encryptedKeyOnce'));

    assert.equal(fs.existsSync(path.join(ROOT, 'app/api/billing/reconcile/route.ts')), true);
    assert.equal(fs.existsSync(path.join(ROOT, 'app/api/billing/upgrade-request/route.ts')), true);

    const modalSrc = readSource('src/components/UpgradeModal.tsx');
    assert.ok(modalSrc.includes('/api/billing/upgrade-request'));
  });

  it('B1: one-time reveal and rotate endpoints exist with FOR UPDATE locking and device revocation', () => {
    const revealSrc = readSource('app/api/dev-products/licenses/reveal/route.ts');
    assert.ok(revealSrc.includes('FOR UPDATE'));
    assert.ok(revealSrc.includes('decryptSecret('));
    assert.ok(revealSrc.includes('encrypted_key_once = NULL'));

    const rotateSrc = readSource('app/api/dev-products/licenses/rotate/route.ts');
    assert.ok(rotateSrc.includes('FOR UPDATE'));
    assert.ok(rotateSrc.includes('UPDATE public.dev_product_devices'));
    assert.ok(rotateSrc.includes('is_active = FALSE'));

    const purchasesSrc = readSource('app/api/dev-products/purchases/route.ts');
    assert.ok(purchasesSrc.includes('has_pending_key_reveal'));
    assert.ok(!purchasesSrc.includes('SELECT encrypted_key_once,'));

    const studioSrc = readSource('src/components/fivem-studio/FiveMStudioView.tsx');
    assert.ok(studioSrc.includes('/api/dev-products/licenses/reveal'));
    assert.ok(studioSrc.includes('/api/dev-products/licenses/rotate'));
  });

  it('E2/E3/E4: DELETE /api/me runs preflight + Whop cancel + DB cleanup BEFORE Supabase Auth deletion; policy_consents primary', () => {
    const meSrc = readSource('app/api/me/route.ts');
    const delStart = meSrc.indexOf('export async function DELETE(');
    assert.ok(delStart > -1);
    const delBody = meSrc.slice(delStart);
    const ownershipIdx = delBody.indexOf('owned_workspaces_exist');
    const cancelIdx = delBody.indexOf('cancelMembershipAtPeriodEnd');
    const dbTxIdx = delBody.indexOf('await db.transaction(async (tx) => {');
    const authDelIdx = delBody.indexOf('sbAdmin.auth.admin.deleteUser(user.supabaseUserId)');
    assert.ok(ownershipIdx > -1 && cancelIdx > ownershipIdx && dbTxIdx > cancelIdx && authDelIdx > dbTxIdx);
    assert.ok(meSrc.includes('loginSecurityAlertsEnabled'));

    const privacySrc = readSource('app/api/privacy/route.ts');
    assert.ok(privacySrc.includes('policyConsents'));
    assert.ok(privacySrc.includes("pgCode !== '42P01'"));
  });

  it('F2: safePinnedFetch rejects internal/local URLs and ecosystem uses it', async () => {
    await assert.rejects(() => safePinnedFetch('http://127.0.0.1:3000/internal'));
    await assert.rejects(() => safePinnedFetch('http://169.254.169.254/latest/meta-data/'));
    await assert.rejects(() => safePinnedFetch('http://0177.0.0.1/'));

    const ecoSrc = readSource('app/api/ecosystem/route.ts');
    assert.ok(ecoSrc.includes('safePinnedFetch(safeTargetUrl,'));
  });

  it('G1/G2/G3: package test scripts, health dependencies matrix, and bounded bootstrap queries', () => {
    const pkg = JSON.parse(readSource('package.json')) as { scripts?: Record<string, string> };
    assert.ok(pkg.scripts?.['test:ts']);
    assert.ok(pkg.scripts?.['test:node']);
    assert.ok(pkg.scripts?.['test:packages']);
    assert.ok(pkg.scripts?.['test:python']);
    assert.ok(pkg.scripts?.['test:all']);

    assert.equal(fs.existsSync(path.join(ROOT, 'app/api/health/dependencies/route.ts')), true);
    const healthSrc = readSource('app/api/health/route.ts');
    assert.ok(healthSrc.includes('devBundleSummary'));
    assert.ok(healthSrc.includes('devBundleSummary.whopMapped > 0'));

    const bootSrc = readSource('app/api/bootstrap/route.ts');
    assert.ok(bootSrc.includes('from(organizationMembers).limit(1000)'));
    assert.ok(bootSrc.includes('from(tickets).orderBy(desc(tickets.createdAt)).limit(150)'));
  });
});
