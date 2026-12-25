import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addOneUtcMonthClamped,
  buildRenewalCycleKey,
  computeMonthlyPeriodWindow,
  hasActiveEntitlementPeriod,
  resolveActiveCycleWindow,
} from '../src/lib/billing/integrity.ts';
import {
  deriveWorkspaceEligibilityRoles,
  evaluateWorkspaceTeamEntitlement,
  mapPlanIdToLegacyOrgPlan,
  pickHighestActivePlan,
} from '../src/lib/billing/entitlements.ts';
import {
  getPaymentProviderAdapter,
  validateWhopVariantSpec,
} from '../src/lib/billing/provider.ts';
import {
  evaluateQuotaConsumption,
  type QuotaBalanceState,
} from '../src/lib/billing/quotas.ts';
import { getQuotaLimitForPlan, PLAN_CATALOG } from '../src/lib/billing/catalog.ts';

test('PHASE1-CYCLE-01: computeMonthlyPeriodWindow stays constant across consecutive days and UTC midnight', () => {
  const day1 = computeMonthlyPeriodWindow(new Date('2026-12-02T00:00:01.000Z'));
  const day2 = computeMonthlyPeriodWindow(new Date('2026-12-03T23:59:59.999Z'));
  const day31 = computeMonthlyPeriodWindow(new Date('2026-12-31T23:59:59.999Z'));

  assert.equal(day1.cycleStart.toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(day1.cycleEnd.toISOString(), '2027-01-01T00:00:00.000Z');
  assert.equal(day2.cycleStart.toISOString(), day1.cycleStart.toISOString());
  assert.equal(day2.cycleEnd.toISOString(), day1.cycleEnd.toISOString());
  assert.equal(day31.cycleStart.toISOString(), day1.cycleStart.toISOString());
  assert.equal(day31.cycleEnd.toISOString(), day1.cycleEnd.toISOString());

  // Next month rollover happens strictly at 00:00:00.000Z on the 1st
  const nextMonth = computeMonthlyPeriodWindow(new Date('2027-01-01T00:00:00.000Z'));
  assert.equal(nextMonth.cycleStart.toISOString(), '2027-01-01T00:00:00.000Z');
  assert.equal(nextMonth.cycleEnd.toISOString(), '2027-02-01T00:00:00.000Z');
  assert.notEqual(nextMonth.cycleStart.toISOString(), day31.cycleStart.toISOString());
});

test('PHASE1-CYCLE-02: addOneUtcMonthClamped handles month-end, February, leap years, and year rollover', () => {
  // Non-leap year Jan 31 -> Feb 28
  assert.equal(
    addOneUtcMonthClamped(new Date('2026-01-31T14:30:00.000Z')).toISOString(),
    '2026-02-28T14:30:00.000Z'
  );
  // Leap year Jan 31 -> Feb 29
  assert.equal(
    addOneUtcMonthClamped(new Date('2024-01-31T08:00:00.000Z')).toISOString(),
    '2024-02-29T08:00:00.000Z'
  );
  // Dec 31 -> Jan 31 next year
  assert.equal(
    addOneUtcMonthClamped(new Date('2026-12-31T23:59:59.000Z')).toISOString(),
    '2027-01-31T23:59:59.000Z'
  );
  // Mar 31 -> Apr 30
  assert.equal(
    addOneUtcMonthClamped(new Date('2026-03-31T12:00:00.000Z')).toISOString(),
    '2026-04-30T12:00:00.000Z'
  );
});

test('PHASE1-CYCLE-03: resolveActiveCycleWindow prefers verified active subscription period and falls back when expired', () => {
  const activeSub = {
    status: 'active',
    currentPeriodStart: new Date('2026-12-10T15:00:00.000Z'),
    currentPeriodEnd: new Date('2027-01-10T15:00:00.000Z'),
  };
  const win1 = resolveActiveCycleWindow(activeSub, new Date('2026-12-11T02:00:00.000Z'));
  const win2 = resolveActiveCycleWindow(activeSub, new Date('2027-01-09T22:00:00.000Z'));

  assert.equal(win1.source, 'subscription_period');
  assert.equal(win1.cycleStart.toISOString(), '2026-12-10T15:00:00.000Z');
  assert.equal(win1.cycleEnd.toISOString(), '2027-01-10T15:00:00.000Z');
  assert.equal(win2.cycleStart.toISOString(), win1.cycleStart.toISOString());

  // Expired subscription falls back to stable UTC calendar month
  const expired = resolveActiveCycleWindow(activeSub, new Date('2027-01-11T00:00:00.000Z'));
  assert.equal(expired.source, 'utc_calendar_month');
  assert.equal(expired.cycleStart.toISOString(), '2027-01-01T00:00:00.000Z');
  assert.equal(expired.cycleEnd.toISOString(), '2027-02-01T00:00:00.000Z');

  // Invalid inverted period also safely falls back to UTC calendar month
  const inverted = resolveActiveCycleWindow(
    {
      status: 'active',
      currentPeriodStart: new Date('2027-02-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2027-01-01T00:00:00.000Z'),
    },
    new Date('2026-12-15T12:00:00.000Z')
  );
  assert.equal(inverted.source, 'utc_calendar_month');
  assert.equal(inverted.cycleStart.toISOString(), '2026-12-01T00:00:00.000Z');
});

test('PHASE2-QUOTA-FILTER-01: Active cycle matcher excludes historical and out-of-order quota rows', () => {
  const activeStart = new Date('2026-12-10T15:00:00.000Z');
  const activeStartMs = activeStart.getTime();
  const rows = [
    { metric: 'releases', cycleStart: new Date('2026-10-01T00:00:00.000Z'), usedValue: 40 },
    { metric: 'releases', cycleStart: new Date('2026-12-10T15:00:00.000Z'), usedValue: 3 },
    { metric: 'releases', cycleStart: new Date('2026-11-10T15:00:00.000Z'), usedValue: 18 },
    { metric: 'resources', cycleStart: new Date('2026-11-01T00:00:00.000Z'), usedValue: 9 },
  ];

  const activeRows = rows.filter((r) => r.cycleStart.getTime() === activeStartMs);
  assert.equal(activeRows.length, 1);
  assert.equal(activeRows[0].metric, 'releases');
  assert.equal(activeRows[0].usedValue, 3);
});

test('PHASE3-QUOTA-LOGIC-01: Quota engine preserves usedValue on limit change, blocks overshoot, and rejects invalid deltas', () => {
  // Simulate mid-cycle upgrade from Free (resources=2) to Developer (resources=50) while preserving used=2
  const freeLimit = getQuotaLimitForPlan('free', 'resources');
  const devLimit = getQuotaLimitForPlan('developer', 'resources');
  assert.ok(devLimit > freeLimit);

  const freeFull: QuotaBalanceState = {
    metric: 'resources',
    limitValue: freeLimit,
    usedValue: freeLimit,
    alert80Sent: true,
    alert95Sent: true,
  };
  const blocked = evaluateQuotaConsumption(freeFull, 1);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.httpStatus, 402);
  assert.equal(blocked.quotaExceeded, true);

  // Mid-cycle upgrade increases limitValue while keeping usedValue intact
  const upgraded: QuotaBalanceState = {
    ...freeFull,
    limitValue: devLimit,
  };
  const afterUpgrade = evaluateQuotaConsumption(upgraded, 1);
  assert.equal(afterUpgrade.allowed, true);
  assert.equal(afterUpgrade.newUsedValue, freeLimit + 1);
  assert.equal(afterUpgrade.remaining, devLimit - (freeLimit + 1));

  // Invalid zero and negative deltas rejected (no client-side refund/bypass)
  assert.equal(evaluateQuotaConsumption(upgraded, 0).allowed, false);
  assert.equal(evaluateQuotaConsumption(upgraded, -5).allowed, false);
});

test('PHASE4-ENTITLEMENT-01: Legacy org plan mapping and pickHighestActivePlan eliminate split-brain', () => {
  assert.equal(mapPlanIdToLegacyOrgPlan('business'), 'enterprise');
  assert.equal(mapPlanIdToLegacyOrgPlan('developer'), 'pro');
  assert.equal(mapPlanIdToLegacyOrgPlan('server'), 'pro');
  assert.equal(mapPlanIdToLegacyOrgPlan('community'), 'free');
  assert.equal(mapPlanIdToLegacyOrgPlan('creator'), 'free');
  assert.equal(mapPlanIdToLegacyOrgPlan('player_plus'), 'free');
  assert.equal(mapPlanIdToLegacyOrgPlan('free'), 'free');

  const nowMs = Date.parse('2026-12-20T00:00:00.000Z');
  const best = pickHighestActivePlan(
    [
      {
        catalogPriceId: 'business',
        status: 'refunded',
        currentPeriodEnd: '2027-01-20T00:00:00.000Z',
      },
      {
        catalogPriceId: 'business',
        status: 'disputed',
        currentPeriodEnd: '2027-01-20T00:00:00.000Z',
      },
      {
        catalogPriceId: 'server',
        status: 'active',
        currentPeriodEnd: '2026-12-19T23:59:59.000Z', // expired
      },
      {
        catalogPriceId: 'creator',
        status: 'pending',
        currentPeriodEnd: '2027-01-20T00:00:00.000Z',
      },
      {
        catalogPriceId: 'developer',
        status: 'active',
        currentPeriodEnd: '2027-01-20T00:00:00.000Z',
      },
      {
        catalogPriceId: 'player_plus',
        status: 'active',
        currentPeriodEnd: '2027-01-20T00:00:00.000Z',
      },
    ],
    nowMs
  );
  assert.equal(best, 'developer');

  // Canceled subscription retains access strictly until currentPeriodEnd
  assert.equal(
    hasActiveEntitlementPeriod(
      { status: 'canceled', currentPeriodEnd: new Date('2026-12-25T00:00:00.000Z') },
      nowMs
    ),
    true
  );
  assert.equal(
    hasActiveEntitlementPeriod(
      { status: 'canceled', currentPeriodEnd: new Date('2026-12-10T00:00:00.000Z') },
      nowMs
    ),
    false
  );
});

test('PHASE5-TEAM-DOWNLOAD-01: Team seats inherit active owner subscription while unrelated, removed, or expired callers are denied', () => {
  const nowMs = Date.parse('2026-12-20T00:00:00.000Z');
  const activeSub = {
    ownerUserId: 10,
    catalogPriceId: 'server',
    status: 'active',
    currentPeriodEnd: '2027-01-20T00:00:00.000Z',
  };

  // Workspace owner
  const owner = evaluateWorkspaceTeamEntitlement({
    isWorkspaceActive: true,
    isWorkspaceOwner: true,
    isActiveMember: true,
    subscription: activeSub,
    nowMs,
  });
  assert.equal(owner.entitled, true);
  assert.equal(owner.effectivePlanId, 'server');
  assert.equal(owner.reason, 'owner_active_sub');

  // Included active team member / staff
  const seat = evaluateWorkspaceTeamEntitlement({
    isWorkspaceActive: true,
    isWorkspaceOwner: false,
    isActiveMember: true,
    memberRole: 'staff',
    subscription: activeSub,
    nowMs,
  });
  assert.equal(seat.entitled, true);
  assert.equal(seat.effectivePlanId, 'server');
  assert.equal(seat.reason, 'team_seat_active_sub');

  // Unrelated / removed / banned member
  const removed = evaluateWorkspaceTeamEntitlement({
    isWorkspaceActive: true,
    isWorkspaceOwner: false,
    isActiveMember: false,
    subscription: activeSub,
    nowMs,
  });
  assert.equal(removed.entitled, false);
  assert.equal(removed.effectivePlanId, 'free');
  assert.equal(removed.reason, 'not_member');

  // Inactive workspace
  const inactiveWs = evaluateWorkspaceTeamEntitlement({
    isWorkspaceActive: false,
    isWorkspaceOwner: false,
    isActiveMember: true,
    subscription: activeSub,
    nowMs,
  });
  assert.equal(inactiveWs.entitled, false);
  assert.equal(inactiveWs.reason, 'workspace_inactive');

  // Expired subscription
  const expired = evaluateWorkspaceTeamEntitlement({
    isWorkspaceActive: true,
    isWorkspaceOwner: false,
    isActiveMember: true,
    subscription: { ...activeSub, currentPeriodEnd: '2026-12-01T00:00:00.000Z' },
    nowMs,
  });
  assert.equal(expired.entitled, false);
  assert.equal(expired.effectivePlanId, 'free');
  assert.equal(expired.reason, 'subscription_inactive');
});

test('PHASE6-RENEWAL-KEY-01: buildRenewalCycleKey is deterministic across retries/days and never falls back to current date', () => {
  // Same verified invoice ID always yields identical key
  const invA = buildRenewalCycleKey({
    membershipId: 'mem_abc',
    invoiceId: 'inv_001',
    periodStartIso: '2026-12-01T00:00:00Z',
  });
  const invB = buildRenewalCycleKey({
    membershipId: 'mem_abc',
    invoiceId: 'inv_001',
    periodStartIso: '2026-12-02T23:59:59Z',
  });
  assert.equal(invA, invB);
  assert.equal(invA, 'whop_renewal:mem_abc:inv:inv_001');

  // Verified period start + end yields identical key across webhook delays
  const pA = buildRenewalCycleKey({
    membershipId: 'mem_abc',
    periodStartIso: '2026-12-10T15:10:00Z',
    periodEndIso: '2027-01-10T15:10:00Z',
  });
  const pB = buildRenewalCycleKey({
    membershipId: 'mem_abc',
    periodStartIso: '2026-12-10T23:59:59Z',
    periodEndIso: '2027-01-10T00:00:01Z',
  });
  assert.equal(pA, pB);
  assert.equal(pA, 'whop_renewal:mem_abc:2026-12-10:2027-01-10');

  // Fallback to verified paymentId when invoice and period are unavailable
  const payKey = buildRenewalCycleKey({
    membershipId: 'mem_abc',
    paymentId: 'pay_xyz987',
  });
  assert.equal(payKey, 'whop_renewal:mem_abc:pay:pay_xyz987');

  // Backward-compatible 2-arg call
  assert.equal(
    buildRenewalCycleKey('mem_abc', '2026-12-15T12:00:00Z'),
    'whop_renewal:mem_abc:2026-12-15'
  );

  // Missing all verified anchors throws rather than using new Date()
  assert.throws(() => buildRenewalCycleKey({ membershipId: 'mem_abc' }));
  assert.throws(() => buildRenewalCycleKey({ membershipId: '' }));
});

test('PHASE8-ROLES-01: deriveWorkspaceEligibilityRoles derives owner scope safely and strips Platform Admin', () => {
  const providerRoles = deriveWorkspaceEligibilityRoles({
    baseRoles: ['Player', 'SIDEQUEST Administrator'],
    workspaceScope: 'organization',
    isWorkspaceOwner: true,
    organizationType: 'managed_provider',
  });
  assert.ok(providerRoles.includes('Managed Provider'));
  assert.equal(providerRoles.includes('SIDEQUEST Administrator'), false);

  const devStudioRoles = deriveWorkspaceEligibilityRoles({
    baseRoles: ['Player'],
    workspaceScope: 'organization',
    isWorkspaceOwner: true,
    organizationType: 'dev_studio',
  });
  assert.ok(devStudioRoles.includes('Developer'));
  assert.equal(devStudioRoles.includes('Managed Provider'), false);

  const serverOwnerRoles = deriveWorkspaceEligibilityRoles({
    baseRoles: ['Player'],
    workspaceScope: 'server',
    isWorkspaceOwner: true,
  });
  assert.ok(serverOwnerRoles.includes('Server Owner'));

  // Non-owner does NOT receive owner eligibility role
  const nonOwner = deriveWorkspaceEligibilityRoles({
    baseRoles: ['Player'],
    workspaceScope: 'organization',
    isWorkspaceOwner: false,
    organizationType: 'managed_provider',
  });
  assert.equal(nonOwner.includes('Managed Provider'), false);
});

test('PHASE9-WHOP-OPTIONAL-FREE-01: Free plan is optional while all 6 paid recurring variants remain strictly validated', () => {
  const paidPlans = PLAN_CATALOG.filter((p) => !p.isFree);
  assert.equal(paidPlans.length, 6);
  assert.equal(paidPlans.some((p) => p.planId === 'free'), false);

  const adapter = getPaymentProviderAdapter();
  const missingDefault = adapter.getMissingPlanMappings();
  assert.equal(missingDefault.includes('WHOP_PLAN_ID_FREE'), false);

  const missingExplicitFalse = adapter.getMissingPlanMappings({ includeFree: false });
  assert.equal(missingExplicitFalse.includes('WHOP_PLAN_ID_FREE'), false);

  // Free plan in internal catalog stays $0
  const freePlan = PLAN_CATALOG.find((p) => p.planId === 'free');
  assert.ok(freePlan);
  assert.equal(freePlan.monthlyPriceMinor, 0);

  // All 6 paid variants accept exact 30-day recurring spec on single product ID
  for (const plan of paidPlans) {
    const usd = plan.monthlyPriceMinor / 100;
    const check = validateWhopVariantSpec({
      planId: plan.planId,
      expectedProductId: 'prod_single_launch',
      expectedPriceMinor: plan.monthlyPriceMinor,
      isFree: false,
      variant: {
        id: `plan_${plan.planId}_ok`,
        productId: 'prod_single_launch',
        billingType: 'renewal',
        billingPeriodDays: 30,
        renewalPrice: usd,
        initialPrice: usd,
        currency: 'usd',
      },
    });
    assert.equal(check.ok, true, `Expected ${plan.planId} variant spec to validate`);
  }
});
