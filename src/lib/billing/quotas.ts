import type { QuotaMetric } from './catalog.ts';

export interface QuotaBalanceState {
  metric: QuotaMetric;
  limitValue: number;
  usedValue: number;
  alert80Sent: boolean;
  alert95Sent: boolean;
  subscriptionActive?: boolean;
}

export interface QuotaConsumptionDecision {
  allowed: boolean;
  httpStatus: 200 | 400 | 402 | 403;
  newUsedValue: number;
  totalCapacity: number;
  remaining: number;
  utilizationPercent: number;
  triggeredAlert: '80' | '95' | '100' | null;
  quotaExceeded: boolean;
  reason: string;
}

/**
 * Pure atomic quota evaluator (server-authoritative, NO top-ups or auto-billing in v1).
 * Blocks negative/zero deltas, expired entitlements, and consumption beyond plan limits.
 */
export function evaluateQuotaConsumption(
  balance: QuotaBalanceState,
  delta: number
): QuotaConsumptionDecision {
  const cleanDelta = Number(delta);
  const totalCapacity = Math.max(0, Math.trunc(balance.limitValue));
  const currentUsed = Math.max(0, Math.trunc(balance.usedValue));

  if (balance.subscriptionActive === false) {
    return {
      allowed: false,
      httpStatus: 403,
      newUsedValue: currentUsed,
      totalCapacity,
      remaining: Math.max(0, totalCapacity - currentUsed),
      utilizationPercent: totalCapacity > 0 ? Math.min(100, Math.round((currentUsed / totalCapacity) * 100)) : 100,
      triggeredAlert: null,
      quotaExceeded: false,
      reason: 'Subscription entitlement is inactive or expired. Free features remain available.',
    };
  }

  if (!Number.isInteger(cleanDelta) || cleanDelta <= 0) {
    return {
      allowed: false,
      httpStatus: 400,
      newUsedValue: currentUsed,
      totalCapacity,
      remaining: Math.max(0, totalCapacity - currentUsed),
      utilizationPercent: totalCapacity > 0 ? Math.min(100, Math.round((currentUsed / totalCapacity) * 100)) : 100,
      triggeredAlert: null,
      quotaExceeded: false,
      reason: 'Quota delta must be a positive integer. Negative or zero values are rejected.',
    };
  }

  if (currentUsed + cleanDelta > totalCapacity) {
    return {
      allowed: false,
      httpStatus: 402,
      newUsedValue: currentUsed,
      totalCapacity,
      remaining: Math.max(0, totalCapacity - currentUsed),
      utilizationPercent: totalCapacity > 0 ? Math.min(100, Math.round((currentUsed / totalCapacity) * 100)) : 100,
      triggeredAlert: '100',
      quotaExceeded: true,
      reason: `Quota exceeded for "${balance.metric}" (${currentUsed}/${totalCapacity} used). Upgrade to one of the 7 plans to continue. No automatic charge was made.`,
    };
  }

  const nextUsed = currentUsed + cleanDelta;
  const remaining = Math.max(0, totalCapacity - nextUsed);
  const pct = totalCapacity > 0 ? Math.round((nextUsed / totalCapacity) * 100) : 100;

  let triggeredAlert: '80' | '95' | '100' | null = null;
  if (pct >= 100) {
    triggeredAlert = '100';
  } else if (pct >= 95 && !balance.alert95Sent) {
    triggeredAlert = '95';
  } else if (pct >= 80 && !balance.alert80Sent) {
    triggeredAlert = '80';
  }

  return {
    allowed: true,
    httpStatus: 200,
    newUsedValue: nextUsed,
    totalCapacity,
    remaining,
    utilizationPercent: pct,
    triggeredAlert,
    quotaExceeded: false,
    reason: 'Quota consumed successfully.',
  };
}

/**
 * Auto Top-up is explicitly DISABLED in v1 of the 7-Plan Whop Billing System.
 * Never charge users automatically when quota runs out.
 */
export function isAutoTopUpEnabledV1(): false {
  return false;
}

/**
 * Atomic in-memory mutex batch evaluator used in concurrency tests.
 * Mirrors PostgreSQL `UPDATE quota_balances SET used_value = used_value + $delta WHERE used_value + $delta <= limit_value`.
 */
export async function consumeWithMutex(
  state: { balance: QuotaBalanceState; seenOps: Set<string>; queue?: Promise<unknown> },
  input: { operationId: string; delta: number }
): Promise<{ result: QuotaConsumptionDecision; idempotentReplay: boolean }> {
  const prev = state.queue ?? Promise.resolve();
  let release!: () => void;
  state.queue = new Promise<void>((r) => {
    release = r;
  });
  await prev;
  try {
    if (state.seenOps.has(input.operationId)) {
      const cap = Math.max(0, Math.trunc(state.balance.limitValue));
      return {
        idempotentReplay: true,
        result: {
          allowed: true,
          httpStatus: 200,
          newUsedValue: state.balance.usedValue,
          totalCapacity: cap,
          remaining: Math.max(0, cap - state.balance.usedValue),
          utilizationPercent: cap > 0 ? Math.round((state.balance.usedValue / cap) * 100) : 100,
          triggeredAlert: null,
          quotaExceeded: false,
          reason: 'Duplicate operationId ignored (idempotent; quota not refunded or double-charged).',
        },
      };
    }
    const decision = evaluateQuotaConsumption(state.balance, input.delta);
    if (decision.allowed) {
      state.balance.usedValue = decision.newUsedValue;
      if (decision.triggeredAlert === '80') state.balance.alert80Sent = true;
      if (decision.triggeredAlert === '95') state.balance.alert95Sent = true;
      state.seenOps.add(input.operationId);
    }
    return { result: decision, idempotentReplay: false };
  } finally {
    release();
  }
}
