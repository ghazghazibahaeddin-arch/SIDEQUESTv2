export type CommerceProductClass =
  | 'saas_subscription'
  | 'digital_tool'
  | 'fivem_resource_purchase'
  | 'cfx_asset_entitlement';

export type CommerceReadinessStatus =
  | 'DRAFT'
  | 'DEVELOPMENT'
  | 'TESTING'
  | 'READY_FOR_REVIEW'
  | 'BLOCKED_PENDING_CFX_APPROVAL'
  | 'READY_FOR_AUTHORIZED_DISTRIBUTION'
  | 'PUBLISHED';

export interface CfxApprovalRecord {
  id: string;
  approvalAuthority: string; // e.g., 'Cfx.re / Rockstar Games Legal'
  writtenApprovalReference: string; // e.g., written case/letter ID
  approvalDate: string; // ISO date
  approvedPaymentMethod: string; // e.g., 'whop_one_time_usd'
  approvedDistributionMethod: string; // e.g., 'cfx_portal_escrow' | 'authorized_direct'
  approvedProductScope: string; // e.g., 'all_original_sidequest_resources' | 'sq_startup_planner'
  expiryOrReviewDate: string | null; // ISO date or null
  internalReviewer: string;
  coversWhopPayment: boolean;
  coversNonTebexEscrowDistribution: boolean;
}

export interface CfxPolicyGateEvaluation {
  directWhopPaymentEnvFlag: boolean;
  nonTebexDistributionEnvFlag: boolean;
  hasValidWhopPaymentApproval: boolean;
  hasValidEscrowDistributionApproval: boolean;
  directWhopSaleAllowed: boolean;
  nonTebexEscrowDistributionAllowed: boolean;
  status: 'BLOCKED_PENDING_CFX_APPROVAL' | 'APPROVED_FOR_SANDBOX_REVIEW';
  blockingReasons: string[];
  activeApprovalRecord: CfxApprovalRecord | null;
  evaluatedAt: string;
  officialPolicySummary: string;
}

export interface FileProtectionEntry {
  path: string;
  extension: string;
  classification:
    | 'escrow_supported_lua'
    | 'escrow_supported_model'
    | 'escrow_ignored_editable'
    | 'unencrypted_nui'
    | 'unencrypted_config_or_data'
    | 'unencrypted_docs'
    | 'unsupported_runtime'
    | 'other_unencrypted';
  entersAssetEscrow: boolean;
  reason: string;
}

export interface CodeProtectionReport {
  overallProtectionLevel: 'escrow_candidate_partial' | 'unencrypted_only' | 'secret_leak_detected';
  badgeLabel: 'Escrow Eligible (Partial)' | 'Unencrypted / Config Only' | 'Action Required: Secret Found';
  neverClaimFullyUnbreakable: true;
  escrowEligibleCount: number;
  unencryptedCount: number;
  ignoredEditableCount: number;
  nuiUnencryptedCount: number;
  secretFindings: { file: string; line: number; rule: string }[];
  files: FileProtectionEntry[];
  notes: string[];
  legacySupportNote: string;
  enhancedSupportNote: string;
}

export interface FutureWhopLicensePolicy {
  active: boolean;
  blockedReason: string;
  supplementaryOnly: true;
  replacesCfxEntitlement: false;
  clientSideVerificationAllowed: false;
  whopApiKeyInClientAllowed: false;
  storeRawKeyAtRest: false;
  ipOnlyLockAllowed: false;
  vpsTransferResetSupported: true;
  auditLogRequired: true;
}

export const FIVEM_RESOURCE_PRICE_MINOR = 1500; // $15.00 USD — server-authoritative ONLY
export const FIVEM_RESOURCE_CURRENCY = 'USD' as const;
