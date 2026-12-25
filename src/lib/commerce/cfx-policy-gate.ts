import type {
  CfxApprovalRecord,
  CfxPolicyGateEvaluation,
  CommerceReadinessStatus,
} from './types.ts';

function parseEnvBooleanFalseByDefault(name: string): boolean {
  const val = (process.env[name] || '').trim().toLowerCase();
  return val === 'true';
}

export function isCompleteApprovalRecord(record: CfxApprovalRecord | null | undefined): boolean {
  if (!record || typeof record !== 'object') return false;
  const requiredStrings = [
    record.approvalAuthority,
    record.writtenApprovalReference,
    record.approvalDate,
    record.approvedPaymentMethod,
    record.approvedDistributionMethod,
    record.approvedProductScope,
    record.internalReviewer,
  ];
  if (requiredStrings.some((v) => typeof v !== 'string' || v.trim().length < 3)) {
    return false;
  }
  const approvalDateMs = Date.parse(record.approvalDate);
  if (!Number.isFinite(approvalDateMs)) return false;

  if (record.expiryOrReviewDate) {
    const expiryMs = Date.parse(record.expiryOrReviewDate);
    if (!Number.isFinite(expiryMs) || expiryMs <= Date.now()) {
      return false;
    }
  }
  return true;
}

/**
 * Evaluates BOTH independent Cfx.re / Rockstar legal policy gates.
 *
 * Non-negotiable safeguards:
 * 1. Both env feature gates default strictly to FALSE.
 * 2. Even setting env booleans to TRUE is NEVER sufficient on its own —
 *    a complete, non-expired written CfxApprovalRecord is MANDATORY.
 * 3. Approval for Whop payment (A) and approval for non-Tebex Escrow distribution (B)
 *    are tracked and enforced separately. One NEVER implies the other.
 * 4. Browser/user requests can NEVER toggle or override these gates.
 */
export function evaluateFiveMDirectCommerceGate(
  approvalRecord: CfxApprovalRecord | null = null,
  envOverrides?: {
    paymentFlag?: boolean;
    distributionFlag?: boolean;
  }
): CfxPolicyGateEvaluation {
  const directWhopPaymentEnvFlag =
    envOverrides?.paymentFlag ??
    parseEnvBooleanFalseByDefault('FIVEM_DIRECT_WHOP_PAYMENT_APPROVED');

  const nonTebexDistributionEnvFlag =
    envOverrides?.distributionFlag ??
    parseEnvBooleanFalseByDefault('FIVEM_NON_TEBEX_ESCROW_DISTRIBUTION_APPROVED');

  const recordValid = isCompleteApprovalRecord(approvalRecord);
  const blockingReasons: string[] = [];

  if (!directWhopPaymentEnvFlag) {
    blockingReasons.push('FIVEM_DIRECT_WHOP_PAYMENT_APPROVED is FALSE (default).');
  }
  if (!nonTebexDistributionEnvFlag) {
    blockingReasons.push('FIVEM_NON_TEBEX_ESCROW_DISTRIBUTION_APPROVED is FALSE (default).');
  }
  if (!approvalRecord) {
    blockingReasons.push('No written Cfx.re/Rockstar Approval Record is present.');
  } else if (!recordValid) {
    blockingReasons.push('Approval Record is incomplete or past its expiry/review date.');
  }

  const hasValidWhopPaymentApproval = Boolean(
    recordValid && approvalRecord?.coversWhopPayment
  );
  const hasValidEscrowDistributionApproval = Boolean(
    recordValid && approvalRecord?.coversNonTebexEscrowDistribution
  );

  if (approvalRecord && recordValid && !hasValidWhopPaymentApproval) {
    blockingReasons.push('Approval Record does not explicitly approve Whop as a payment method for FiveM resources.');
  }
  if (approvalRecord && recordValid && !hasValidEscrowDistributionApproval) {
    blockingReasons.push('Approval Record does not explicitly approve non-Tebex Cfx Asset Escrow distribution.');
  }

  const directWhopSaleAllowed = directWhopPaymentEnvFlag && hasValidWhopPaymentApproval;
  const nonTebexEscrowDistributionAllowed =
    nonTebexDistributionEnvFlag && hasValidEscrowDistributionApproval;

  const bothAllowed = directWhopSaleAllowed && nonTebexEscrowDistributionAllowed;

  return {
    directWhopPaymentEnvFlag,
    nonTebexDistributionEnvFlag,
    hasValidWhopPaymentApproval,
    hasValidEscrowDistributionApproval,
    directWhopSaleAllowed,
    nonTebexEscrowDistributionAllowed,
    status: bothAllowed ? 'APPROVED_FOR_SANDBOX_REVIEW' : 'BLOCKED_PENDING_CFX_APPROVAL',
    blockingReasons,
    activeApprovalRecord: recordValid ? approvalRecord : null,
    evaluatedAt: new Date().toISOString(),
    officialPolicySummary:
      'Official Cfx.re documentation designates Tebex as the exclusive FiveM monetization partner and ties Cfx Asset Escrow distribution to Tebex packages. Direct Whop sales and non-Tebex Escrow distribution stay hard-blocked until written Cfx.re/Rockstar approval covers both requirements independently.',
  };
}

export function canTransitionResourceToPublished(input: {
  currentStatus: CommerceReadinessStatus;
  paymentPolicyApproved: boolean;
  distributionPolicyApproved: boolean;
  codeProtectionReviewed: boolean;
  hasSecretLeaks: boolean;
  fxServerVerified: boolean;
}): { allowed: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!input.paymentPolicyApproved) {
    reasons.push('Payment policy gate is not approved with a written Cfx/Rockstar Approval Record.');
  }
  if (!input.distributionPolicyApproved) {
    reasons.push('Distribution policy gate is not approved for the chosen distribution channel.');
  }
  if (!input.codeProtectionReviewed) {
    reasons.push('Code protection / Asset Escrow file classification report is incomplete.');
  }
  if (input.hasSecretLeaks) {
    reasons.push('Resource contains detected hardcoded secret(s) or webhook URL(s).');
  }
  if (!input.fxServerVerified) {
    reasons.push('Resource has not passed real staging FXServer boot and runtime verification.');
  }
  return {
    allowed: reasons.length === 0,
    reasons,
  };
}

export function getFutureWhopLicensePolicy(gate: CfxPolicyGateEvaluation) {
  return {
    active: false as const, // Remains inactive until legal approval AND sandbox sign-off
    blockedReason:
      gate.status === 'BLOCKED_PENDING_CFX_APPROVAL'
        ? 'BLOCKED_PENDING_CFX_APPROVAL — Whop License Keys cannot be activated for FiveM resources without written Cfx/Rockstar authorization.'
        : 'Pending explicit operator sandbox activation.',
    supplementaryOnly: true as const,
    replacesCfxEntitlement: false as const,
    clientSideVerificationAllowed: false as const,
    whopApiKeyInClientAllowed: false as const,
    storeRawKeyAtRest: false as const,
    ipOnlyLockAllowed: false as const,
    vpsTransferResetSupported: true as const,
    auditLogRequired: true as const,
  };
}
