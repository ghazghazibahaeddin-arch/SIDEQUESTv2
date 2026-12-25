export type ResourceVisibility = 'public' | 'private' | 'paid';

export interface ResourceAccessCandidate {
  id: number;
  developerId: number;
  organizationId: number | null;
  visibility?: string | null;
  requiresEntitlement?: boolean | null;
  priceMinor?: number | null;
  planTierRequired?: string | null;
}

export interface CallerAccessContext {
  id: number;
  roles: string[];
  accountStatus?: string | null;
  isOrgMember?: boolean;
}

export interface ResourceEntitlementRecord {
  userId: number | null;
  organizationId: number | null;
  status: string; // 'active' | 'revoked' | 'expired'
  expiresAt: Date | string | null;
}

export interface ResourceDownloadDecision {
  allowed: boolean;
  httpStatus: 200 | 401 | 403;
  reason:
    | 'public_open'
    | 'resource_owner'
    | 'organization_member'
    | 'platform_admin'
    | 'active_entitlement'
    | 'subscription_plan'
    | 'auth_required'
    | 'account_restricted'
    | 'entitlement_required'
    | 'entitlement_expired'
    | 'private_forbidden';
  message: string;
}

export function normalizeResourceVisibility(value: unknown): ResourceVisibility {
  if (value === 'private' || value === 'paid') return value;
  return 'public';
}

export function isPlatformAdminOnly(roles?: string[] | null): boolean {
  return Array.isArray(roles) && roles.includes('SIDEQUEST Administrator');
}

export function isEntitlementActive(
  entitlement: ResourceEntitlementRecord,
  nowMs: number = Date.now()
): 'active' | 'revoked' | 'expired' {
  if (entitlement.status === 'revoked') return 'revoked';
  if (entitlement.status === 'expired') return 'expired';
  if (entitlement.expiresAt) {
    const exp =
      entitlement.expiresAt instanceof Date
        ? entitlement.expiresAt.getTime()
        : Date.parse(String(entitlement.expiresAt));
    if (Number.isFinite(exp) && exp <= nowMs) {
      return 'expired';
    }
  }
  return entitlement.status === 'active' ? 'active' : 'revoked';
}

/**
 * Pure, server-authoritative download access policy for resource releases.
 * Fails closed: anonymous users can ONLY download explicitly public, free,
 * non-entitlement-gated releases.
 */
export function evaluateResourceDownloadAccess(input: {
  resource: ResourceAccessCandidate;
  caller: CallerAccessContext | null;
  entitlements?: ResourceEntitlementRecord[];
  activePlanTier?: string | null;
  nowMs?: number;
}): ResourceDownloadDecision {
  const { resource, caller, entitlements = [], activePlanTier = null, nowMs = Date.now() } = input;
  const visibility = normalizeResourceVisibility(resource.visibility);
  const priceMinor = Math.max(0, Number(resource.priceMinor || 0));
  const requiresGate =
    visibility === 'private' ||
    visibility === 'paid' ||
    Boolean(resource.requiresEntitlement) ||
    priceMinor > 0 ||
    Boolean(resource.planTierRequired);

  if (caller && caller.accountStatus && caller.accountStatus !== 'active') {
    return {
      allowed: false,
      httpStatus: 403,
      reason: 'account_restricted',
      message: 'Your account is currently suspended or banned and cannot download resource packages.',
    };
  }

  // Open public download ONLY when explicitly public and not gated by entitlement/price/plan.
  if (!requiresGate && visibility === 'public') {
    return {
      allowed: true,
      httpStatus: 200,
      reason: 'public_open',
      message: 'Public resource download permitted.',
    };
  }

  if (!caller) {
    return {
      allowed: false,
      httpStatus: 401,
      reason: 'auth_required',
      message: 'Authentication is required to access this private or paid resource release.',
    };
  }

  if (isPlatformAdminOnly(caller.roles)) {
    return {
      allowed: true,
      httpStatus: 200,
      reason: 'platform_admin',
      message: 'Platform administrator download authorized.',
    };
  }

  if (resource.developerId === caller.id) {
    return {
      allowed: true,
      httpStatus: 200,
      reason: 'resource_owner',
      message: 'Resource owner download authorized.',
    };
  }

  if (resource.organizationId && caller.isOrgMember) {
    return {
      allowed: true,
      httpStatus: 200,
      reason: 'organization_member',
      message: 'Organization team download authorized.',
    };
  }

  // Check explicit entitlements (user-scoped or caller's org-scoped)
  let sawExpired = false;
  for (const ent of entitlements) {
    const state = isEntitlementActive(ent, nowMs);
    if (state === 'active') {
      return {
        allowed: true,
        httpStatus: 200,
        reason: 'active_entitlement',
        message: 'Verified license/entitlement download authorized.',
      };
    }
    if (state === 'expired') {
      sawExpired = true;
    }
  }

  // Check required subscription plan rank (supports both 7-plan IDs and legacy starter/pro/business)
  if (resource.planTierRequired && activePlanTier && priceMinor === 0) {
    const rank: Record<string, number> = {
      free: 0,
      starter: 0,
      player_plus: 1,
      creator: 2,
      community: 3,
      developer: 4,
      pro: 4,
      server: 5,
      business: 6,
    };
    const callerRank = rank[String(activePlanTier).toLowerCase()] ?? 0;
    const reqRank = rank[String(resource.planTierRequired).toLowerCase()] ?? 99;
    if (callerRank >= reqRank) {
      return {
        allowed: true,
        httpStatus: 200,
        reason: 'subscription_plan',
        message: 'Subscription plan download authorized.',
      };
    }
  }

  if (sawExpired) {
    return {
      allowed: false,
      httpStatus: 403,
      reason: 'entitlement_expired',
      message: 'Your license or subscription entitlement for this resource has expired.',
    };
  }

  if (visibility === 'paid' || priceMinor > 0 || resource.requiresEntitlement || resource.planTierRequired) {
    return {
      allowed: false,
      httpStatus: 403,
      reason: 'entitlement_required',
      message: 'A valid license, purchase, or active plan entitlement is required to download this release.',
    };
  }

  return {
    allowed: false,
    httpStatus: 403,
    reason: 'private_forbidden',
    message: 'This resource release is private and restricted to authorized team members.',
  };
}
