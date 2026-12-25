import { evaluateFiveMDirectCommerceGate } from './cfx-policy-gate.ts';
import {
  FIVEM_RESOURCE_CURRENCY,
  FIVEM_RESOURCE_PRICE_MINOR,
  type CfxApprovalRecord,
} from './types.ts';

export interface ResourceCheckoutRequest {
  userId: number;
  workspaceType: 'personal' | 'server' | 'organization';
  workspaceId: number;
  resourceSlug: string;
  /** Ignored intentionally — server ALWAYS enforces canonical $15 USD (1500 cents). */
  clientSubmittedPriceMinor?: unknown;
  /** Ignored intentionally — server ALWAYS maps product/variant from authoritative backend catalog. */
  clientSubmittedVariantId?: unknown;
}

export interface ResourceCheckoutResult {
  allowed: boolean;
  httpStatus: 200 | 403 | 501;
  status: 'BLOCKED_PENDING_CFX_APPROVAL' | 'SANDBOX_ONLY_NOT_ENABLED';
  priceMinor: 1500;
  currency: 'USD';
  resourceSlug: string;
  error: string;
  blockingReasons: string[];
  checkoutUrl: null;
  licenseIssued: false;
  cfxEntitlementGranted: false;
}

/**
 * Conditional Direct Whop One-Time Checkout Guard for FiveM Resources.
 *
 * Strictly enforces:
 * - Server-authoritative price ($15.00 USD = 1500 cents). Client price/variant inputs are ignored.
 * - Both Cfx policy gates + valid written Approval Record MUST pass before any Whop checkout
 *   session is ever created.
 * - Zero fake checkout success, zero fake license key, zero fabricated Cfx Asset Entitlement.
 */
export async function attemptFiveMResourceDirectCheckout(
  req: ResourceCheckoutRequest,
  approvalRecord: CfxApprovalRecord | null = null
): Promise<ResourceCheckoutResult> {
  const gate = evaluateFiveMDirectCommerceGate(approvalRecord);

  if (gate.status === 'BLOCKED_PENDING_CFX_APPROVAL') {
    return {
      allowed: false,
      httpStatus: 403,
      status: 'BLOCKED_PENDING_CFX_APPROVAL',
      priceMinor: FIVEM_RESOURCE_PRICE_MINOR,
      currency: FIVEM_RESOURCE_CURRENCY,
      resourceSlug: req.resourceSlug,
      error:
        'Direct Whop purchase for FiveM resources is disabled pending written Cfx.re/Rockstar approval covering both payment method and non-Tebex Asset Escrow distribution.',
      blockingReasons: gate.blockingReasons,
      checkoutUrl: null,
      licenseIssued: false,
      cfxEntitlementGranted: false,
    };
  }

  // Even when future approvals exist, live checkout requires explicit per-resource Whop variant
  // configuration and Sandbox sign-off. Do not emit fabricated URLs or entitlements.
  return {
    allowed: false,
    httpStatus: 501,
    status: 'SANDBOX_ONLY_NOT_ENABLED',
    priceMinor: FIVEM_RESOURCE_PRICE_MINOR,
    currency: FIVEM_RESOURCE_CURRENCY,
    resourceSlug: req.resourceSlug,
    error:
      'Approval record validated, but per-resource Whop one-time variant mapping and Sandbox sign-off are not yet wired to live checkout.',
    blockingReasons: ['Per-resource Whop one-time checkout variant must be configured server-side in Sandbox first.'],
    checkoutUrl: null,
    licenseIssued: false,
    cfxEntitlementGranted: false,
  };
}
