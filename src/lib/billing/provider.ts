import { WhopClient, WhopEnvironment } from '@whop/sdk';
import { unwrapWebhook, WebhookVerificationError } from '@whop/sdk/helpers';
import {
  PLAN_CATALOG,
  WHOP_PRODUCT_ID_ENV_VAR,
  WHOP_PRODUCT_NAME,
  getWhopPlanIdForPlan,
  getWhopProductId,
  resolvePlanById,
  type PlanId,
} from './catalog.ts';

export type PaymentProviderName = 'whop';

export interface CreateWhopCheckoutInput {
  orderRef: string;
  planId: PlanId;
  sidequestUserId: number;
  workspaceType: string;
  workspaceId: number;
  redirectUrl: string;
}

export type CreateCheckoutResult =
  | {
      ok: true;
      provider: PaymentProviderName;
      checkoutConfigId: string;
      checkoutUrl: string;
      whopPlanId: string;
    }
  | {
      ok: false;
      provider: PaymentProviderName;
      blocked: boolean;
      missingConfigVars?: string[];
      error: string;
    };

export type VerifiedWhopPayment =
  | {
      ok: true;
      paymentId: string;
      membershipId: string | null;
      whopUserId: string | null;
      variantId: string | null;
      productId?: string | null;
      partiallyRefunded?: boolean;
      status: 'completed' | 'pending' | 'failed' | 'canceled' | 'refunded' | 'disputed';
      amountMinor: number;
      currency: string;
      rawStatus: string;
      rawSubstatus: string;
      createdAt: string | null;
      paidAt: string | null;
      billingReason: string | null;
      metadata: Record<string, unknown>;
    }
  | {
      ok: false;
      error: string;
      statusCode?: number;
    };

export type VerifiedWhopMembership =
  | {
      ok: true;
      membershipId: string;
      whopUserId: string | null;
      variantId: string | null;
      status: 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired' | 'pending';
      cancelAtPeriodEnd: boolean;
      currentPeriodStart: string | null;
      currentPeriodEnd: string | null;
      manageUrl: string | null;
      metadata: Record<string, unknown>;
    }
  | {
      ok: false;
      error: string;
      statusCode?: number;
    };

export interface CancelMembershipResult {
  ok: boolean;
  cancelAtPeriodEnd: boolean;
  error?: string;
}

/**
 * Pure validator confirming Whop actually set cancel_at_period_end (or canceled/expired the membership).
 */
export function evaluateCancelAtPeriodEndResponse(
  cancelResponse: { cancel_at_period_end?: unknown } | null | undefined,
  rechecked?: VerifiedWhopMembership | null
): CancelMembershipResult {
  if (cancelResponse && cancelResponse.cancel_at_period_end === true) {
    return { ok: true, cancelAtPeriodEnd: true };
  }
  if (rechecked && rechecked.ok) {
    if (
      rechecked.cancelAtPeriodEnd === true ||
      rechecked.status === 'canceled' ||
      rechecked.status === 'expired'
    ) {
      return { ok: true, cancelAtPeriodEnd: true };
    }
    return {
      ok: false,
      cancelAtPeriodEnd: false,
      error: `Whop did not confirm cancel_at_period_end (membership status: ${rechecked.status}).`,
    };
  }
  return {
    ok: false,
    cancelAtPeriodEnd: false,
    error:
      rechecked && !rechecked.ok
        ? rechecked.error
        : 'Whop did not confirm cancel_at_period_end.',
  };
}

function stripQuotes(raw: string | undefined): string {
  let val = String(raw || '').trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function getWhopEnvConfig() {
  const apiKey = stripQuotes(process.env.WHOP_API_KEY);
  const webhookSecret = stripQuotes(process.env.WHOP_WEBHOOK_SECRET);
  const accountId = stripQuotes(process.env.WHOP_ACCOUNT_ID);
  const productId = getWhopProductId() || '';
  const rawEnv = stripQuotes(process.env.WHOP_ENV || 'sandbox').toLowerCase();
  const mode: 'sandbox' | 'production' = rawEnv === 'production' || rawEnv === 'live' ? 'production' : 'sandbox';
  return { apiKey, webhookSecret, accountId, productId, mode };
}

export interface VariantIntegrityIssue {
  planId: PlanId;
  whopPlanId: string | null;
  reason: string;
}

export interface VariantInspectionItem {
  planId: PlanId;
  whopPlanId: string | null;
  productId: string | null;
  expectedPriceMinor: number;
  actualPriceMinor: number | null;
  currency: string | null;
  billingType: string | null;
  billingPeriodDays: number | null;
  ok: boolean;
  reason: string | null;
}

export interface ProductCatalogVerificationResult {
  ok: boolean;
  blocked: boolean;
  productName: string;
  productIdConfigured: boolean;
  discoveredProductIds: string[];
  checkedCount: number;
  variants: VariantInspectionItem[];
  issues: VariantIntegrityIssue[];
  missingConfigVars: string[];
}

/**
 * Pure validator confirming a Whop variant belongs to the single `WHOP_PRODUCT_ID`,
 * matches USD currency, monthly recurring interval (for paid plans), and exact catalog price.
 */
export function validateWhopVariantSpec(input: {
  planId: PlanId;
  expectedProductId: string;
  expectedPriceMinor: number;
  isFree: boolean;
  variant: {
    id: string;
    productId: string | null;
    billingType: string;
    billingPeriodDays: number | null;
    renewalPrice: number;
    initialPrice: number;
    currency: string;
  };
}): { ok: true } | { ok: false; reason: string } {
  const { expectedProductId, expectedPriceMinor, isFree, variant } = input;
  if (!variant.id.startsWith('plan_')) {
    return { ok: false, reason: `Variant ID "${variant.id}" must start with "plan_".` };
  }
  if (!variant.productId || variant.productId !== expectedProductId) {
    return {
      ok: false,
      reason: `Variant "${variant.id}" does not belong to configured ${WHOP_PRODUCT_ID_ENV_VAR}.`,
    };
  }
  const currency = String(variant.currency || '').toLowerCase();
  if (currency !== 'usd') {
    return { ok: false, reason: `Variant "${variant.id}" currency is "${currency}", expected "usd".` };
  }
  if (isFree) {
    const initMinor = parseDecimalMoneyToMinor(String(variant.initialPrice ?? 0), 2);
    const renewMinor = parseDecimalMoneyToMinor(String(variant.renewalPrice ?? 0), 2);
    if (initMinor !== 0 || renewMinor !== 0) {
      return { ok: false, reason: `Free variant "${variant.id}" must have $0 price.` };
    }
    return { ok: true };
  }
  if (variant.billingType !== 'renewal') {
    return { ok: false, reason: `Paid variant "${variant.id}" must use renewal billing_type.` };
  }
  const days = variant.billingPeriodDays ?? 0;
  if (days < 28 || days > 31) {
    return {
      ok: false,
      reason: `Paid variant "${variant.id}" billing_period is ${days} days, expected monthly (28-31 days).`,
    };
  }
  const renewalMinor = parseDecimalMoneyToMinor(String(variant.renewalPrice ?? 0), 2);
  if (renewalMinor !== expectedPriceMinor) {
    return {
      ok: false,
      reason: `Paid variant "${variant.id}" price is ${renewalMinor} cents, expected ${expectedPriceMinor} cents.`,
    };
  }
  return { ok: true };
}

/**
 * Converts Whop Money.amount decimal string (e.g. "19.00") to integer minor units
 * using exact string arithmetic (no floating-point rounding bugs).
 */
export function parseDecimalMoneyToMinor(amountStr: string | null | undefined, decimals = 2): number {
  const clean = String(amountStr || '').trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(clean)) return 0;
  const neg = clean.startsWith('-');
  const abs = neg ? clean.slice(1) : clean;
  const [intPart, fracPart = ''] = abs.split('.');
  const scaledFrac = fracPart.padEnd(decimals, '0').slice(0, decimals);
  const combined = BigInt(intPart) * BigInt(10 ** decimals) + BigInt(scaledFrac || '0');
  const num = Number(combined);
  return neg ? -num : num;
}

export class WhopPaymentAdapter {
  readonly name: PaymentProviderName = 'whop';
  readonly supportsAutomatedRecurring = true;
  readonly supportsProgrammaticRefund = false;

  getMissingConfigVars(planId?: PlanId): string[] {
    const cfg = getWhopEnvConfig();
    const missing: string[] = [];
    if (!cfg.apiKey) missing.push('WHOP_API_KEY');
    if (!cfg.accountId) missing.push('WHOP_ACCOUNT_ID');
    if (!cfg.webhookSecret) missing.push('WHOP_WEBHOOK_SECRET');
    if (!cfg.productId) missing.push(WHOP_PRODUCT_ID_ENV_VAR);
    if (planId && planId !== 'free') {
      const plan = PLAN_CATALOG.find((p) => p.planId === planId);
      if (plan?.whopPlanEnvVar && !getWhopPlanIdForPlan(planId)) {
        missing.push(plan.whopPlanEnvVar);
      }
    }
    return missing;
  }

  getMissingPlanMappings(options?: { includeFree?: boolean }): string[] {
    const missing: string[] = [];
    for (const plan of PLAN_CATALOG) {
      if (plan.isFree && !options?.includeFree) continue;
      if (plan.whopPlanEnvVar && !getWhopPlanIdForPlan(plan.planId)) {
        missing.push(plan.whopPlanEnvVar);
      }
    }
    return missing;
  }

  isProductConfigured(): boolean {
    return Boolean(getWhopProductId());
  }

  isConfigured(planId?: PlanId): boolean {
    return this.getMissingConfigVars(planId).length === 0;
  }

  getMode(): 'sandbox' | 'production' | 'unconfigured' {
    const cfg = getWhopEnvConfig();
    if (!cfg.apiKey || !cfg.accountId || !cfg.webhookSecret) return 'unconfigured';
    return cfg.mode;
  }

  private getClient(): WhopClient {
    const cfg = getWhopEnvConfig();
    return new WhopClient({
      token: cfg.apiKey,
      environment: cfg.mode === 'production' ? WhopEnvironment.Production : WhopEnvironment.Sandbox,
    });
  }

  async createCheckout(input: CreateWhopCheckoutInput): Promise<CreateCheckoutResult> {
    if (input.planId === 'free') {
      return {
        ok: false,
        provider: this.name,
        blocked: false,
        error: 'The Free plan does not require Whop checkout.',
      };
    }

    const missing = this.getMissingConfigVars(input.planId);
    if (missing.length > 0) {
      return {
        ok: false,
        provider: this.name,
        blocked: true,
        missingConfigVars: missing,
        error: `Whop billing is not configured yet. Missing server env vars: ${missing.join(', ')}.`,
      };
    }

    const whopPlanId = getWhopPlanIdForPlan(input.planId);
    if (!whopPlanId) {
      return {
        ok: false,
        provider: this.name,
        blocked: true,
        error: `No Whop plan ID mapped for SIDEQUEST plan "${input.planId}".`,
      };
    }

    const cfg = getWhopEnvConfig();
    try {
      const client = this.getClient();
      const checkout = await client.checkoutConfigurations.create({
        account_id: cfg.accountId,
        variant_id: whopPlanId,
        mode: 'payment',
        redirect_url: input.redirectUrl,
        metadata: {
          order_ref: input.orderRef,
          plan_id: input.planId,
          sidequest_user_id: String(input.sidequestUserId),
          workspace_type: input.workspaceType,
          workspace_id: String(input.workspaceId),
        },
      });

      if (!checkout.purchase_url) {
        return {
          ok: false,
          provider: this.name,
          blocked: false,
          error: 'Whop checkout configuration did not return a purchase_url.',
        };
      }

      return {
        ok: true,
        provider: this.name,
        checkoutConfigId: checkout.id,
        checkoutUrl: checkout.purchase_url,
        whopPlanId,
      };
    } catch (err) {
      return {
        ok: false,
        provider: this.name,
        blocked: false,
        error: err instanceof Error ? err.message : 'Failed to create Whop checkout configuration.',
      };
    }
  }

  async createBundleCheckout(input: {
    orderRef: string;
    bundleId: string;
    categoryId: string;
    whopVariantId: string;
    priceMinor: number;
    billingInterval?: string;
    billingIntervalMonths?: number;
    pricingTierEnvVar?: string;
    mappingSource?: string;
    sidequestUserId: number;
    redirectUrl: string;
  }): Promise<CreateCheckoutResult> {
    const cfg = getWhopEnvConfig();
    const missing: string[] = [];
    if (!cfg.apiKey) missing.push('WHOP_API_KEY');
    if (!cfg.accountId) missing.push('WHOP_ACCOUNT_ID');
    if (!cfg.webhookSecret) missing.push('WHOP_WEBHOOK_SECRET');
    if (missing.length > 0) {
      return {
        ok: false,
        provider: this.name,
        blocked: true,
        missingConfigVars: missing,
        error: `Whop billing is not configured yet. Missing server env vars: ${missing.join(', ')}.`,
      };
    }
    try {
      const client = this.getClient();
      const checkout = await client.checkoutConfigurations.create({
        account_id: cfg.accountId,
        variant_id: input.whopVariantId,
        mode: 'payment',
        redirect_url: input.redirectUrl,
        metadata: {
          order_ref: input.orderRef,
          product_line: 'standalone_developer_bundle',
          bundle_id: input.bundleId,
          category_id: input.categoryId,
          expected_price_minor: String(input.priceMinor),
          billing_interval: input.billingInterval || '6_months',
          billing_interval_months: String(input.billingIntervalMonths ?? 6),
          pricing_tier_env_var: input.pricingTierEnvVar || '',
          mapping_source: input.mappingSource || '',
          grants_cfx_entitlement: 'false',
          sidequest_user_id: String(input.sidequestUserId),
        },
      });
      if (!checkout.purchase_url) {
        return {
          ok: false,
          provider: this.name,
          blocked: false,
          error: 'Whop checkout configuration did not return a purchase_url.',
        };
      }
      return {
        ok: true,
        provider: this.name,
        checkoutConfigId: checkout.id,
        checkoutUrl: checkout.purchase_url,
        whopPlanId: input.whopVariantId,
      };
    } catch (err) {
      return {
        ok: false,
        provider: this.name,
        blocked: false,
        error: err instanceof Error ? err.message : 'Failed to create Whop bundle checkout configuration.',
      };
    }
  }

  /**
   * Verifies incoming Whop raw-body webhook using official Standard Webhooks verification
   * via `@whop/sdk/helpers` `unwrapWebhook`.
   */
  verifyAndUnwrapWebhook(rawBody: string, headers: Record<string, string>): {
    ok: true;
    event: Record<string, unknown>;
    webhookId: string | null;
  } | {
    ok: false;
    status: 400 | 503;
    error: string;
  } {
    const cfg = getWhopEnvConfig();
    if (!cfg.webhookSecret) {
      return {
        ok: false,
        status: 503,
        error: 'WHOP_WEBHOOK_SECRET is not configured on the server.',
      };
    }
    try {
      const normalizedHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(headers)) {
        normalizedHeaders[k.toLowerCase()] = v;
      }
      const event = unwrapWebhook<Record<string, unknown>>(rawBody, {
        headers: normalizedHeaders,
        key: cfg.webhookSecret,
      });
      const webhookId = normalizedHeaders['webhook-id'] || null;
      return { ok: true, event, webhookId };
    } catch (err) {
      if (err instanceof WebhookVerificationError) {
        return { ok: false, status: 400, error: 'Invalid Whop webhook signature or timestamp.' };
      }
      return {
        ok: false,
        status: 400,
        error: err instanceof Error ? err.message : 'Webhook verification failed.',
      };
    }
  }

  async retrievePayment(paymentId: string): Promise<VerifiedWhopPayment> {
    const cfg = getWhopEnvConfig();
    if (!cfg.apiKey) {
      return { ok: false, error: 'WHOP_API_KEY is not configured.' };
    }
    const cleanId = String(paymentId || '').trim();
    if (!/^pay_[a-zA-Z0-9_-]{4,120}$/.test(cleanId)) {
      return { ok: false, error: 'Invalid Whop payment ID format.', statusCode: 400 };
    }
    try {
      const client = this.getClient();
      const payment = await client.payments.retrieve({ id: cleanId });
      const rawStatus = String(payment.status || '').toLowerCase();
      const rawSubstatus = String(payment.substatus || '').toLowerCase();

      let normalized: 'completed' | 'pending' | 'failed' | 'canceled' | 'refunded' | 'disputed' = 'pending';
      if (
        rawSubstatus.includes('dispute') ||
        rawSubstatus === 'open_resolution' ||
        rawSubstatus === 'resolution_needs_response' ||
        rawSubstatus === 'resolution_under_review'
      ) {
        normalized = 'disputed';
      } else if (
        rawSubstatus === 'refunded' ||
        rawSubstatus === 'auto_refunded'
      ) {
        normalized = 'refunded';
      } else if (rawSubstatus === 'partially_refunded') {
        normalized = 'completed';
      } else if (rawSubstatus === 'canceled') {
        normalized = 'canceled';
      } else if (
        rawSubstatus === 'failed' ||
        rawSubstatus === 'blocked' ||
        rawSubstatus === 'uncollectible' ||
        rawStatus === 'uncollectible'
      ) {
        normalized = 'failed';
      } else if (rawStatus === 'paid' && (rawSubstatus === 'succeeded' || !rawSubstatus)) {
        normalized = 'completed';
      } else if (rawStatus === 'void') {
        normalized = 'canceled';
      } else {
        normalized = 'pending';
      }

      const money = payment.subtotal ?? payment.total;
      const decimals = money?.decimals ?? 2;
      const amountMinor = money ? parseDecimalMoneyToMinor(money.amount, decimals) : 0;
      const currency = String(money?.currency || payment.currency || 'usd').toUpperCase();

      const partiallyRefunded = rawSubstatus === 'partially_refunded';
      const rawPaymentObj = payment as unknown as { product_id?: string | null; product?: { id?: string } | null };
      const productId =
        typeof rawPaymentObj.product_id === 'string'
          ? rawPaymentObj.product_id
          : typeof rawPaymentObj.product?.id === 'string'
          ? rawPaymentObj.product.id
          : null;

      return {
        ok: true,
        paymentId: payment.id,
        membershipId: payment.membership_id ?? null,
        whopUserId: payment.user?.id ?? null,
        variantId: payment.variant_id ?? null,
        productId,
        partiallyRefunded,
        status: normalized,
        amountMinor,
        currency,
        rawStatus,
        rawSubstatus,
        createdAt: payment.created_at ?? null,
        paidAt: payment.paid_at ?? null,
        billingReason: payment.billing_reason ? String(payment.billing_reason) : null,
        metadata: (payment.metadata ?? {}) as Record<string, unknown>,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to retrieve payment from Whop.',
      };
    }
  }

  async retrieveMembership(membershipId: string): Promise<VerifiedWhopMembership> {
    const cfg = getWhopEnvConfig();
    if (!cfg.apiKey) {
      return { ok: false, error: 'WHOP_API_KEY is not configured.' };
    }
    const cleanId = String(membershipId || '').trim();
    if (!/^mem_[a-zA-Z0-9_-]{4,120}$/.test(cleanId)) {
      return { ok: false, error: 'Invalid Whop membership ID format.', statusCode: 400 };
    }
    try {
      const client = this.getClient();
      const m = await client.memberships.retrieve({ id: cleanId });
      const rawStatus = String(m.status || '').toLowerCase();
      let status: 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired' | 'pending' = 'pending';
      if (rawStatus === 'active' || rawStatus === 'completed' || rawStatus === 'canceling') {
        status = 'active';
      } else if (rawStatus === 'trialing') {
        status = 'trialing';
      } else if (rawStatus === 'past_due' || rawStatus === 'unresolved') {
        status = 'past_due';
      } else if (rawStatus === 'canceled') {
        status = 'canceled';
      } else if (rawStatus === 'expired') {
        status = 'expired';
      }
      return {
        ok: true,
        membershipId: m.id,
        whopUserId: m.user_id ?? null,
        variantId: m.variant_id ?? null,
        status,
        cancelAtPeriodEnd: Boolean(m.cancel_at_period_end || rawStatus === 'canceling'),
        currentPeriodStart: m.current_period_start ?? null,
        currentPeriodEnd: m.current_period_end ?? m.expires_at ?? null,
        manageUrl: m.manage_url ?? null,
        metadata: (m.metadata ?? {}) as Record<string, unknown>,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to retrieve membership from Whop.',
      };
    }
  }

  async cancelMembershipAtPeriodEnd(membershipId: string, reason?: string): Promise<CancelMembershipResult> {
    const cfg = getWhopEnvConfig();
    if (!cfg.apiKey) {
      return { ok: false, cancelAtPeriodEnd: false, error: 'WHOP_API_KEY is not configured.' };
    }
    const cleanId = String(membershipId || '').trim();
    if (!/^mem_[a-zA-Z0-9_-]{4,120}$/.test(cleanId)) {
      return { ok: false, cancelAtPeriodEnd: false, error: 'Invalid Whop membership ID.' };
    }
    try {
      const client = this.getClient();
      const res = await client.memberships.cancel({
        id: cleanId,
        cancel_at_period_end: true,
        reason: reason || 'User requested cancellation from SIDEQUEST Billing.',
      });
      if (res?.cancel_at_period_end === true) {
        return { ok: true, cancelAtPeriodEnd: true };
      }
      const rechecked = await this.retrieveMembership(cleanId);
      return evaluateCancelAtPeriodEndResponse(res, rechecked);
    } catch (err) {
      return {
        ok: false,
        cancelAtPeriodEnd: false,
        error: err instanceof Error ? err.message : 'Failed to cancel Whop membership.',
      };
    }
  }

  /**
   * Verifies a single Whop variant's full commercial snapshot (product ID, currency, billing type,
   * billing period, and renewal price) before creating a checkout session.
   */
  async verifyPlanVariantSnapshot(
    planId: PlanId,
    expectedPriceMinor: number
  ): Promise<
    | {
        ok: true;
        snapshot: {
          planId: PlanId;
          whopPlanId: string;
          productId: string | null;
          currency: string;
          billingType: string | null;
          billingPeriodDays: number | null;
          priceMinor: number;
          verifiedAt: string;
        };
      }
    | { ok: false; error: string }
  > {
    const cfg = getWhopEnvConfig();
    const whopPlanId = getWhopPlanIdForPlan(planId);
    if (!whopPlanId) {
      return { ok: false, error: `No Whop variant mapped for plan "${planId}".` };
    }
    try {
      const client = this.getClient();
      const variant = await client.variants.retrieve({ id: whopPlanId });
      const rawVar = variant as unknown as {
        product_id?: string | null;
        product?: { id?: string } | null;
        currency?: string | null;
        billing_type?: string | null;
        billing_period?: number | null;
        renewal_price?: number | string | null;
      };
      const actualMinor = parseDecimalMoneyToMinor(String(rawVar.renewal_price ?? 0), 2);
      if (actualMinor !== Math.trunc(expectedPriceMinor)) {
        return {
          ok: false,
          error: `Price drift detected: server expects ${expectedPriceMinor} cents but Whop variant charges ${actualMinor} cents. Sync WHOP_PRICES_JSON with Whop before taking payment.`,
        };
      }
      const productId =
        typeof rawVar.product_id === 'string'
          ? rawVar.product_id
          : typeof rawVar.product?.id === 'string'
          ? rawVar.product.id
          : null;
      if (cfg.productId && productId && productId !== cfg.productId) {
        return {
          ok: false,
          error: `Product mismatch: Whop variant "${whopPlanId}" belongs to "${productId}", expected "${cfg.productId}".`,
        };
      }
      const currency = String(rawVar.currency || 'usd').toUpperCase();
      if (currency !== 'USD') {
        return {
          ok: false,
          error: `Currency mismatch: Whop variant "${whopPlanId}" uses "${currency}", expected USD.`,
        };
      }
      const billingType = rawVar.billing_type ? String(rawVar.billing_type).toLowerCase() : null;
      if (billingType && billingType !== 'renewal' && billingType !== 'recurring') {
        return {
          ok: false,
          error: `Billing type mismatch: Whop variant "${whopPlanId}" is "${billingType}", expected recurring renewal.`,
        };
      }
      const billingPeriodDays =
        typeof rawVar.billing_period === 'number' && Number.isFinite(rawVar.billing_period)
          ? rawVar.billing_period
          : null;
      if (billingPeriodDays !== null && (billingPeriodDays < 28 || billingPeriodDays > 32)) {
        return {
          ok: false,
          error: `Billing period mismatch: Whop variant "${whopPlanId}" bills every ${billingPeriodDays} days, expected monthly (28–32 days).`,
        };
      }
      return {
        ok: true,
        snapshot: {
          planId,
          whopPlanId,
          productId,
          currency,
          billingType,
          billingPeriodDays,
          priceMinor: actualMinor,
          verifiedAt: new Date().toISOString(),
        },
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to verify Whop variant snapshot.',
      };
    }
  }

  /**
   * Verifies a single Whop variant's renewal price & snapshot match the server-computed expected values.
   */
  async verifyPlanVariantPrice(
    planId: PlanId,
    expectedPriceMinor: number
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const res = await this.verifyPlanVariantSnapshot(planId, expectedPriceMinor);
    return res.ok ? { ok: true } : res;
  }

  /**
   * Verifies via official Whop Variants API that all 6 paid recurring `plan_...` IDs
   * belong to the single `WHOP_PRODUCT_ID`, use USD monthly renewal billing, and match
   * the server-authoritative catalog prices. `WHOP_PLAN_ID_FREE` is OPTIONAL (Free
   * activates internally without Whop checkout) and is validated only if configured.
   */
  async verifyCatalogVariantsAgainstProduct(): Promise<ProductCatalogVerificationResult> {
    const cfg = getWhopEnvConfig();
    const missingConfigVars = this.getMissingConfigVars();
    const missingPlanVars = this.getMissingPlanMappings({ includeFree: false });
    const allMissing = [...missingConfigVars, ...missingPlanVars];

    // Hard-stop only if WHOP_API_KEY itself is missing (cannot read Whop API without it)
    if (!cfg.apiKey) {
      return {
        ok: false,
        blocked: true,
        productName: WHOP_PRODUCT_NAME,
        productIdConfigured: Boolean(cfg.productId),
        discoveredProductIds: [],
        checkedCount: 0,
        variants: [],
        issues: [],
        missingConfigVars: allMissing,
      };
    }

    const client = this.getClient();
    const issues: VariantIntegrityIssue[] = [];
    const variants: VariantInspectionItem[] = [];
    const discoveredProductIdSet = new Set<string>();
    let checkedCount = 0;

    for (const basePlan of PLAN_CATALOG) {
      const plan = resolvePlanById(basePlan.planId)!;
      const whopPlanId = getWhopPlanIdForPlan(plan.planId);
      if (!whopPlanId) {
        if (plan.isFree) {
          // WHOP_PLAN_ID_FREE is optional because Free activates internally without Whop checkout.
          continue;
        }
        issues.push({ planId: plan.planId, whopPlanId: null, reason: `Missing ${plan.whopPlanEnvVar}` });
        variants.push({
          planId: plan.planId,
          whopPlanId: null,
          productId: null,
          expectedPriceMinor: plan.monthlyPriceMinor,
          actualPriceMinor: null,
          currency: null,
          billingType: null,
          billingPeriodDays: null,
          ok: false,
          reason: `Missing ${plan.whopPlanEnvVar}`,
        });
        continue;
      }
      try {
        const variant = await client.variants.retrieve({ id: whopPlanId });
        checkedCount += 1;
        const productId =
          variant.product && typeof variant.product.id === 'string' ? variant.product.id : null;
        if (productId) {
          discoveredProductIdSet.add(productId);
        }
        const billingType = String(variant.billing_type || '');
        const billingPeriodDays = variant.billing_period ?? null;
        const actualCurrency = String(variant.currency || '').toUpperCase() || null;
        const actualPriceMinor = parseDecimalMoneyToMinor(
          String((plan.isFree ? variant.initial_price : variant.renewal_price) ?? 0),
          2
        );
        const expectedProductId = cfg.productId || productId || '';
        const check = validateWhopVariantSpec({
          planId: plan.planId,
          expectedProductId,
          expectedPriceMinor: plan.monthlyPriceMinor,
          isFree: plan.isFree,
          variant: {
            id: variant.id,
            productId,
            billingType,
            billingPeriodDays,
            renewalPrice: Number(variant.renewal_price ?? 0),
            initialPrice: Number(variant.initial_price ?? 0),
            currency: String(variant.currency || ''),
          },
        });
        const reason = check.ok ? null : check.reason;
        if (!check.ok) {
          issues.push({ planId: plan.planId, whopPlanId, reason: check.reason });
        }
        variants.push({
          planId: plan.planId,
          whopPlanId,
          productId,
          expectedPriceMinor: plan.monthlyPriceMinor,
          actualPriceMinor,
          currency: actualCurrency,
          billingType: billingType || null,
          billingPeriodDays,
          ok: check.ok,
          reason,
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Failed to retrieve variant from Whop.';
        issues.push({ planId: plan.planId, whopPlanId, reason });
        variants.push({
          planId: plan.planId,
          whopPlanId,
          productId: null,
          expectedPriceMinor: plan.monthlyPriceMinor,
          actualPriceMinor: null,
          currency: null,
          billingType: null,
          billingPeriodDays: null,
          ok: false,
          reason,
        });
      }
    }

    const discoveredProductIds = Array.from(discoveredProductIdSet);
    if (!cfg.productId && discoveredProductIds.length > 1) {
      issues.push({
        planId: 'free',
        whopPlanId: null,
        reason: `Configured variants belong to multiple Whop products (${discoveredProductIds.join(', ')}); all variants must belong to ONE product.`,
      });
    }

    const hasMissingConfig = allMissing.length > 0;
    return {
      ok: !hasMissingConfig && issues.length === 0,
      blocked: hasMissingConfig,
      productName: WHOP_PRODUCT_NAME,
      productIdConfigured: Boolean(cfg.productId),
      discoveredProductIds,
      checkedCount,
      variants,
      issues,
      missingConfigVars: allMissing,
    };
  }
}

export function getPaymentProviderAdapter(): WhopPaymentAdapter {
  return new WhopPaymentAdapter();
}
