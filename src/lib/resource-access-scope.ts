import { and, eq, inArray, or } from 'drizzle-orm';
import { db } from '@/src/db/index.ts';
import { resourceEntitlements } from '@/src/db/schema.ts';
import { pickScopedDownloadPlan, resolveUserScopedPlansByTenant } from '@/src/lib/billing/entitlements.ts';
import type { PlanId } from '@/src/lib/billing/catalog.ts';
import {
  evaluateResourceDownloadAccess,
  isPlatformAdminOnly,
  normalizeResourceVisibility,
  type ResourceAccessCandidate,
  type ResourceEntitlementRecord,
} from '@/src/lib/resource-access.ts';

export interface ResourceScopeCaller {
  id: number;
  roles: string[];
  accountStatus?: string | null;
}

export interface ResourceScopeContext {
  caller: ResourceScopeCaller | null;
  orgIds: Set<number>;
  managerOrgIds: Set<number>;
  /** Strictly caller's personal subscription plan (never aggregated across orgs). */
  activePlanTier: string | null;
  /** Per-organization active subscription plans keyed by organizationId. */
  orgPlanById?: Map<number, PlanId>;
  entitlementsByResourceId: Map<number, ResourceEntitlementRecord[]>;
}

/**
 * Explicitly public community check. Unknown, null, invite_only, and private fail closed.
 */
export function isPublicCommunity(community: { visibility?: string | null } | null | undefined): boolean {
  return Boolean(community && community.visibility === 'public');
}

/**
 * Explicitly public and active campaign check within start/end window.
 */
export function isPublicActiveCampaign(
  campaign: {
    status?: string | null;
    startDate?: Date | string | null;
    endDate?: Date | string | null;
  } | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!campaign || campaign.status !== 'active') return false;
  if (campaign.startDate) {
    const startMs =
      campaign.startDate instanceof Date ? campaign.startDate.getTime() : Date.parse(String(campaign.startDate));
    if (Number.isFinite(startMs) && startMs > nowMs) return false;
  }
  if (campaign.endDate) {
    const endMs =
      campaign.endDate instanceof Date ? campaign.endDate.getTime() : Date.parse(String(campaign.endDate));
    if (Number.isFinite(endMs) && endMs < nowMs) return false;
  }
  return true;
}

/**
 * True if an event is publicly discoverable (global event or tied to an explicitly public community).
 */
export function isPublicEvent(
  event: { communityId?: number | null },
  publicCommunityIds: Set<number>
): boolean {
  if (event.communityId === null || event.communityId === undefined) return true;
  return publicCommunityIds.has(event.communityId);
}

/**
 * True if a resource can be downloaded/inspected anonymously (explicitly public, free, non-gated).
 */
export function isOpenPublicResource(resource: {
  visibility?: string | null;
  requiresEntitlement?: boolean | null;
  priceMinor?: number | null;
  planTierRequired?: string | null;
}): boolean {
  const vis = normalizeResourceVisibility(resource.visibility);
  const price = Math.max(0, Number(resource.priceMinor || 0));
  return (
    vis === 'public' &&
    !resource.requiresEntitlement &&
    price === 0 &&
    !resource.planTierRequired
  );
}

/**
 * Loads active entitlements and effective download plan for a caller once per request.
 */
export async function buildCallerResourceScopeContext(
  caller: ResourceScopeCaller | null,
  orgIds: Set<number>,
  managerOrgIds: Set<number>
): Promise<ResourceScopeContext> {
  const entitlementsByResourceId = new Map<number, ResourceEntitlementRecord[]>();
  if (!caller || (caller.accountStatus && caller.accountStatus !== 'active')) {
    return {
      caller,
      orgIds,
      managerOrgIds,
      activePlanTier: null,
      entitlementsByResourceId,
    };
  }

  const orgIdArr = Array.from(orgIds);
  const entCond =
    orgIdArr.length > 0
      ? or(eq(resourceEntitlements.userId, caller.id), inArray(resourceEntitlements.organizationId, orgIdArr))
      : eq(resourceEntitlements.userId, caller.id);

  const [entRows, scopedPlans] = await Promise.all([
    db
      .select({
        resourceId: resourceEntitlements.resourceId,
        userId: resourceEntitlements.userId,
        organizationId: resourceEntitlements.organizationId,
        status: resourceEntitlements.status,
        expiresAt: resourceEntitlements.expiresAt,
      })
      .from(resourceEntitlements)
      .where(and(eq(resourceEntitlements.status, 'active'), entCond)),
    resolveUserScopedPlansByTenant(caller.id, orgIdArr),
  ]);

  for (const row of entRows) {
    const existing = entitlementsByResourceId.get(row.resourceId) || [];
    existing.push({
      userId: row.userId,
      organizationId: row.organizationId,
      status: row.status,
      expiresAt: row.expiresAt,
    });
    entitlementsByResourceId.set(row.resourceId, existing);
  }

  return {
    caller,
    orgIds,
    managerOrgIds,
    activePlanTier: scopedPlans.personalPlanId,
    orgPlanById: scopedPlans.orgPlanById,
    entitlementsByResourceId,
  };
}

/**
 * Determines whether a resource should appear in catalog/storefront listings (`visibleResourceIds`)
 * vs. whether its full technical details, releases, QA, benchmarks, and downloads are unlocked
 * (`accessibleResourceIds`).
 */
export function resolveResourceVisibilityAndAccess<T extends ResourceAccessCandidate>(
  allResources: T[],
  ctx: ResourceScopeContext,
  nowMs: number = Date.now()
): {
  visibleResourceIds: Set<number>;
  accessibleResourceIds: Set<number>;
} {
  const visibleResourceIds = new Set<number>();
  const accessibleResourceIds = new Set<number>();
  const isAdmin = Boolean(ctx.caller && isPlatformAdminOnly(ctx.caller.roles));

  for (const res of allResources) {
    const vis = normalizeResourceVisibility(res.visibility);
    const isOrgMember = Boolean(res.organizationId && ctx.managerOrgIds.has(res.organizationId));
    const perResourcePlanTier = pickScopedDownloadPlan({
      personalPlanId: (ctx.activePlanTier || 'free') as PlanId,
      resourceOrganizationId: res.organizationId,
      orgPlanByOrgId: ctx.orgPlanById ?? new Map<number, PlanId>(),
      activeOrgIds: Array.from(ctx.orgIds),
    });
    const decision = evaluateResourceDownloadAccess({
      resource: res,
      caller: ctx.caller
        ? {
            id: ctx.caller.id,
            roles: ctx.caller.roles,
            accountStatus: ctx.caller.accountStatus,
            isOrgMember,
          }
        : null,
      entitlements: ctx.entitlementsByResourceId.get(res.id) || [],
      activePlanTier: perResourcePlanTier,
      nowMs,
    });

    if (decision.allowed) {
      visibleResourceIds.add(res.id);
      accessibleResourceIds.add(res.id);
      continue;
    }

    // Storefront card visibility for explicitly public or paid resources (sensitive technical details
    // are redacted via sanitizeResourceForStorefront; private or unknown visibility stays completely hidden).
    if (vis === 'public' || vis === 'paid' || isAdmin) {
      visibleResourceIds.add(res.id);
    }
  }

  return { visibleResourceIds, accessibleResourceIds };
}

/**
 * Redacts private guides, repo links, support/install URLs, and raw acquisition URLs
 * on storefront-only (locked paid/gated public) resource cards.
 */
export function sanitizeResourceForStorefront<
  T extends {
    id: number;
    visibility?: string | null;
    installGuide?: string | null;
    configGuide?: string | null;
    requirements?: string | null;
    documentationUrl?: string | null;
    supportUrl?: string | null;
    officialAcquisitionUrl?: string | null;
    githubRepo?: string | null;
    dependencySpecs?: unknown;
  },
>(resource: T, hasFullAccess: boolean): T & { accessLocked: boolean; visibility: 'public' | 'private' | 'paid' } {
  const normalizedVisibility = normalizeResourceVisibility(resource.visibility);
  if (hasFullAccess) {
    return {
      ...resource,
      visibility: normalizedVisibility,
      accessLocked: false,
    };
  }
  return {
    ...resource,
    visibility: normalizedVisibility,
    installGuide: '',
    configGuide: '',
    requirements: '',
    documentationUrl: null,
    supportUrl: null,
    officialAcquisitionUrl: null,
    githubRepo: null,
    dependencySpecs: [],
    accessLocked: true,
  };
}
