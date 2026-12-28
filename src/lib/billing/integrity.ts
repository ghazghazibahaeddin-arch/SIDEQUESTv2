import type { VerifiedWhopPayment } from './provider.ts';

export type SubscriptionStatus =
  | 'pending'
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'canceled'
  | 'expired'
  | 'refunded'
  | 'disputed';

export type OrderStatus =
  | 'pending'
  | 'succeeded'
  | 'failed'
  | 'canceled'
  | 'refunded'
  | 'disputed'
  | 'amount_mismatch'
  | 'currency_mismatch';

export interface StoredOrderForVerification {
  id: number;
  orderRef: string;
  ownerUserId: number;
  workspaceType: string;
  workspaceId: number;
  catalogPriceId: string; // plan_id
  amountMinor: number;
  currency: string;
  status: string;
  providerPaymentRef: string | null;
  whopUserId?: string | null;
  expectedWhopPlanId?: string | null;
  expectedWhopProductId?: string | null;
  originalOrderRef?: string | null;
  isRenewal?: boolean;
  entitlementFulfilled?: boolean;
}

export interface PaymentVerificationOutcome {
  accepted: boolean;
  shouldGrantEntitlement: boolean;
  nextOrderStatus: OrderStatus;
  nextSubscriptionStatus: SubscriptionStatus | null;
  reason:
    | 'verified_success'
    | 'duplicate_already_succeeded'
    | 'pending'
    | 'payment_failed'
    | 'canceled'
    | 'refunded'
    | 'disputed'
    | 'invalid_reference'
    | 'foreign_reference'
    | 'order_ref_mismatch'
    | 'workspace_mismatch'
    | 'variant_mismatch'
    | 'product_mismatch'
    | 'user_mismatch'
    | 'amount_mismatch'
    | 'currency_mismatch';
  message: string;
}

/**
 * Strict server-side Whop payment verification guard.
 * Blocks spoofing, amount/currency tampering, variant/plan mismatch, foreign payment/membership IDs,
 * cross-user/workspace hijacking, and duplicate webhook grants.
 */
export function verifyWhopPaymentAgainstOrder(input: {
  order: StoredOrderForVerification;
  payment: Extract<VerifiedWhopPayment, { ok: true }>;
  existingRefOwnerOrderId?: number | null;
}): PaymentVerificationOutcome {
  const { order, payment, existingRefOwnerOrderId = null } = input;

  if (!payment.paymentId || !/^pay_[a-zA-Z0-9_-]{4,120}$/.test(payment.paymentId)) {
    return {
      accepted: false,
      shouldGrantEntitlement: false,
      nextOrderStatus: 'failed',
      nextSubscriptionStatus: null,
      reason: 'invalid_reference',
      message: 'Missing or invalid Whop payment ID.',
    };
  }

  // Block reusing a payment ID belonging to another order/account
  if (
    (order.providerPaymentRef && order.providerPaymentRef !== payment.paymentId) ||
    (existingRefOwnerOrderId !== null && existingRefOwnerOrderId !== order.id)
  ) {
    return {
      accepted: false,
      shouldGrantEntitlement: false,
      nextOrderStatus: order.status as OrderStatus,
      nextSubscriptionStatus: null,
      reason: 'foreign_reference',
      message: 'Payment ID belongs to a different order or account.',
    };
  }

  const metaOrderRef = typeof payment.metadata.order_ref === 'string' ? payment.metadata.order_ref : null;
  const orderRefMatches =
    !metaOrderRef ||
    metaOrderRef === order.orderRef ||
    Boolean(order.isRenewal && order.originalOrderRef && metaOrderRef === order.originalOrderRef);
  if (!orderRefMatches) {
    return {
      accepted: false,
      shouldGrantEntitlement: false,
      nextOrderStatus: order.status as OrderStatus,
      nextSubscriptionStatus: null,
      reason: 'order_ref_mismatch',
      message: 'Whop order metadata does not match the server order reference.',
    };
  }

  // Verify workspace binding cannot be swapped
  const metaWsType = typeof payment.metadata.workspace_type === 'string' ? payment.metadata.workspace_type : null;
  const metaWsId = payment.metadata.workspace_id !== undefined ? Number(payment.metadata.workspace_id) : null;
  if (
    (metaWsType && metaWsType !== order.workspaceType) ||
    (metaWsId !== null && Number.isFinite(metaWsId) && metaWsId !== order.workspaceId)
  ) {
    return {
      accepted: false,
      shouldGrantEntitlement: false,
      nextOrderStatus: order.status as OrderStatus,
      nextSubscriptionStatus: null,
      reason: 'workspace_mismatch',
      message: 'Payment workspace binding does not match the server order workspace.',
    };
  }

  // Verify bound Whop user ID matches when already linked on account
  if (order.whopUserId && payment.whopUserId && order.whopUserId !== payment.whopUserId) {
    return {
      accepted: false,
      shouldGrantEntitlement: false,
      nextOrderStatus: order.status as OrderStatus,
      nextSubscriptionStatus: null,
      reason: 'user_mismatch',
      message: 'Whop customer ID does not match the bound SIDEQUEST account.',
    };
  }

  // Verify Whop variant/plan ID matches the ordered SIDEQUEST plan (fail closed when missing!)
  if (order.expectedWhopPlanId && (!payment.variantId || order.expectedWhopPlanId !== payment.variantId)) {
    return {
      accepted: false,
      shouldGrantEntitlement: false,
      nextOrderStatus: order.status as OrderStatus,
      nextSubscriptionStatus: null,
      reason: 'variant_mismatch',
      message: payment.variantId
        ? 'Whop variant/plan ID does not match the ordered SIDEQUEST plan.'
        : 'Whop payment is missing required variant/plan ID verification.',
    };
  }

  // Verify Whop product ID when configured on both sides
  if (order.expectedWhopProductId && payment.productId && order.expectedWhopProductId !== payment.productId) {
    return {
      accepted: false,
      shouldGrantEntitlement: false,
      nextOrderStatus: order.status as OrderStatus,
      nextSubscriptionStatus: null,
      reason: 'product_mismatch',
      message: 'Whop product ID does not match the configured SIDEQUEST product.',
    };
  }

  // Idempotent duplicate handling for already-succeeded orders — allow recovery ONLY if entitlement was not fulfilled yet
  if (order.status === 'succeeded' && payment.status === 'completed') {
    if (order.entitlementFulfilled === false) {
      return {
        accepted: true,
        shouldGrantEntitlement: true,
        nextOrderStatus: 'succeeded',
        nextSubscriptionStatus: 'active',
        reason: 'verified_success',
        message: 'Payment previously verified; completing pending entitlement fulfillment (idempotent recovery).',
      };
    }
    return {
      accepted: true,
      shouldGrantEntitlement: false,
      nextOrderStatus: 'succeeded',
      nextSubscriptionStatus: null,
      reason: 'duplicate_already_succeeded',
      message: 'Payment webhook already processed; entitlement unchanged (idempotent).',
    };
  }

  if (payment.status === 'refunded') {
    return {
      accepted: true,
      shouldGrantEntitlement: false,
      nextOrderStatus: 'refunded',
      nextSubscriptionStatus: 'refunded',
      reason: 'refunded',
      message: 'Payment was refunded; entitlement revoked/downgraded without deleting user data.',
    };
  }

  if (payment.status === 'disputed') {
    return {
      accepted: true,
      shouldGrantEntitlement: false,
      nextOrderStatus: 'disputed',
      nextSubscriptionStatus: 'disputed',
      reason: 'disputed',
      message: 'Payment is disputed; paid access paused pending resolution (user data preserved).',
    };
  }

  if (payment.status === 'canceled') {
    return {
      accepted: true,
      shouldGrantEntitlement: false,
      nextOrderStatus: 'canceled',
      nextSubscriptionStatus: 'canceled',
      reason: 'canceled',
      message: 'Payment was canceled before completion.',
    };
  }

  if (payment.status === 'failed') {
    return {
      accepted: true,
      shouldGrantEntitlement: false,
      nextOrderStatus: 'failed',
      nextSubscriptionStatus: 'past_due',
      reason: 'payment_failed',
      message: 'Payment failed at Whop; no renewal cycle or entitlement granted.',
    };
  }

  if (payment.status === 'pending') {
    return {
      accepted: true,
      shouldGrantEntitlement: false,
      nextOrderStatus: 'pending',
      nextSubscriptionStatus: 'pending',
      reason: 'pending',
      message: 'Payment is pending confirmation from Whop.',
    };
  }

  // Strict currency check
  if (payment.currency.toUpperCase() !== order.currency.toUpperCase()) {
    return {
      accepted: false,
      shouldGrantEntitlement: false,
      nextOrderStatus: 'currency_mismatch',
      nextSubscriptionStatus: null,
      reason: 'currency_mismatch',
      message: `Currency mismatch: expected ${order.currency}, received ${payment.currency}.`,
    };
  }

  // Strict exact integer amount check (blocks partial or tampered amounts)
  if (Math.trunc(payment.amountMinor) !== Math.trunc(order.amountMinor)) {
    return {
      accepted: false,
      shouldGrantEntitlement: false,
      nextOrderStatus: 'amount_mismatch',
      nextSubscriptionStatus: null,
      reason: 'amount_mismatch',
      message: `Amount mismatch: expected ${order.amountMinor}, received ${payment.amountMinor}.`,
    };
  }

  return {
    accepted: true,
    shouldGrantEntitlement: true,
    nextOrderStatus: 'succeeded',
    nextSubscriptionStatus: 'active',
    reason: 'verified_success',
    message: 'Payment verified against Whop with exact amount, currency, plan, and workspace binding.',
  };
}

export interface RenewalCycleKeyInput {
  membershipId: string;
  invoiceId?: string | null;
  paymentId?: string | null;
  periodStartIso?: string | null;
  periodEndIso?: string | null;
}

function normalizeUtcDateKey(iso: string | null | undefined): string | null {
  const clean = String(iso || '').trim();
  if (!clean) return null;
  const parsed = new Date(clean);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10); // YYYY-MM-DD UTC
}

/**
 * Generates a deterministic idempotency key for subscription cycle renewals so duplicate,
 * delayed, or out-of-order renewal webhooks can NEVER grant a second quota cycle for the
 * same billing period. Never falls back to `new Date()`.
 */
export function buildRenewalCycleKey(
  membershipIdOrInput: string | RenewalCycleKeyInput,
  periodStartIso?: string
): string {
  const input: RenewalCycleKeyInput =
    typeof membershipIdOrInput === 'string'
      ? { membershipId: membershipIdOrInput, periodStartIso }
      : membershipIdOrInput;

  const safeMem = String(input.membershipId || '').trim();
  if (!safeMem) {
    throw new Error('Renewal cycle key requires a verified membershipId.');
  }

  const safeInvoice = String(input.invoiceId || '').trim();
  if (safeInvoice) {
    return `whop_renewal:${safeMem}:inv:${safeInvoice}`;
  }

  const startKey = normalizeUtcDateKey(input.periodStartIso);
  const endKey = normalizeUtcDateKey(input.periodEndIso);
  if (startKey) {
    return endKey ? `whop_renewal:${safeMem}:${startKey}:${endKey}` : `whop_renewal:${safeMem}:${startKey}`;
  }

  const safePayment = String(input.paymentId || '').trim();
  if (safePayment) {
    return `whop_renewal:${safeMem}:pay:${safePayment}`;
  }

  throw new Error('Renewal cycle key requires a verified invoiceId, billing period start, or paymentId.');
}

const ALLOWED_SUB_TRANSITIONS: Record<SubscriptionStatus, SubscriptionStatus[]> = {
  pending: ['active', 'trialing', 'canceled', 'expired', 'past_due'],
  trialing: ['active', 'past_due', 'canceled', 'expired'],
  active: ['active', 'past_due', 'canceled', 'expired', 'refunded', 'disputed'],
  past_due: ['active', 'canceled', 'expired', 'refunded', 'disputed'],
  canceled: ['active', 'expired', 'refunded'],
  expired: ['pending', 'active'],
  refunded: ['pending', 'active'],
  disputed: ['active', 'refunded', 'canceled', 'expired'],
};

export function canTransitionSubscriptionStatus(
  from: SubscriptionStatus,
  to: SubscriptionStatus
): boolean {
  return (ALLOWED_SUB_TRANSITIONS[from] || []).includes(to);
}

export function transitionSubscriptionStatus(
  from: SubscriptionStatus,
  to: SubscriptionStatus
): { ok: true; status: SubscriptionStatus } | { ok: false; error: string } {
  if (!canTransitionSubscriptionStatus(from, to)) {
    return {
      ok: false,
      error: `Invalid subscription lifecycle transition from "${from}" to "${to}".`,
    };
  }
  return { ok: true, status: to };
}

/**
 * Adds exactly one calendar month in UTC, clamping month-end days cleanly
 * (e.g. Jan 31 -> Feb 28 in non-leap years, Feb 29 in leap years).
 */
export function addOneUtcMonthClamped(anchor: Date): Date {
  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth();
  const day = anchor.getUTCDate();
  const targetYear = month === 11 ? year + 1 : year;
  const targetMonth = (month + 1) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);
  return new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      clampedDay,
      anchor.getUTCHours(),
      anchor.getUTCMinutes(),
      anchor.getUTCSeconds(),
      anchor.getUTCMilliseconds()
    )
  );
}

/**
 * Computes the canonical monthly UTC calendar window for a date (ALWAYS 1st of month 00:00:00.000Z
 * to 1st of next month 00:00:00.000Z). Never depends on the day-of-month so quotas do NOT reset daily.
 */
export function computeMonthlyPeriodWindow(anchor: Date = new Date()): {
  cycleStart: Date;
  cycleEnd: Date;
} {
  const start = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return { cycleStart: start, cycleEnd: end };
}

/**
 * Resolves the authoritative quota billing cycle window for a workspace:
 * - Prefers verified subscription `currentPeriodStart` / `currentPeriodEnd` when valid & active.
 * - Falls back to the stable UTC calendar month (`1st -> next 1st`) for Free or unperiodized workspaces.
 */
export function resolveActiveCycleWindow(
  sub: {
    status: string;
    currentPeriodStart: Date | string | null;
    currentPeriodEnd: Date | string | null;
  } | null | undefined,
  now: Date = new Date()
): {
  cycleStart: Date;
  cycleEnd: Date;
  source: 'subscription_period' | 'utc_calendar_month';
} {
  if (sub && sub.currentPeriodStart && sub.currentPeriodEnd) {
    const start = sub.currentPeriodStart instanceof Date
      ? sub.currentPeriodStart
      : new Date(sub.currentPeriodStart);
    const end = sub.currentPeriodEnd instanceof Date
      ? sub.currentPeriodEnd
      : new Date(sub.currentPeriodEnd);
    const periodValid =
      !Number.isNaN(start.getTime()) &&
      !Number.isNaN(end.getTime()) &&
      end.getTime() > start.getTime();
    if (periodValid && hasActiveEntitlementPeriod({ status: sub.status, currentPeriodEnd: end }, now.getTime())) {
      return { cycleStart: start, cycleEnd: end, source: 'subscription_period' };
    }
  }
  const fallback = computeMonthlyPeriodWindow(now);
  return { ...fallback, source: 'utc_calendar_month' };
}

export function hasActiveEntitlementPeriod(
  sub: {
    status: string;
    currentPeriodEnd: Date | null;
    metadata?: unknown;
  },
  nowMs: number = Date.now()
): boolean {
  if (sub.status === 'active' || sub.status === 'trialing') {
    return !sub.currentPeriodEnd || sub.currentPeriodEnd.getTime() > nowMs;
  }
  // Canceled subscriptions keep access until the paid period ends.
  if (sub.status === 'canceled' && sub.currentPeriodEnd) {
    return sub.currentPeriodEnd.getTime() > nowMs;
  }
  // Past-due renewals keep access during an explicit gracePeriodUntil window (or 3 days past period end)
  if (sub.status === 'past_due') {
    const meta = sub.metadata && typeof sub.metadata === 'object' ? (sub.metadata as Record<string, unknown>) : null;
    if (meta && typeof meta.gracePeriodUntil === 'string') {
      const graceMs = Date.parse(meta.gracePeriodUntil);
      if (Number.isFinite(graceMs) && graceMs > nowMs) return true;
    }
    if (sub.currentPeriodEnd) {
      const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
      return sub.currentPeriodEnd.getTime() + threeDaysMs > nowMs;
    }
  }
  return false;
}
