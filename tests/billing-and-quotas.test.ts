import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  PLAN_CATALOG,
  USER_TYPE_PLAN_MAPPING,
  evaluateWorkspaceBillingDedup,
  getPublicCatalogPayload,
  getRoleAwarePricingView,
  getRolePlanMapping,
  isWorkspaceScopeAllowedForPlan,
  resolvePlanById,
} from '../src/lib/billing/catalog.ts';
import {
  getPaymentProviderAdapter,
  parseDecimalMoneyToMinor,
  validateWhopVariantSpec,
} from '../src/lib/billing/provider.ts';
import {
  buildRenewalCycleKey,
  hasActiveEntitlementPeriod,
  transitionSubscriptionStatus,
  verifyWhopPaymentAgainstOrder,
} from '../src/lib/billing/integrity.ts';
import {
  consumeWithMutex,
  evaluateQuotaConsumption,
  isAutoTopUpEnabledV1,
} from '../src/lib/billing/quotas.ts';
import { evaluateResourceDownloadAccess } from '../src/lib/resource-access.ts';

function signStandardWebhook(secret: string, id: string, timestampSec: number, rawBody: string): string {
  // Whop's backend HMACs with the literal UTF-8 bytes of the `ws_...` secret (prefix included).
  const keyBytes = Buffer.from(secret, 'utf8');
  const toSign = `${id}.${timestampSec}.${rawBody}`;
  const sig = crypto.createHmac('sha256', keyBytes).update(toSign).digest('base64');
  return `v1,${sig}`;
}

test('WHOP-CAT-01: Catalog has EXACTLY 7 launch plans with exact USD minor-unit prices and no top-ups', () => {
  assert.equal(PLAN_CATALOG.length, 7);
  const expected: Record<string, number> = {
    free: 0,
    player_plus: 299,
    creator: 900,
    community: 1500,
    developer: 1900,
    server: 2900,
    business: 9900,
  };
  for (const plan of PLAN_CATALOG) {
    assert.equal(Number.isInteger(plan.monthlyPriceMinor), true);
    assert.equal(plan.currency, 'USD');
    assert.equal(plan.billingInterval, 'month');
    assert.equal(plan.monthlyPriceMinor, expected[plan.planId]);
    assert.equal(plan.quotasProvisional, true);
  }
  const pub = getPublicCatalogPayload();
  assert.equal(pub.planCount, 7);
  assert.equal(pub.paidSeatAddonsEnabled, false);
  assert.equal(pub.topupsEnabled, false);
  assert.equal(pub.autoTopupEnabled, false);
  assert.equal(isAutoTopUpEnabledV1(), false);
  assert.equal(resolvePlanById('enterprise_gold'), null);
});

test('WHOP-MAP-01: All 15 user types map accurately to the 7 plans and seat roles never pay separately', () => {
  assert.equal(USER_TYPE_PLAN_MAPPING.length, 15);
  assert.deepEqual(getRolePlanMapping('Player')?.allowedPlanIds, ['free', 'player_plus']);
  assert.equal(getRolePlanMapping('Server Owner')?.defaultPlanId, 'server');
  assert.equal(getRolePlanMapping('Server Staff')?.isSeatRole, true);
  assert.equal(getRolePlanMapping('Server Administrator')?.isSeatRole, true);
  assert.equal(getRolePlanMapping('Developer')?.defaultPlanId, 'developer');
  assert.equal(getRolePlanMapping('Developer Team Member')?.isSeatRole, true);
  assert.equal(getRolePlanMapping('Creator')?.defaultPlanId, 'creator');
  assert.equal(getRolePlanMapping('Streamer')?.defaultPlanId, 'creator');
  assert.equal(getRolePlanMapping('Community Owner')?.defaultPlanId, 'community');
  assert.equal(getRolePlanMapping('Community Moderator')?.isSeatRole, true);
  assert.equal(getRolePlanMapping('3D Artist')?.defaultPlanId, 'developer');
  assert.equal(getRolePlanMapping('Asset Team Member')?.isSeatRole, true);
  assert.equal(getRolePlanMapping('Managed Provider')?.defaultPlanId, 'business');
  assert.equal(getRolePlanMapping('Provider Support Agent')?.isSeatRole, true);
  assert.equal(getRolePlanMapping('Enterprise Organization Owner')?.defaultPlanId, 'business');

  // Invited seat member is blocked from duplicate billing
  const seatMember = evaluateWorkspaceBillingDedup({
    callerIsWorkspaceOwner: false,
    callerIsInvitedSeatMember: true,
    existingWorkspaceSubscription: { planId: 'server', status: 'active' },
    targetPlanId: 'server',
  });
  assert.equal(seatMember.allowed, false);
  assert.equal(seatMember.reason, 'covered_by_workspace_owner');

  // Same active plan in workspace is deduplicated
  const dup = evaluateWorkspaceBillingDedup({
    callerIsWorkspaceOwner: true,
    callerIsInvitedSeatMember: false,
    existingWorkspaceSubscription: { planId: 'developer', status: 'active' },
    targetPlanId: 'developer',
  });
  assert.equal(dup.allowed, false);
  assert.equal(dup.reason, 'already_active_same_plan');

  // Upgrade allowed
  const upg = evaluateWorkspaceBillingDedup({
    callerIsWorkspaceOwner: true,
    callerIsInvitedSeatMember: false,
    existingWorkspaceSubscription: { planId: 'developer', status: 'active' },
    targetPlanId: 'business',
  });
  assert.equal(upg.allowed, true);
  assert.equal(upg.orderType, 'upgrade');

  // Scope restriction: player_plus cannot be assigned to a server workspace
  const pp = resolvePlanById('player_plus')!;
  assert.equal(isWorkspaceScopeAllowedForPlan(pp, 'personal'), true);
  assert.equal(isWorkspaceScopeAllowedForPlan(pp, 'server'), false);
});

test('WHOP-ADAPTER-01: Whop adapter fails closed without credentials & parses decimal money without floats', async () => {
  assert.equal(parseDecimalMoneyToMinor('2.99', 2), 299);
  assert.equal(parseDecimalMoneyToMinor('19.00', 2), 1900);
  assert.equal(parseDecimalMoneyToMinor('99', 2), 9900);

  const keys = ['WHOP_API_KEY', 'WHOP_ACCOUNT_ID', 'WHOP_WEBHOOK_SECRET', 'WHOP_PLAN_ID_SERVER'];
  const saved: Record<string, string | undefined> = {};
  for (const k of keys) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  try {
    const adapter = getPaymentProviderAdapter();
    assert.equal(adapter.isConfigured('server'), false);
    const out = await adapter.createCheckout({
      orderRef: 'SQWHOP-TEST',
      planId: 'server',
      sidequestUserId: 1,
      workspaceType: 'server',
      workspaceId: 10,
      redirectUrl: 'https://example.com/billing?returned=1',
    });
    assert.equal(out.ok, false);
    assert.equal(out.blocked, true);
  } finally {
    for (const k of keys) {
      if (saved[k] !== undefined) process.env[k] = saved[k];
    }
  }
});

test('WHOP-WEBHOOK-01: unwrapWebhook accepts valid raw-body signature and blocks forged/tampered/stale webhooks', () => {
  const whopSecret = `ws_${crypto.randomBytes(24).toString('hex')}`;
  const prev = process.env.WHOP_WEBHOOK_SECRET;
  process.env.WHOP_WEBHOOK_SECRET = whopSecret;
  try {
    const adapter = getPaymentProviderAdapter();
    const rawBody = JSON.stringify({ type: 'payment.succeeded', data: { id: 'pay_test12345' } });
    const nowSec = Math.floor(Date.now() / 1000);
    const id = 'msg_test_001';
    const validSig = signStandardWebhook(whopSecret, id, nowSec, rawBody);

    const ok = adapter.verifyAndUnwrapWebhook(rawBody, {
      'webhook-id': id,
      'webhook-timestamp': String(nowSec),
      'webhook-signature': validSig,
    });
    assert.equal(ok.ok, true);

    // Forged signature
    const forged = adapter.verifyAndUnwrapWebhook(rawBody, {
      'webhook-id': id,
      'webhook-timestamp': String(nowSec),
      'webhook-signature': 'v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    });
    assert.equal(forged.ok, false);
    assert.equal(forged.status, 400);

    // Tampered body
    const tampered = adapter.verifyAndUnwrapWebhook(rawBody.replace('pay_test12345', 'pay_evil99999'), {
      'webhook-id': id,
      'webhook-timestamp': String(nowSec),
      'webhook-signature': validSig,
    });
    assert.equal(tampered.ok, false);

    // Stale replay timestamp (> 10 minutes old)
    const staleSec = nowSec - 900;
    const staleSig = signStandardWebhook(whopSecret, id, staleSec, rawBody);
    const stale = adapter.verifyAndUnwrapWebhook(rawBody, {
      'webhook-id': id,
      'webhook-timestamp': String(staleSec),
      'webhook-signature': staleSig,
    });
    assert.equal(stale.ok, false);
  } finally {
    if (prev !== undefined) process.env.WHOP_WEBHOOK_SECRET = prev;
    else delete process.env.WHOP_WEBHOOK_SECRET;
  }
});

test('WHOP-TAMPER-01: Blocks price, currency, plan, workspace, foreign ID, user mismatch, dup renewal, refund, dispute', () => {
  const baseOrder = {
    id: 1,
    orderRef: 'SQWHOP-100',
    ownerUserId: 7,
    workspaceType: 'server',
    workspaceId: 42,
    catalogPriceId: 'server',
    amountMinor: 2900,
    currency: 'USD',
    status: 'pending',
    providerPaymentRef: 'pay_valid12345',
    whopUserId: 'user_owner_7',
    expectedWhopPlanId: 'plan_server_whop',
  };
  const validPayment = {
    ok: true as const,
    paymentId: 'pay_valid12345',
    membershipId: 'mem_valid12345',
    whopUserId: 'user_owner_7',
    variantId: 'plan_server_whop',
    status: 'completed' as const,
    amountMinor: 2900,
    currency: 'USD',
    rawStatus: 'paid',
    rawSubstatus: 'succeeded',
    createdAt: '2026-12-01T10:00:00Z',
    paidAt: '2026-12-01T10:00:00Z',
    billingReason: 'subscription_create',
    metadata: { order_ref: 'SQWHOP-100', workspace_type: 'server', workspace_id: '42' },
  };

  assert.equal(verifyWhopPaymentAgainstOrder({ order: baseOrder, payment: validPayment }).shouldGrantEntitlement, true);
  assert.equal(verifyWhopPaymentAgainstOrder({ order: { ...baseOrder, status: 'succeeded' }, payment: validPayment }).shouldGrantEntitlement, false);
  assert.equal(verifyWhopPaymentAgainstOrder({ order: baseOrder, payment: { ...validPayment, amountMinor: 100 } }).nextOrderStatus, 'amount_mismatch');
  assert.equal(verifyWhopPaymentAgainstOrder({ order: baseOrder, payment: { ...validPayment, currency: 'EUR' } }).nextOrderStatus, 'currency_mismatch');
  assert.equal(verifyWhopPaymentAgainstOrder({ order: baseOrder, payment: { ...validPayment, variantId: 'plan_player_plus' } }).reason, 'variant_mismatch');
  assert.equal(verifyWhopPaymentAgainstOrder({ order: baseOrder, payment: { ...validPayment, metadata: { ...validPayment.metadata, workspace_id: '999' } } }).reason, 'workspace_mismatch');
  assert.equal(verifyWhopPaymentAgainstOrder({ order: baseOrder, payment: { ...validPayment, whopUserId: 'user_other_99' } }).reason, 'user_mismatch');
  assert.equal(verifyWhopPaymentAgainstOrder({ order: baseOrder, existingRefOwnerOrderId: 88, payment: validPayment }).reason, 'foreign_reference');
  assert.equal(verifyWhopPaymentAgainstOrder({ order: baseOrder, payment: { ...validPayment, status: 'failed' } }).nextSubscriptionStatus, 'past_due');
  assert.equal(verifyWhopPaymentAgainstOrder({ order: baseOrder, payment: { ...validPayment, status: 'canceled' } }).nextOrderStatus, 'canceled');
  assert.equal(verifyWhopPaymentAgainstOrder({ order: baseOrder, payment: { ...validPayment, status: 'refunded' } }).nextSubscriptionStatus, 'refunded');
  assert.equal(verifyWhopPaymentAgainstOrder({ order: baseOrder, payment: { ...validPayment, status: 'disputed' } }).nextSubscriptionStatus, 'disputed');

  // Idempotent renewal cycle key
  const k1 = buildRenewalCycleKey('mem_abc123', '2026-12-01T10:00:00Z');
  const k2 = buildRenewalCycleKey('mem_abc123', '2026-12-01T22:15:00Z');
  assert.equal(k1, k2);

  // Period-end cancellation keeps access until period end, then expires
  assert.equal(hasActiveEntitlementPeriod({ status: 'canceled', currentPeriodEnd: new Date(Date.now() + 86_400_000) }), true);
  assert.equal(hasActiveEntitlementPeriod({ status: 'canceled', currentPeriodEnd: new Date(Date.now() - 1000) }), false);
  assert.equal(hasActiveEntitlementPeriod({ status: 'expired', currentPeriodEnd: new Date(Date.now() + 86_400_000) }), false);
  assert.equal(transitionSubscriptionStatus('pending', 'active').ok, true);
  assert.equal(transitionSubscriptionStatus('expired', 'refunded').ok, false);
});

test('QUOTA-WHOP-01: Blocks negative deltas, expired entitlements, replays, and concurrent last-unit overshoot', async () => {
  // Negative delta rejected
  const neg = evaluateQuotaConsumption({ metric: 'tickets', limitValue: 5, usedValue: 2, alert80Sent: false, alert95Sent: false }, -3);
  assert.equal(neg.allowed, false);
  assert.equal(neg.httpStatus, 400);

  // Expired entitlement rejected
  const exp = evaluateQuotaConsumption({ metric: 'servers', limitValue: 5, usedValue: 1, alert80Sent: false, alert95Sent: false, subscriptionActive: false }, 1);
  assert.equal(exp.allowed, false);
  assert.equal(exp.httpStatus, 403);

  // 80% / 95% / 100% alerts
  assert.equal(evaluateQuotaConsumption({ metric: 'tickets', limitValue: 100, usedValue: 79, alert80Sent: false, alert95Sent: false }, 1).triggeredAlert, '80');
  assert.equal(evaluateQuotaConsumption({ metric: 'tickets', limitValue: 100, usedValue: 94, alert80Sent: true, alert95Sent: false }, 1).triggeredAlert, '95');
  assert.equal(evaluateQuotaConsumption({ metric: 'tickets', limitValue: 100, usedValue: 100, alert80Sent: true, alert95Sent: true }, 1).httpStatus, 402);

  // Concurrent race: two simultaneous requests consuming the LAST unit available
  const state = {
    balance: { metric: 'managed_ops' as const, limitValue: 1, usedValue: 0, alert80Sent: false, alert95Sent: false },
    seenOps: new Set<string>(),
  };
  const [r1, r2] = await Promise.all([
    consumeWithMutex(state, { operationId: 'op-race-1', delta: 1 }),
    consumeWithMutex(state, { operationId: 'op-race-2', delta: 1 }),
  ]);
  const allowedCount = [r1, r2].filter((r) => r.result.allowed).length;
  const blockedCount = [r1, r2].filter((r) => !r.result.allowed && r.result.httpStatus === 402).length;
  assert.equal(allowedCount, 1);
  assert.equal(blockedCount, 1);
  assert.equal(state.balance.usedValue, 1);

  // Replay of existing operationId never refunds or double-charges
  const replay = await consumeWithMutex(state, { operationId: 'op-race-1', delta: 1 });
  assert.equal(replay.idempotentReplay, true);
  assert.equal(state.balance.usedValue, 1);

  // 7-plan rank check for plan-gated resource downloads
  assert.equal(
    evaluateResourceDownloadAccess({
      resource: { id: 9, developerId: 10, organizationId: null, visibility: 'public', priceMinor: 0, planTierRequired: 'developer' },
      caller: { id: 20, roles: ['Creator'], accountStatus: 'active' },
      activePlanTier: 'creator',
    }).allowed,
    false
  );
  assert.equal(
    evaluateResourceDownloadAccess({
      resource: { id: 9, developerId: 10, organizationId: null, visibility: 'public', priceMinor: 0, planTierRequired: 'developer' },
      caller: { id: 20, roles: ['Developer'], accountStatus: 'active' },
      activePlanTier: 'developer',
    }).allowed,
    true
  );
});

test('WHOP-MIG-01: Migration 0012 enforces 7 plans only, primary workspace unique index, whop_user_id, positive delta', () => {
  const sql = fs.readFileSync('supabase/migrations/0012_whop_7_plans_billing.sql', 'utf8');
  assert.match(sql, /uq_billing_sub_workspace_primary/);
  assert.match(sql, /usage_ledger_delta_positive/);
  assert.match(sql, /whop_user_id/);
  assert.match(sql, /'free', 'player_plus', 'creator', 'community', 'developer', 'server', 'business'/);
  assert.match(sql, /SET DEFAULT 'whop'/);
});

test('WHOP-ROLE-VIEW-01: Strict role-aware pricing across all 15 personas (no dumping all 7 plans, zero checkout for seat roles)', () => {
  // 1. Player -> Free + Player Plus only
  const player = getRoleAwarePricingView({
    roles: ['Player'],
    workspaceScope: 'personal',
    isWorkspaceOwner: true,
    isSeatMember: false,
  });
  assert.equal(player.mode, 'personal');
  assert.deepEqual(player.allowedPlanIds, ['free', 'player_plus']);
  assert.equal(player.canCheckout, true);

  // 2. Server Owner -> Free + Server only
  const srvOwner = getRoleAwarePricingView({
    roles: ['Server Owner'],
    workspaceScope: 'server',
    workspaceName: 'Atlas RP',
    isWorkspaceOwner: true,
    isSeatMember: false,
  });
  assert.equal(srvOwner.mode, 'owner');
  assert.deepEqual(srvOwner.allowedPlanIds, ['free', 'server']);

  // 3 & 4. Server Staff / Server Administrator -> included seat, NO checkout button
  for (const seatRole of ['Server Staff', 'Server Administrator']) {
    const view = getRoleAwarePricingView({
      roles: [seatRole],
      workspaceScope: 'server',
      workspaceName: 'Atlas RP',
      isWorkspaceOwner: false,
      isSeatMember: true,
      workspaceActivePlanId: 'server',
    });
    assert.equal(view.mode, 'included_seat');
    assert.equal(view.canCheckout, false);
    assert.deepEqual(view.visiblePlans, []);
    assert.match(view.seatMessage || '', /Server/i);
  }

  // 5 & 11. Developer / 3D Artist -> Free + Developer only
  for (const devRole of ['Developer', '3D Artist']) {
    const view = getRoleAwarePricingView({
      roles: [devRole],
      workspaceScope: 'organization',
      workspaceName: 'Studio X',
      isWorkspaceOwner: true,
      isSeatMember: false,
    });
    assert.deepEqual(view.allowedPlanIds, ['free', 'developer']);
  }

  // 6 & 12. Developer Team Member / Asset Team Member -> included seat, NO checkout button
  for (const seatRole of ['Developer Team Member', 'Asset Team Member']) {
    const view = getRoleAwarePricingView({
      roles: [seatRole],
      workspaceScope: 'organization',
      workspaceName: 'Studio X',
      isWorkspaceOwner: false,
      isSeatMember: true,
      workspaceActivePlanId: 'developer',
    });
    assert.equal(view.mode, 'included_seat');
    assert.equal(view.canCheckout, false);
    assert.deepEqual(view.visiblePlans, []);
  }

  // 7 & 8. Creator / Streamer -> Free + Creator only
  for (const cRole of ['Creator', 'Streamer']) {
    const view = getRoleAwarePricingView({
      roles: [cRole],
      workspaceScope: 'personal',
      isWorkspaceOwner: true,
      isSeatMember: false,
    });
    assert.deepEqual(view.allowedPlanIds, ['free', 'creator']);
  }

  // 9. Community Owner -> Free + Community only
  const commOwner = getRoleAwarePricingView({
    roles: ['Community Owner'],
    workspaceScope: 'community',
    workspaceName: 'Qbox Hub',
    isWorkspaceOwner: true,
    isSeatMember: false,
  });
  assert.deepEqual(commOwner.allowedPlanIds, ['free', 'community']);

  // 10. Community Moderator -> included seat, NO checkout button
  const commMod = getRoleAwarePricingView({
    roles: ['Community Moderator'],
    workspaceScope: 'community',
    workspaceName: 'Qbox Hub',
    isWorkspaceOwner: false,
    isSeatMember: true,
    workspaceActivePlanId: 'community',
  });
  assert.equal(commMod.mode, 'included_seat');
  assert.equal(commMod.canCheckout, false);
  assert.deepEqual(commMod.visiblePlans, []);

  // 13 & 15. Managed Provider / Enterprise Organization Owner -> Free + Business only
  for (const bRole of ['Managed Provider', 'Enterprise Organization Owner']) {
    const view = getRoleAwarePricingView({
      roles: [bRole],
      workspaceScope: 'organization',
      workspaceName: 'Enterprise Org',
      isWorkspaceOwner: true,
      isSeatMember: false,
    });
    assert.deepEqual(view.allowedPlanIds, ['free', 'business']);
  }

  // 14. Provider Support Agent -> included seat, NO checkout button
  const supAgent = getRoleAwarePricingView({
    roles: ['Provider Support Agent'],
    workspaceScope: 'organization',
    workspaceName: 'Enterprise Org',
    isWorkspaceOwner: false,
    isSeatMember: true,
    workspaceActivePlanId: 'business',
  });
  assert.equal(supAgent.mode, 'included_seat');
  assert.equal(supAgent.canCheckout, false);
  assert.deepEqual(supAgent.visiblePlans, []);

  // Multi-role coexistence: Player + Server Owner sees Player Plus on personal scope and Server on server scope
  const multiPersonal = getRoleAwarePricingView({
    roles: ['Player', 'Server Owner'],
    workspaceScope: 'personal',
    isWorkspaceOwner: true,
    isSeatMember: false,
  });
  assert.deepEqual(multiPersonal.allowedPlanIds, ['free', 'player_plus']);
  const multiServer = getRoleAwarePricingView({
    roles: ['Player', 'Server Owner'],
    workspaceScope: 'server',
    isWorkspaceOwner: true,
    isSeatMember: false,
  });
  assert.deepEqual(multiServer.allowedPlanIds, ['free', 'server']);

  // Seat-only user on Personal Account sees included-seat notice + optional Player Plus (no forced Server purchase)
  const seatPersonal = getRoleAwarePricingView({
    roles: ['Server Staff'],
    workspaceScope: 'personal',
    isWorkspaceOwner: true,
    isSeatMember: false,
  });
  assert.equal(seatPersonal.mode, 'included_seat');
  assert.deepEqual(seatPersonal.allowedPlanIds, ['free', 'player_plus']);
});

test('WHOP-SINGLE-PROD-01: Single Whop product variant validator rejects foreign products, wrong prices, wrong intervals, and missing IDs', () => {
  const valid = validateWhopVariantSpec({
    planId: 'developer',
    expectedProductId: 'prod_single_123',
    expectedPriceMinor: 1900,
    isFree: false,
    variant: {
      id: 'plan_dev_123',
      productId: 'prod_single_123',
      billingType: 'renewal',
      billingPeriodDays: 30,
      renewalPrice: 19,
      initialPrice: 19,
      currency: 'usd',
    },
  });
  assert.equal(valid.ok, true);

  const foreignProd = validateWhopVariantSpec({
    planId: 'developer',
    expectedProductId: 'prod_single_123',
    expectedPriceMinor: 1900,
    isFree: false,
    variant: {
      id: 'plan_dev_123',
      productId: 'prod_other_999',
      billingType: 'renewal',
      billingPeriodDays: 30,
      renewalPrice: 19,
      initialPrice: 19,
      currency: 'usd',
    },
  });
  assert.equal(foreignProd.ok, false);

  const wrongPrice = validateWhopVariantSpec({
    planId: 'player_plus',
    expectedProductId: 'prod_single_123',
    expectedPriceMinor: 299,
    isFree: false,
    variant: {
      id: 'plan_pp_123',
      productId: 'prod_single_123',
      billingType: 'renewal',
      billingPeriodDays: 30,
      renewalPrice: 4.99,
      initialPrice: 4.99,
      currency: 'usd',
    },
  });
  assert.equal(wrongPrice.ok, false);

  const wrongInterval = validateWhopVariantSpec({
    planId: 'creator',
    expectedProductId: 'prod_single_123',
    expectedPriceMinor: 900,
    isFree: false,
    variant: {
      id: 'plan_cr_123',
      productId: 'prod_single_123',
      billingType: 'renewal',
      billingPeriodDays: 365,
      renewalPrice: 9,
      initialPrice: 9,
      currency: 'usd',
    },
  });
  assert.equal(wrongInterval.ok, false);

  const adapter = getPaymentProviderAdapter();
  assert.ok(adapter.getMissingPlanMappings({ includeFree: true }).includes('WHOP_PLAN_ID_FREE'));
  assert.equal(adapter.getMissingPlanMappings({ includeFree: false }).includes('WHOP_PLAN_ID_FREE'), false);
  assert.equal(adapter.getMissingPlanMappings().includes('WHOP_PLAN_ID_FREE'), false);
  assert.ok(adapter.getMissingConfigVars().includes('WHOP_PRODUCT_ID'));
});
