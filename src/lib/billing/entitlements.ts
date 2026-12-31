import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/src/db/index.ts';
import {
  billingSubscriptions,
  communities,
  communityMembers,
  organizationMembers,
  organizations,
  servers,
} from '@/src/db/schema.ts';
import {
  getPlanRank,
  getQuotaLimitForPlan,
  isValidPlanId,
  type BillingWorkspaceScope,
  type PlanId,
} from './catalog.ts';
import { hasActiveEntitlementPeriod, resolveActiveCycleWindow } from './integrity.ts';

export type LegacyOrgPlan = 'free' | 'pro' | 'enterprise';

/**
 * Maps one of the 7 authoritative billing plans to the legacy `organizations.plan` column
 * kept solely for backwards compatibility with older UI displays/queries.
 */
export function mapPlanIdToLegacyOrgPlan(planId: PlanId | string | null | undefined): LegacyOrgPlan {
  const clean = String(planId || '').trim().toLowerCase();
  if (clean === 'business' || clean === 'enterprise') return 'enterprise';
  if (clean === 'developer' || clean === 'server' || clean === 'pro') return 'pro';
  return 'free';
}

/**
 * Picks the highest-ranked active plan from a set of candidate subscription rows.
 * Expired, revoked, refunded, disputed, or pending subscriptions are strictly ignored.
 */
export function pickHighestActivePlan(
  subs: ReadonlyArray<{
    catalogPriceId: string;
    tier?: string | null;
    status: string;
    currentPeriodEnd: Date | string | null;
  }>,
  nowMs: number = Date.now()
): PlanId {
  let best: PlanId = 'free';
  let bestRank = 0;
  for (const s of subs) {
    const endDate =
      s.currentPeriodEnd instanceof Date
        ? s.currentPeriodEnd
        : s.currentPeriodEnd
        ? new Date(s.currentPeriodEnd)
        : null;
    if (!hasActiveEntitlementPeriod({ status: s.status, currentPeriodEnd: endDate }, nowMs)) {
      continue;
    }
    const rawId = isValidPlanId(s.catalogPriceId)
      ? s.catalogPriceId
      : isValidPlanId(s.tier)
      ? s.tier
      : 'free';
    const rank = getPlanRank(rawId);
    if (rank > bestRank) {
      best = rawId;
      bestRank = rank;
    }
  }
  return best;
}

/**
 * Computes workspace-scoped eligibility roles for billing pricing display WITHOUT mutating
 * a user's global `users.roles` and NEVER allowing privilege escalation to Platform Admin.
 */
export function deriveWorkspaceEligibilityRoles(input: {
  baseRoles: string[];
  workspaceScope: BillingWorkspaceScope;
  isWorkspaceOwner: boolean;
  organizationType?: string | null;
}): string[] {
  const filtered = input.baseRoles.filter((r) => r !== 'SIDEQUEST Administrator');
  const roleSet = new Set<string>(filtered);
  if (input.isWorkspaceOwner) {
    if (input.workspaceScope === 'server') {
      roleSet.add('Server Owner');
    } else if (input.workspaceScope === 'community') {
      roleSet.add('Community Owner');
    } else if (input.workspaceScope === 'organization') {
      if (input.organizationType === 'managed_provider') {
        roleSet.add('Managed Provider');
      } else if (input.organizationType === 'dev_studio') {
        roleSet.add('Developer');
      } else if (input.organizationType === 'asset_studio') {
        roleSet.add('3D Artist');
      } else if (input.organizationType === 'creator_team') {
        roleSet.add('Creator');
      } else if (input.organizationType === 'community_org') {
        roleSet.add('Community Owner');
      }
    }
  }
  return Array.from(roleSet);
}

/**
 * Pure policy helper verifying whether a caller is entitled to a team-covered subscription plan
 * for resource downloads or workspace operations.
 * Denies unrelated users, removed/banned members, and expired/inactive subscriptions.
 */
export function evaluateWorkspaceTeamEntitlement(input: {
  isWorkspaceActive?: boolean;
  isActiveMember: boolean;
  isWorkspaceOwner: boolean;
  memberRole?: string | null;
  subscription: {
    ownerUserId: number;
    catalogPriceId: string;
    status: string;
    currentPeriodEnd: Date | string | null;
  } | null;
  nowMs?: number;
}): {
  entitled: boolean;
  effectivePlanId: PlanId;
  reason: 'owner_active_sub' | 'team_seat_active_sub' | 'free_tier' | 'workspace_inactive' | 'not_member' | 'subscription_inactive';
} {
  if (input.isWorkspaceActive === false) {
    return { entitled: false, effectivePlanId: 'free', reason: 'workspace_inactive' };
  }
  if (!input.isWorkspaceOwner && !input.isActiveMember) {
    return { entitled: false, effectivePlanId: 'free', reason: 'not_member' };
  }
  if (!input.subscription) {
    return { entitled: true, effectivePlanId: 'free', reason: 'free_tier' };
  }
  const endDate =
    input.subscription.currentPeriodEnd instanceof Date
      ? input.subscription.currentPeriodEnd
      : input.subscription.currentPeriodEnd
      ? new Date(input.subscription.currentPeriodEnd)
      : null;
  if (!hasActiveEntitlementPeriod({ status: input.subscription.status, currentPeriodEnd: endDate }, input.nowMs ?? Date.now())) {
    return { entitled: false, effectivePlanId: 'free', reason: 'subscription_inactive' };
  }
  const planId: PlanId = isValidPlanId(input.subscription.catalogPriceId)
    ? input.subscription.catalogPriceId
    : 'free';
  return {
    entitled: true,
    effectivePlanId: planId,
    reason: input.isWorkspaceOwner ? 'owner_active_sub' : 'team_seat_active_sub',
  };
}

export interface AuthoritativeWorkspaceEntitlement {
  exists: boolean;
  workspaceType: BillingWorkspaceScope;
  workspaceId: number;
  name: string;
  organizationType: string | null;
  billingOwnerId: number | null;
  isOwner: boolean;
  isActiveMember: boolean;
  planId: PlanId;
  legacyOrgPlan: LegacyOrgPlan;
  whiteLabelEnabled: boolean;
  seatLimit: number;
  serverLimit: number;
  subscription: typeof billingSubscriptions.$inferSelect | null;
  cycleStart: Date;
  cycleEnd: Date;
  cycleSource: 'subscription_period' | 'utc_calendar_month';
  inheritedFromOrganizationId: number | null;
}

/**
 * Single authoritative workspace entitlement resolver eliminating split-brain between
 * `billing_subscriptions` and legacy `organizations.plan`.
 */
export async function resolveWorkspaceEntitlement(input: {
  workspaceType: BillingWorkspaceScope;
  workspaceId: number;
  actorUserId?: number | null;
  now?: Date;
}): Promise<AuthoritativeWorkspaceEntitlement> {
  const now = input.now ?? new Date();
  const defaultWindow = resolveActiveCycleWindow(null, now);
  const emptyResult: AuthoritativeWorkspaceEntitlement = {
    exists: false,
    workspaceType: input.workspaceType,
    workspaceId: input.workspaceId,
    name: '',
    organizationType: null,
    billingOwnerId: null,
    isOwner: false,
    isActiveMember: false,
    planId: 'free',
    legacyOrgPlan: 'free',
    whiteLabelEnabled: false,
    seatLimit: getQuotaLimitForPlan('free', 'team_seats'),
    serverLimit: getQuotaLimitForPlan('free', 'servers'),
    subscription: null,
    cycleStart: defaultWindow.cycleStart,
    cycleEnd: defaultWindow.cycleEnd,
    cycleSource: defaultWindow.source,
    inheritedFromOrganizationId: null,
  };

  let name = '';
  let billingOwnerId: number | null = null;
  let organizationType: string | null = null;
  let isOwner = false;
  let isActiveMember = false;
  let parentOrgId: number | null = null;

  if (input.workspaceType === 'personal') {
    name = 'Personal Account';
    billingOwnerId = input.workspaceId;
    isOwner = input.actorUserId === input.workspaceId;
    isActiveMember = isOwner;
  } else if (input.workspaceType === 'organization') {
    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, input.workspaceId))
      .limit(1);
    if (!org) return emptyResult;
    name = org.name;
    billingOwnerId = org.ownerId;
    organizationType = org.type;
    if (input.actorUserId) {
      isOwner = org.ownerId === input.actorUserId;
      if (isOwner) {
        isActiveMember = true;
      } else {
        const [mem] = await db
          .select({ id: organizationMembers.id })
          .from(organizationMembers)
          .where(
            and(
              eq(organizationMembers.organizationId, org.id),
              eq(organizationMembers.userId, input.actorUserId)
            )
          )
          .limit(1);
        isActiveMember = Boolean(mem);
      }
    }
  } else if (input.workspaceType === 'server') {
    const [srv] = await db
      .select({
        id: servers.id,
        name: servers.name,
        ownerId: servers.ownerId,
        organizationId: servers.organizationId,
      })
      .from(servers)
      .where(eq(servers.id, input.workspaceId))
      .limit(1);
    if (!srv) return emptyResult;
    name = srv.name;
    billingOwnerId = srv.ownerId;
    parentOrgId = srv.organizationId;
    if (input.actorUserId) {
      isOwner = srv.ownerId === input.actorUserId;
      if (isOwner) {
        isActiveMember = true;
      } else if (srv.organizationId) {
        const [mem] = await db
          .select({ id: organizationMembers.id })
          .from(organizationMembers)
          .where(
            and(
              eq(organizationMembers.organizationId, srv.organizationId),
              eq(organizationMembers.userId, input.actorUserId)
            )
          )
          .limit(1);
        isActiveMember = Boolean(mem);
      }
    }
  } else if (input.workspaceType === 'community') {
    const [comm] = await db
      .select({ id: communities.id, name: communities.name, ownerId: communities.ownerId })
      .from(communities)
      .where(eq(communities.id, input.workspaceId))
      .limit(1);
    if (!comm) return emptyResult;
    name = comm.name;
    billingOwnerId = comm.ownerId;
    if (input.actorUserId) {
      isOwner = comm.ownerId === input.actorUserId;
      if (isOwner) {
        isActiveMember = true;
      } else {
        const [cMem] = await db
          .select({ role: communityMembers.role, status: communityMembers.status })
          .from(communityMembers)
          .where(
            and(
              eq(communityMembers.communityId, comm.id),
              eq(communityMembers.userId, input.actorUserId)
            )
          )
          .limit(1);
        isActiveMember = Boolean(cMem && cMem.status === 'active');
      }
    }
  }

  const [directSub] = await db
    .select()
    .from(billingSubscriptions)
    .where(
      and(
        eq(billingSubscriptions.workspaceType, input.workspaceType),
        eq(billingSubscriptions.workspaceId, input.workspaceId)
      )
    )
    .limit(1);

  let effectiveSub: typeof billingSubscriptions.$inferSelect | null = directSub ?? null;
  let inheritedFromOrganizationId: number | null = null;

  const directActive = Boolean(directSub && hasActiveEntitlementPeriod(directSub, now.getTime()));
  const directPlanId: PlanId =
    directActive && directSub && isValidPlanId(directSub.catalogPriceId)
      ? directSub.catalogPriceId
      : 'free';

  let resolvedPlanId: PlanId = directPlanId;

  // Server workspaces inherit their parent organization's active plan if it grants higher entitlement
  if (input.workspaceType === 'server' && parentOrgId) {
    const [orgSub] = await db
      .select()
      .from(billingSubscriptions)
      .where(
        and(
          eq(billingSubscriptions.workspaceType, 'organization'),
          eq(billingSubscriptions.workspaceId, parentOrgId)
        )
      )
      .limit(1);
    if (orgSub && hasActiveEntitlementPeriod(orgSub, now.getTime())) {
      const orgPlanId: PlanId = isValidPlanId(orgSub.catalogPriceId) ? orgSub.catalogPriceId : 'free';
      if (getPlanRank(orgPlanId) > getPlanRank(resolvedPlanId)) {
        resolvedPlanId = orgPlanId;
        effectiveSub = orgSub;
        inheritedFromOrganizationId = parentOrgId;
      }
    }
  }

  const cycle = resolveActiveCycleWindow(effectiveSub, now);

  return {
    exists: true,
    workspaceType: input.workspaceType,
    workspaceId: input.workspaceId,
    name,
    organizationType,
    billingOwnerId,
    isOwner,
    isActiveMember,
    planId: resolvedPlanId,
    legacyOrgPlan: mapPlanIdToLegacyOrgPlan(resolvedPlanId),
    whiteLabelEnabled: resolvedPlanId === 'business',
    seatLimit: getQuotaLimitForPlan(resolvedPlanId, 'team_seats'),
    serverLimit: getQuotaLimitForPlan(resolvedPlanId, 'servers'),
    subscription: effectiveSub,
    cycleStart: cycle.cycleStart,
    cycleEnd: cycle.cycleEnd,
    cycleSource: cycle.source,
    inheritedFromOrganizationId,
  };
}

/**
 * Pure helper verifying per-resource download plan scope.
 * Strictly prevents cross-organization entitlement leakage:
 * - Org A's subscription NEVER unlocks Org B's resource or an unrelated resource.
 * - Only the caller's personal subscription and (if caller belongs to the resource's OWN org)
 *   that specific owning organization's active subscription are considered.
 */
export function pickScopedDownloadPlan(input: {
  personalPlanId: PlanId;
  resourceOrganizationId: number | null;
  orgPlanByOrgId: ReadonlyMap<number, PlanId> | Record<number, PlanId>;
  activeOrgIds: ReadonlyArray<number>;
}): PlanId {
  const activeOrgSet = new Set(input.activeOrgIds);
  let best: PlanId = isValidPlanId(input.personalPlanId) ? input.personalPlanId : 'free';
  if (input.resourceOrganizationId && activeOrgSet.has(input.resourceOrganizationId)) {
    const orgMap = input.orgPlanByOrgId;
    const orgPlan =
      orgMap instanceof Map || typeof (orgMap as ReadonlyMap<number, PlanId>).get === 'function'
        ? (orgMap as ReadonlyMap<number, PlanId>).get(input.resourceOrganizationId)
        : (orgMap as Record<number, PlanId>)[input.resourceOrganizationId];
    if (orgPlan && isValidPlanId(orgPlan) && getPlanRank(orgPlan) > getPlanRank(best)) {
      best = orgPlan;
    }
  }
  return best;
}

/**
 * Resolves the caller's active plan strictly scoped to the resource being accessed.
 * NEVER aggregates plans from unrelated organizations, servers, or communities.
 */
export async function resolveScopedDownloadPlan(input: {
  callerId: number;
  resourceOrganizationId: number | null;
  activeOrgIds: ReadonlyArray<number>;
}): Promise<{ planId: PlanId; source: 'personal' | 'resource_organization' | 'free'; coveringOrgId: number | null }> {
  const [personalSub] = await db
    .select({
      catalogPriceId: billingSubscriptions.catalogPriceId,
      tier: billingSubscriptions.tier,
      status: billingSubscriptions.status,
      currentPeriodEnd: billingSubscriptions.currentPeriodEnd,
    })
    .from(billingSubscriptions)
    .where(
      and(
        eq(billingSubscriptions.workspaceType, 'personal'),
        eq(billingSubscriptions.workspaceId, input.callerId)
      )
    )
    .limit(1);

  const personalPlanId = pickHighestActivePlan(personalSub ? [personalSub] : []);
  const targetOrgId = input.resourceOrganizationId;
  const isMemberOfResourceOrg = Boolean(targetOrgId && input.activeOrgIds.includes(targetOrgId));

  let orgPlanId: PlanId = 'free';
  if (targetOrgId && isMemberOfResourceOrg) {
    const [orgSub] = await db
      .select({
        catalogPriceId: billingSubscriptions.catalogPriceId,
        tier: billingSubscriptions.tier,
        status: billingSubscriptions.status,
        currentPeriodEnd: billingSubscriptions.currentPeriodEnd,
      })
      .from(billingSubscriptions)
      .where(
        and(
          eq(billingSubscriptions.workspaceType, 'organization'),
          eq(billingSubscriptions.workspaceId, targetOrgId)
        )
      )
      .limit(1);
    orgPlanId = pickHighestActivePlan(orgSub ? [orgSub] : []);
  }

  if (orgPlanId !== 'free' && getPlanRank(orgPlanId) > getPlanRank(personalPlanId)) {
    return {
      planId: orgPlanId,
      source: 'resource_organization',
      coveringOrgId: targetOrgId ?? null,
    };
  }
  if (personalPlanId !== 'free') {
    return { planId: personalPlanId, source: 'personal', coveringOrgId: null };
  }
  return { planId: 'free', source: 'free', coveringOrgId: null };
}

/**
 * Loads personal plan and per-organization active plans keyed strictly by org ID (no global pooling).
 */
export async function resolveUserScopedPlansByTenant(
  callerId: number,
  activeOrgIds: ReadonlyArray<number>
): Promise<{ personalPlanId: PlanId; orgPlanById: Map<number, PlanId> }> {
  const uniqueOrgIds = Array.from(new Set(activeOrgIds.filter((id) => Number.isInteger(id) && id > 0)));
  const [personalRows, orgRows] = await Promise.all([
    db
      .select({
        catalogPriceId: billingSubscriptions.catalogPriceId,
        tier: billingSubscriptions.tier,
        status: billingSubscriptions.status,
        currentPeriodEnd: billingSubscriptions.currentPeriodEnd,
      })
      .from(billingSubscriptions)
      .where(
        and(
          eq(billingSubscriptions.workspaceType, 'personal'),
          eq(billingSubscriptions.workspaceId, callerId)
        )
      ),
    uniqueOrgIds.length > 0
      ? db
          .select({
            workspaceId: billingSubscriptions.workspaceId,
            catalogPriceId: billingSubscriptions.catalogPriceId,
            tier: billingSubscriptions.tier,
            status: billingSubscriptions.status,
            currentPeriodEnd: billingSubscriptions.currentPeriodEnd,
          })
          .from(billingSubscriptions)
          .where(
            and(
              eq(billingSubscriptions.workspaceType, 'organization'),
              inArray(billingSubscriptions.workspaceId, uniqueOrgIds)
            )
          )
      : Promise.resolve([]),
  ]);

  const personalPlanId = pickHighestActivePlan(personalRows);
  const orgPlanById = new Map<number, PlanId>();
  for (const orgId of uniqueOrgIds) {
    const rowsForOrg = orgRows.filter((r) => r.workspaceId === orgId);
    if (rowsForOrg.length > 0) {
      orgPlanById.set(orgId, pickHighestActivePlan(rowsForOrg));
    }
  }
  return { personalPlanId, orgPlanById };
}

/**
 * @deprecated Cross-organization global aggregation has been disabled to prevent tenant leakage.
 * Use `resolveScopedDownloadPlan` or `resolveUserScopedPlansByTenant` instead.
 * Resolves strictly the caller's personal subscription (or explicitly scoped single org when provided).
 */
export async function resolveUserEffectiveDownloadPlan(
  callerId: number,
  _activeOrgIds: number[],
  resourceOrganizationId: number | null = null
): Promise<PlanId> {
  const scoped = await resolveScopedDownloadPlan({
    callerId,
    resourceOrganizationId,
    activeOrgIds: _activeOrgIds,
  });
  return scoped.planId;
}

/**
 * Syncs legacy `organizations.plan` and `organizations.whiteLabelEnabled` inside the SAME
 * DB transaction as `billing_subscriptions` writes so split-brain can never occur.
 */
export async function syncOrganizationLegacyPlanInTx(
  tx: any,
  organizationId: number,
  planId: PlanId | string,
  subscriptionActive: boolean
): Promise<void> {
  const effectivePlan = subscriptionActive ? mapPlanIdToLegacyOrgPlan(planId) : 'free';
  const whiteLabelEnabled = subscriptionActive && planId === 'business';
  await tx
    .update(organizations)
    .set({
      plan: effectivePlan,
      whiteLabelEnabled,
    })
    .where(eq(organizations.id, organizationId));
}

const CREATOR_STUDIO_ROLES = new Set([
  'Creator',
  'Streamer',
  'SIDEQUEST Administrator',
]);

const CREATOR_STUDIO_PLANS = new Set<PlanId>([
  'creator',
  'business',
]);

/**
 * Pure policy check for Clip Studio / creator drafting mutations.
 * Allows active Creator, Streamer, Platform Admin, or holders of an active creator/business plan.
 */
export function evaluateCreatorStudioAccess(input: {
  accountStatus?: string | null;
  roles: ReadonlyArray<string>;
  effectivePlanId: PlanId;
}): { allowed: boolean; reason: string; accessSource: 'role' | 'plan' | 'denied' } {
  if (input.accountStatus && input.accountStatus !== 'active') {
    return {
      allowed: false,
      reason: 'Account is not active.',
      accessSource: 'denied',
    };
  }
  if (input.roles.some((r) => CREATOR_STUDIO_ROLES.has(r))) {
    return {
      allowed: true,
      reason: 'Authorized creator/streamer role.',
      accessSource: 'role',
    };
  }
  if (CREATOR_STUDIO_PLANS.has(input.effectivePlanId)) {
    return {
      allowed: true,
      reason: `Active ${input.effectivePlanId} subscription grants Clip Studio access.`,
      accessSource: 'plan',
    };
  }
  return {
    allowed: false,
    reason: 'Clip Studio requires a Creator or Streamer role, or an active Creator / Business subscription.',
    accessSource: 'denied',
  };
}

/**
 * Authoritative server-side Clip Studio entitlement check.
 * By default evaluates ONLY the caller's personal subscription (+ Creator/Streamer/Admin role).
 * Unrelated organization subscriptions (e.g. an org Business plan) NEVER unlock personal Clip Studio.
 * An organization subscription grants access ONLY when an explicit org tenantContext is supplied
 * and verified for membership/ownership.
 */
export async function hasCreatorStudioAccess(
  user: {
    id: number;
    roles: string[];
    accountStatus?: string | null;
  },
  options?: {
    tenantContext?: { type: 'personal' | 'organization' | 'server' | 'community'; id: number | null };
  }
): Promise<{ allowed: boolean; reason: string; effectivePlanId: PlanId; accessSource: 'role' | 'plan' | 'denied' }> {
  if (user.accountStatus && user.accountStatus !== 'active') {
    return { allowed: false, reason: 'Account is not active.', effectivePlanId: 'free', accessSource: 'denied' };
  }
  if (user.roles.some((r) => CREATOR_STUDIO_ROLES.has(r))) {
    return { allowed: true, reason: 'Authorized creator/streamer role.', effectivePlanId: 'free', accessSource: 'role' };
  }

  let effectivePlanId: PlanId = 'free';
  const tenant = options?.tenantContext;
  if (tenant && tenant.type === 'organization' && tenant.id && tenant.id > 0) {
    const [org] = await db
      .select({ id: organizations.id, ownerId: organizations.ownerId })
      .from(organizations)
      .where(eq(organizations.id, tenant.id))
      .limit(1);
    const isOwner = Boolean(org && org.ownerId === user.id);
    let isMember = isOwner;
    if (org && !isOwner) {
      const [mem] = await db
        .select({ id: organizationMembers.id })
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, tenant.id),
            eq(organizationMembers.userId, user.id)
          )
        )
        .limit(1);
      isMember = Boolean(mem);
    }
    if (isMember) {
      const [orgSub] = await db
        .select({
          catalogPriceId: billingSubscriptions.catalogPriceId,
          tier: billingSubscriptions.tier,
          status: billingSubscriptions.status,
          currentPeriodEnd: billingSubscriptions.currentPeriodEnd,
        })
        .from(billingSubscriptions)
        .where(
          and(
            eq(billingSubscriptions.workspaceType, 'organization'),
            eq(billingSubscriptions.workspaceId, tenant.id)
          )
        )
        .limit(1);
      effectivePlanId = pickHighestActivePlan(orgSub ? [orgSub] : []);
    }
  } else {
    // Strictly personal subscription scope — never leak an unrelated organization's plan!
    const [personalSub] = await db
      .select({
        catalogPriceId: billingSubscriptions.catalogPriceId,
        tier: billingSubscriptions.tier,
        status: billingSubscriptions.status,
        currentPeriodEnd: billingSubscriptions.currentPeriodEnd,
      })
      .from(billingSubscriptions)
      .where(
        and(
          eq(billingSubscriptions.workspaceType, 'personal'),
          eq(billingSubscriptions.workspaceId, user.id)
        )
      )
      .limit(1);
    effectivePlanId = pickHighestActivePlan(personalSub ? [personalSub] : []);
  }

  const decision = evaluateCreatorStudioAccess({
    accountStatus: user.accountStatus,
    roles: user.roles,
    effectivePlanId,
  });
  return { ...decision, effectivePlanId };
}

