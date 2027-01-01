import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  billingInvoices,
  billingOrders,
  billingSubscriptions,
  communities,
  communityMembers,
  organizationMembers,
  organizations,
  quotaBalances,
  servers,
  usageLedger,
} from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import {
  evaluateWorkspaceBillingDedup,
  formatMinorUsd,
  getQuotaLimitForPlan,
  getRoleAwarePricingView,
  getWhopPlanIdForPlan,
  isValidPlanId,
  isWorkspaceScopeAllowedForPlan,
  resolvePlanById,
  validateWhopPricesJsonEnv,
  type BillingWorkspaceScope,
  type PlanId,
  type QuotaMetric,
} from '@/src/lib/billing/catalog.ts';
import { getPaymentProviderAdapter } from '@/src/lib/billing/provider.ts';
import {
  deriveWorkspaceEligibilityRoles,
  syncOrganizationLegacyPlanInTx,
} from '@/src/lib/billing/entitlements.ts';
import {
  hasActiveEntitlementPeriod,
  resolveActiveCycleWindow,
  transitionSubscriptionStatus,
  type SubscriptionStatus,
} from '@/src/lib/billing/integrity.ts';
import { PERSISTENT_STOCK_METRICS } from '@/src/lib/billing/quota-store.ts';
import { isPlatformAdmin } from '@/src/lib/rbac.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import { parseJsonBodyResult, parsePositiveInt } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';

export const dynamic = 'force-dynamic';

const VALID_SCOPES: BillingWorkspaceScope[] = ['personal', 'server', 'organization', 'community'];

interface WorkspaceAccessResult {
  exists: boolean;
  isOwner: boolean;
  isMember: boolean;
  name: string;
  organizationType?: string | null;
}

async function resolveWorkspaceAccess(input: {
  userId: number;
  workspaceType: BillingWorkspaceScope;
  workspaceId: number;
}): Promise<WorkspaceAccessResult> {
  if (input.workspaceType === 'personal') {
    const own = input.workspaceId === input.userId;
    return { exists: own, isOwner: own, isMember: own, name: 'Personal Account' };
  }
  if (input.workspaceType === 'organization') {
    const [org] = await db
      .select({ id: organizations.id, ownerId: organizations.ownerId, name: organizations.name, type: organizations.type })
      .from(organizations)
      .where(eq(organizations.id, input.workspaceId))
      .limit(1);
    if (!org) return { exists: false, isOwner: false, isMember: false, name: '' };
    if (org.ownerId === input.userId) {
      return { exists: true, isOwner: true, isMember: true, name: org.name, organizationType: org.type };
    }
    const [mem] = await db
      .select({ id: organizationMembers.id })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, org.id), eq(organizationMembers.userId, input.userId)))
      .limit(1);
    return { exists: true, isOwner: false, isMember: Boolean(mem), name: org.name, organizationType: org.type };
  }
  if (input.workspaceType === 'server') {
    const [srv] = await db
      .select({
        id: servers.id,
        ownerId: servers.ownerId,
        organizationId: servers.organizationId,
        name: servers.name,
      })
      .from(servers)
      .where(eq(servers.id, input.workspaceId))
      .limit(1);
    if (!srv) return { exists: false, isOwner: false, isMember: false, name: '' };
    if (srv.ownerId === input.userId) {
      return { exists: true, isOwner: true, isMember: true, name: srv.name };
    }
    let isOrgSeat = false;
    if (srv.organizationId) {
      const [mem] = await db
        .select({ id: organizationMembers.id })
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, srv.organizationId),
            eq(organizationMembers.userId, input.userId)
          )
        )
        .limit(1);
      isOrgSeat = Boolean(mem);
    }
    return {
      exists: true,
      isOwner: false,
      isMember: isOrgSeat,
      name: srv.name,
    };
  }
  const [comm] = await db
    .select({ id: communities.id, ownerId: communities.ownerId, name: communities.name })
    .from(communities)
    .where(eq(communities.id, input.workspaceId))
    .limit(1);
  if (!comm) return { exists: false, isOwner: false, isMember: false, name: '' };
  if (comm.ownerId === input.userId) {
    return { exists: true, isOwner: true, isMember: true, name: comm.name };
  }
  const [cMem] = await db
    .select({ id: communityMembers.id, role: communityMembers.role, status: communityMembers.status })
    .from(communityMembers)
    .where(and(eq(communityMembers.communityId, comm.id), eq(communityMembers.userId, input.userId)))
    .limit(1);
  const isModSeat = Boolean(cMem && cMem.status === 'active' && cMem.role === 'moderator');
  return {
    exists: true,
    isOwner: false,
    isMember: isModSeat,
    name: comm.name,
  };
}

function getAppBaseUrl(req: NextRequest): string {
  const configured = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || '').trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, '');
  }
  return resolveRequestOrigin(req);
}

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  try {
    const rawScope = String(
      req.nextUrl.searchParams.get('tenantType') ||
        req.nextUrl.searchParams.get('workspaceType') ||
        'personal'
    ).toLowerCase();
    const workspaceType = (VALID_SCOPES.includes(rawScope as BillingWorkspaceScope)
      ? rawScope
      : 'personal') as BillingWorkspaceScope;
    const requestedWsId = parsePositiveInt(
      req.nextUrl.searchParams.get('tenantId') || req.nextUrl.searchParams.get('workspaceId')
    );
    const workspaceId = workspaceType === 'personal' ? user.id : requestedWsId ?? 0;

    // Fetch owned AND seat-covered workspaces from DB so UI switches strictly by real membership
    const [ownedOrgs, ownedServers, ownedCommunities, memberOrgs, modCommunities] = await Promise.all([
      db.select({ id: organizations.id, name: organizations.name }).from(organizations).where(eq(organizations.ownerId, user.id)),
      db.select({ id: servers.id, name: servers.name }).from(servers).where(eq(servers.ownerId, user.id)),
      db.select({ id: communities.id, name: communities.name }).from(communities).where(eq(communities.ownerId, user.id)),
      db
        .select({
          organizationId: organizationMembers.organizationId,
          role: organizationMembers.role,
        })
        .from(organizationMembers)
        .where(eq(organizationMembers.userId, user.id)),
      db
        .select({ communityId: communityMembers.communityId })
        .from(communityMembers)
        .where(
          and(
            eq(communityMembers.userId, user.id),
            eq(communityMembers.role, 'moderator'),
            eq(communityMembers.status, 'active')
          )
        ),
    ]);

    const memberOrgIds = memberOrgs.map((m) => m.organizationId);
    const ownedOrgIds = new Set(ownedOrgs.map((o) => o.id));
    const ownedServerIds = new Set(ownedServers.map((s) => s.id));
    const ownedCommIds = new Set(ownedCommunities.map((c) => c.id));
    const seatOrgIds = memberOrgIds.filter((id) => !ownedOrgIds.has(id));
    const modCommIds = modCommunities.map((c) => c.communityId).filter((id) => !ownedCommIds.has(id));

    const [seatOrgRows, seatServerRows, seatCommRows] = await Promise.all([
      seatOrgIds.length > 0
        ? db.select({ id: organizations.id, name: organizations.name }).from(organizations).where(inArray(organizations.id, seatOrgIds))
        : Promise.resolve([]),
      seatOrgIds.length > 0
        ? db.select({ id: servers.id, name: servers.name }).from(servers).where(inArray(servers.organizationId, seatOrgIds))
        : Promise.resolve([]),
      modCommIds.length > 0
        ? db.select({ id: communities.id, name: communities.name }).from(communities).where(inArray(communities.id, modCommIds))
        : Promise.resolve([]),
    ]);

    const workspaces: Array<{ workspaceType: BillingWorkspaceScope; workspaceId: number; name: string; isOwner: boolean }> = [
      { workspaceType: 'personal', workspaceId: user.id, name: 'Personal Account', isOwner: true },
      ...ownedServers.map((s) => ({ workspaceType: 'server' as const, workspaceId: s.id, name: s.name, isOwner: true })),
      ...ownedOrgs.map((o) => ({ workspaceType: 'organization' as const, workspaceId: o.id, name: o.name, isOwner: true })),
      ...ownedCommunities.map((c) => ({ workspaceType: 'community' as const, workspaceId: c.id, name: c.name, isOwner: true })),
      ...seatServerRows
        .filter((s) => !ownedServerIds.has(s.id))
        .map((s) => ({ workspaceType: 'server' as const, workspaceId: s.id, name: `${s.name} (Team Seat)`, isOwner: false })),
      ...seatOrgRows.map((o) => ({ workspaceType: 'organization' as const, workspaceId: o.id, name: `${o.name} (Team Seat)`, isOwner: false })),
      ...seatCommRows.map((c) => ({ workspaceType: 'community' as const, workspaceId: c.id, name: `${c.name} (Mod Seat)`, isOwner: false })),
    ];

    // If caller requested a non-personal workspace, verify explicit selection and ownership/membership strictly.
    // NEVER auto-pick the first organization/server/community when multiple entities match.
    let activeWorkspaceName = 'Personal Account';
    let activeOrgType: string | null = null;
    let isWorkspaceOwner = true;
    let isSeatMember = false;
    let workspaceSelectionRequired = false;
    let workspaceSelectionOptions: typeof workspaces = [];
    if (workspaceType !== 'personal' && workspaceId > 0) {
      const access = await resolveWorkspaceAccess({ userId: user.id, workspaceType, workspaceId });
      if (!access.exists || (!access.isOwner && !access.isMember && !isPlatformAdmin(user.roles))) {
        return NextResponse.json(
          { error: 'Forbidden: you do not have access to this workspace billing context.' },
          { status: 403 }
        );
      }
      activeWorkspaceName = access.name;
      activeOrgType = access.organizationType ?? null;
      isWorkspaceOwner = access.isOwner;
      isSeatMember = access.isMember && !access.isOwner;
    } else if (workspaceType !== 'personal' && workspaceId === 0) {
      const matchingScopeTenants = workspaces.filter((w) => w.workspaceType === workspaceType);
      workspaceSelectionRequired = true;
      workspaceSelectionOptions = matchingScopeTenants;
      activeWorkspaceName = `Select ${workspaceType}`;
      isWorkspaceOwner = false;
      isSeatMember = false;
    }

    const isAdmin = isPlatformAdmin(user.roles);
    const seatServerIds = seatServerRows.map((s) => s.id);

    const [subs, seatOrgSubs, seatServerSubs, seatCommSubs, orders, invoices, quotas, ledger] = await Promise.all([
      isAdmin && req.nextUrl.searchParams.get('scope') === 'all'
        ? db.select().from(billingSubscriptions).orderBy(desc(billingSubscriptions.updatedAt)).limit(100)
        : db.select().from(billingSubscriptions).where(eq(billingSubscriptions.ownerUserId, user.id)).orderBy(desc(billingSubscriptions.updatedAt)),
      seatOrgIds.length > 0
        ? db
            .select()
            .from(billingSubscriptions)
            .where(and(eq(billingSubscriptions.workspaceType, 'organization'), inArray(billingSubscriptions.workspaceId, seatOrgIds)))
        : Promise.resolve([]),
      seatServerIds.length > 0
        ? db
            .select()
            .from(billingSubscriptions)
            .where(and(eq(billingSubscriptions.workspaceType, 'server'), inArray(billingSubscriptions.workspaceId, seatServerIds)))
        : Promise.resolve([]),
      modCommIds.length > 0
        ? db
            .select()
            .from(billingSubscriptions)
            .where(and(eq(billingSubscriptions.workspaceType, 'community'), inArray(billingSubscriptions.workspaceId, modCommIds)))
        : Promise.resolve([]),
      db.select().from(billingOrders).where(eq(billingOrders.ownerUserId, user.id)).orderBy(desc(billingOrders.createdAt)).limit(50),
      db.select().from(billingInvoices).where(eq(billingInvoices.ownerUserId, user.id)).orderBy(desc(billingInvoices.issuedAt)).limit(50),
      workspaceId > 0
        ? db.select().from(quotaBalances).where(and(eq(quotaBalances.workspaceType, workspaceType), eq(quotaBalances.workspaceId, workspaceId)))
        : Promise.resolve([]),
      workspaceId > 0
        ? db.select().from(usageLedger).where(and(eq(usageLedger.workspaceType, workspaceType), eq(usageLedger.workspaceId, workspaceId))).orderBy(desc(usageLedger.createdAt)).limit(50)
        : db.select().from(usageLedger).where(eq(usageLedger.actorUserId, user.id)).orderBy(desc(usageLedger.createdAt)).limit(50),
    ]);

    const seatCoveredSubs = [...seatOrgSubs, ...seatServerSubs, ...seatCommSubs];

    const activeWsSub = subs.find(
      (s) => s.workspaceType === workspaceType && s.workspaceId === workspaceId && hasActiveEntitlementPeriod(s)
    ) ?? seatCoveredSubs.find(
      (s) => s.workspaceType === workspaceType && s.workspaceId === workspaceId && hasActiveEntitlementPeriod(s)
    ) ?? null;

    const currentPlanId: PlanId = activeWsSub && isValidPlanId(activeWsSub.catalogPriceId) ? activeWsSub.catalogPriceId : 'free';
    const currentPlan = resolvePlanById(currentPlanId)!;
    const { cycleStart, cycleEnd } = resolveActiveCycleWindow(activeWsSub, new Date());

    // Match monthly metrics strictly to the active cycle, and stock metrics to the permanent epoch window.
    const activeCycleStartMs = cycleStart.getTime();
    const stockCycleStartMs = Date.parse('2020-01-01T00:00:00.000Z');
    const usedByMetric = new Map<string, number>();
    for (const q of quotas) {
      const qStart = q.cycleStart instanceof Date ? q.cycleStart.getTime() : new Date(q.cycleStart).getTime();
      if (!Number.isFinite(qStart)) continue;
      const isStock = PERSISTENT_STOCK_METRICS.has(q.metric as QuotaMetric);
      if ((isStock && qStart === stockCycleStartMs) || (!isStock && qStart === activeCycleStartMs)) {
        usedByMetric.set(q.metric, Math.max(0, Number(q.usedValue) || 0));
      }
    }

    const quotaSummary = (Object.keys(currentPlan.quotas) as QuotaMetric[]).map((metric) => {
      const limit = getQuotaLimitForPlan(currentPlanId, metric);
      const used = usedByMetric.get(metric) ?? 0;
      return {
        metric,
        used,
        limit,
        remaining: Math.max(0, limit - used),
        percent: limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0,
      };
    });

    const effectiveRoles = deriveWorkspaceEligibilityRoles({
      baseRoles: user.roles,
      workspaceScope: workspaceType,
      isWorkspaceOwner,
      organizationType: activeOrgType,
    });

    const roleAwareView = getRoleAwarePricingView({
      roles: effectiveRoles,
      workspaceScope: workspaceType,
      workspaceName: activeWorkspaceName,
      isWorkspaceOwner,
      isSeatMember,
      workspaceActivePlanId: currentPlanId,
    });

    const adapter = getPaymentProviderAdapter();
    return NextResponse.json({
      activeWorkspace: {
        workspaceType,
        workspaceId,
        name: activeWorkspaceName,
        isOwner: isWorkspaceOwner,
        isSeatMember,
      },
      workspaceSelectionRequired,
      workspaceSelectionOptions,
      userRoles: user.roles,
      workspaces,
      currentPlan: {
        planId: currentPlan.planId,
        name: currentPlan.name,
        monthlyPriceMinor: currentPlan.monthlyPriceMinor,
        monthlyPriceFormatted: formatMinorUsd(currentPlan.monthlyPriceMinor),
        status: activeWsSub?.status ?? 'active',
        cancelAtPeriodEnd: activeWsSub?.cancelAtPeriodEnd ?? false,
        billingCycleStart: (activeWsSub?.currentPeriodStart ?? cycleStart).toISOString(),
        renewalDate: (activeWsSub?.currentPeriodEnd ?? cycleEnd).toISOString(),
        subscriptionId: activeWsSub?.id ?? null,
      },
      roleAwarePricing: {
        mode: roleAwareView.mode,
        headline: roleAwareView.headline,
        description: roleAwareView.description,
        seatMessage: roleAwareView.seatMessage,
        canCheckout: roleAwareView.canCheckout,
        allowedPlanIds: roleAwareView.allowedPlanIds,
        visiblePlans: roleAwareView.visiblePlans.map((p) => ({
          ...p,
          monthlyPriceFormatted: formatMinorUsd(p.monthlyPriceMinor),
          whopConfigured: p.isFree ? true : Boolean(getWhopPlanIdForPlan(p.planId)),
        })),
      },
      recommendedPlans: roleAwareView.visiblePlans,
      subscriptions: subs,
      coveredByTeamSubscriptions: seatCoveredSubs.filter((s) => s.ownerUserId !== user.id),
      orders,
      invoices,
      quotas: quotaSummary,
      usageLedger: ledger,
      autoTopupEnabled: false,
      topupsEnabled: false,
      provider: {
        name: adapter.name,
        configured: adapter.isConfigured(),
        productConfigured: adapter.isProductConfigured(),
        mode: adapter.getMode(),
        missingConfigVars: isPlatformAdmin(user.roles) ? adapter.getMissingConfigVars() : [],
        missingPlanMappings: isPlatformAdmin(user.roles) ? adapter.getMissingPlanMappings({ includeFree: false }) : [],
        freePlanVariantOptional: true,
        freePlanVariantConfigured: Boolean((process.env.WHOP_PLAN_ID_FREE || '').trim()),
        supportsAutomatedRecurring: adapter.supportsAutomatedRecurring,
        supportsProgrammaticRefund: adapter.supportsProgrammaticRefund,
      },
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Migration 0011/0012 is pending on this database.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Billing GET failed', err);
    return NextResponse.json({ error: 'Failed to load billing account' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  try {
    const parsedBody = await parseJsonBodyResult<Record<string, unknown>>(req, { maxBytes: 64 * 1024 });
    if (!parsedBody.ok) {
      return NextResponse.json({ error: parsedBody.error }, { status: parsedBody.status });
    }
    const body = parsedBody.data;
    const action = String(body.action || '').trim();

    // Explicitly block top-ups & auto top-up in v1 of the 7-Plan system
    if (action === 'request_topup' || action === 'configure_auto_topup') {
      return NextResponse.json(
        { error: 'Top-ups and auto top-up are disabled in v1. Upgrade to one of the 7 plans if you need higher limits.' },
        { status: 400 }
      );
    }

    // Admin-only live Whop single-product / 6-paid-variant integrity check (Free optional, never leaks secret values)
    if (action === 'verify_whop_catalog') {
      if (!isPlatformAdmin(user.roles)) {
        return NextResponse.json(
          { error: 'Forbidden: SIDEQUEST Administrator role required.' },
          { status: 403 }
        );
      }
      const adapter = getPaymentProviderAdapter();
      const result = await adapter.verifyCatalogVariantsAgainstProduct();
      await recordAuditLog({
        actorUserId: user.id,
        action: 'BILLING_WHOP_CATALOG_VERIFIED',
        targetType: 'billing_catalog',
        targetId: 'whop_single_product',
        metadata: {
          ok: result.ok,
          blocked: result.blocked,
          checkedCount: result.checkedCount,
          issueCount: result.issues.length,
        },
      });
      return NextResponse.json(result, { status: result.blocked ? 503 : 200 });
    }

    if (action === 'create_checkout') {
      // Trust ONLY planId + workspace context. Strictly IGNORE amount, currency, quota, or role overrides from client!
      const rawPlanId = String(body.planId || '').trim().toLowerCase();
      const plan = resolvePlanById(rawPlanId);
      if (!plan) {
        return NextResponse.json(
          { error: 'Unknown planId. Only the 7 approved plans (free, player_plus, creator, community, developer, server, business) are allowed.' },
          { status: 400 }
        );
      }

      const rawWsType = String(body.workspaceType || plan.workspaceScope).trim().toLowerCase();
      if (!VALID_SCOPES.includes(rawWsType as BillingWorkspaceScope)) {
        return NextResponse.json({ error: 'Invalid workspaceType.' }, { status: 400 });
      }
      const workspaceType = rawWsType as BillingWorkspaceScope;

      if (!isWorkspaceScopeAllowedForPlan(plan, workspaceType)) {
        return NextResponse.json(
          { error: `Plan "${plan.name}" cannot be purchased for workspace scope "${workspaceType}".` },
          { status: 400 }
        );
      }

      const workspaceId = workspaceType === 'personal' ? user.id : parsePositiveInt(body.workspaceId ?? body.tenantId);
      if (!workspaceId) {
        return NextResponse.json(
          {
            error: 'An explicit entity (workspaceId) must be selected before starting checkout for a non-personal scope.',
            tenantSelectionRequired: true,
          },
          { status: 400 }
        );
      }

      // Verify ownership strictly (non-owners & invited seat members CANNOT manage or downgrade workspace billing)
      const access = await resolveWorkspaceAccess({ userId: user.id, workspaceType, workspaceId });
      if (!access.exists) {
        return NextResponse.json({ error: 'Workspace not found.' }, { status: 404 });
      }
      if (!access.isOwner && !isPlatformAdmin(user.roles)) {
        return NextResponse.json(
          {
            error: access.isMember
              ? 'Your team seat is covered by the workspace Billing Owner. Only the owner can change plans.'
              : 'Forbidden: you do not own this workspace.',
          },
          { status: 403 }
        );
      }

      const [existingSub] = await db
        .select()
        .from(billingSubscriptions)
        .where(
          and(
            eq(billingSubscriptions.workspaceType, workspaceType),
            eq(billingSubscriptions.workspaceId, workspaceId)
          )
        )
        .limit(1);

      const dedup = evaluateWorkspaceBillingDedup({
        callerIsWorkspaceOwner: access.isOwner || isPlatformAdmin(user.roles),
        callerIsInvitedSeatMember: access.isMember && !access.isOwner,
        existingWorkspaceSubscription: existingSub
          ? {
              planId: isValidPlanId(existingSub.catalogPriceId) ? existingSub.catalogPriceId : 'free',
              status: existingSub.status,
            }
          : null,
        targetPlanId: plan.planId,
      });

      if (!dedup.allowed) {
        if (dedup.reason === 'covered_by_workspace_owner') {
          return NextResponse.json(
            { error: 'Your team seat is covered by the workspace Billing Owner. No separate subscription is required.' },
            { status: 403 }
          );
        }
        return NextResponse.json(
          { error: `This workspace already has an active "${plan.name}" subscription.` },
          { status: 409 }
        );
      }

      // Enforce strict DB-resolved role ↔ plan eligibility (never trust browser role claims)
      if (!isPlatformAdmin(user.roles)) {
        const existingPlanId: PlanId | null =
          existingSub && isValidPlanId(existingSub.catalogPriceId)
            ? existingSub.catalogPriceId
            : null;
        const checkoutRoles = deriveWorkspaceEligibilityRoles({
          baseRoles: user.roles,
          workspaceScope: workspaceType,
          isWorkspaceOwner: access.isOwner,
          organizationType: access.organizationType ?? null,
        });
        const roleView = getRoleAwarePricingView({
          roles: checkoutRoles,
          workspaceScope: workspaceType,
          workspaceName: access.name,
          isWorkspaceOwner: access.isOwner,
          isSeatMember: access.isMember && !access.isOwner,
          workspaceActivePlanId: existingPlanId,
        });
        if (!roleView.canCheckout) {
          return NextResponse.json(
            {
              error:
                roleView.seatMessage ||
                'Your role is covered by an existing workspace subscription. No independent checkout is permitted.',
            },
            { status: 403 }
          );
        }
        if (!roleView.allowedPlanIds.includes(plan.planId)) {
          return NextResponse.json(
            {
              error: `Plan "${plan.name}" is not assigned to your verified role or active workspace scope.`,
            },
            { status: 403 }
          );
        }
      }

      // Free plan activates directly when no active paid period exists; otherwise schedule downgrade at period end (HTTP 202)
      if (plan.isFree || plan.monthlyPriceMinor === 0) {
        const hasActivePaidPeriod = Boolean(
          existingSub &&
            existingSub.catalogPriceId !== 'free' &&
            hasActiveEntitlementPeriod(existingSub)
        );
        if (hasActivePaidPeriod && existingSub) {
          if (existingSub.providerSubscriptionRef && existingSub.providerSubscriptionRef.startsWith('mem_')) {
            const cancelAdapter = getPaymentProviderAdapter();
            const cancelRes = await cancelAdapter.cancelMembershipAtPeriodEnd(
              existingSub.providerSubscriptionRef,
              'Workspace downgraded to Free plan from SIDEQUEST Billing.'
            );
            if (!cancelRes.ok || !cancelRes.cancelAtPeriodEnd) {
              return NextResponse.json(
                {
                  error:
                    cancelRes.error ||
                    'Could not confirm cancellation of the active Whop subscription before scheduling downgrade to Free.',
                },
                { status: 502 }
              );
            }
          }
          const [scheduled] = await db
            .update(billingSubscriptions)
            .set({
              cancelAtPeriodEnd: true,
              canceledAt: existingSub.canceledAt ?? new Date(),
              updatedAt: new Date(),
            })
            .where(eq(billingSubscriptions.id, existingSub.id))
            .returning();
          const effectiveAt = (scheduled.currentPeriodEnd ?? new Date()).toISOString();
          await recordAuditLog({
            actorUserId: user.id,
            action: 'BILLING_DOWNGRADE_SCHEDULED',
            targetType: 'billing_subscription',
            targetId: String(scheduled.id),
            metadata: {
              workspaceType,
              workspaceId,
              currentPlanId: scheduled.catalogPriceId,
              targetPlanId: 'free',
              effectiveAt,
            },
          });
          return NextResponse.json(
            {
              ok: true,
              scheduledDowngrade: true,
              effectiveAt,
              currentPlanId: scheduled.catalogPriceId,
              targetPlanId: 'free',
              subscription: scheduled,
            },
            { status: 202 }
          );
        }

        const { cycleStart, cycleEnd } = resolveActiveCycleWindow(null, new Date());
        const sub = await db.transaction(async (tx) => {
          const [savedSub] = existingSub
            ? await tx
                .update(billingSubscriptions)
                .set({
                  catalogPriceId: 'free',
                  priceVersion: plan.priceVersion,
                  userType: 'workspace',
                  tier: 'free',
                  status: 'active',
                  provider: 'whop',
                  providerSubscriptionRef: null,
                  currency: 'USD',
                  amountMinor: 0,
                  cancelAtPeriodEnd: false,
                  currentPeriodStart: cycleStart,
                  currentPeriodEnd: cycleEnd,
                  updatedAt: new Date(),
                })
                .where(eq(billingSubscriptions.id, existingSub.id))
                .returning()
            : await tx
                .insert(billingSubscriptions)
                .values({
                  ownerUserId: user.id,
                  workspaceType,
                  workspaceId,
                  catalogPriceId: 'free',
                  priceVersion: plan.priceVersion,
                  userType: 'workspace',
                  tier: 'free',
                  status: 'active',
                  provider: 'whop',
                  currency: 'USD',
                  amountMinor: 0,
                  billingInterval: 'month',
                  seatCount: 1,
                  currentPeriodStart: cycleStart,
                  currentPeriodEnd: cycleEnd,
                })
                .returning();
          if (workspaceType === 'organization') {
            await syncOrganizationLegacyPlanInTx(tx, workspaceId, 'free', true);
          }
          return savedSub;
        });

        await recordAuditLog({
          actorUserId: user.id,
          action: 'BILLING_FREE_PLAN_ACTIVATED',
          targetType: 'billing_subscription',
          targetId: String(sub.id),
          metadata: { workspaceType, workspaceId, planId: 'free' },
        });
        return NextResponse.json({ ok: true, freePlanActivated: true, subscription: sub }, { status: 201 });
      }

      const orderRef = `SQWHOP-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const adapter = getPaymentProviderAdapter();
      const missing = adapter.getMissingConfigVars(plan.planId);

      // Fail closed honestly if Whop Sandbox/Production secrets or plan mapping are missing (hide env names from non-admins)
      if (missing.length > 0) {
        const adminCaller = isPlatformAdmin(user.roles);
        return NextResponse.json(
          {
            error: adminCaller
              ? `Whop payment gateway is BLOCKED (missing server config): ${missing.join(', ')}.`
              : 'Billing checkout is temporarily unavailable. Please contact support.',
            blocked: true,
            ...(adminCaller ? { missingConfigVars: missing } : {}),
            serverQuotedOrder: {
              orderRef,
              planId: plan.planId,
              planName: plan.name,
              priceVersion: plan.priceVersion,
              amountMinor: plan.monthlyPriceMinor,
              currency: 'USD',
            },
          },
          { status: 503 }
        );
      }

      // Fail closed if WHOP_PRICES_JSON is configured with malformed/out-of-bounds overrides
      const pricesEnvCheck = validateWhopPricesJsonEnv();
      if (!pricesEnvCheck.ok) {
        return NextResponse.json(
          {
            error: isPlatformAdmin(user.roles)
              ? pricesEnvCheck.error
              : 'Plan pricing is currently being synchronized. Please try again shortly.',
            blocked: true,
          },
          { status: 503 }
        );
      }

      // A9 / Item #21: Always verify full Whop variant snapshot (product, currency, billing cycle, price) before paid checkout
      const snapshotCheck = await adapter.verifyPlanVariantSnapshot(plan.planId, plan.monthlyPriceMinor);
      if (!snapshotCheck.ok) {
        return NextResponse.json(
          {
            error: isPlatformAdmin(user.roles)
              ? snapshotCheck.error
              : 'Plan pricing is currently being synchronized. Please try again shortly.',
            blocked: true,
          },
          { status: 503 }
        );
      }

      // A5: Enforce idempotency key & prevent concurrent duplicate pending orders per workspace (even across different plans — Item #26)
      const rawIdemKey =
        req.headers.get('idempotency-key')?.trim() ||
        (typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '');
      const idempotencyKey = /^[A-Za-z0-9._:-]{8,120}$/.test(rawIdemKey) ? rawIdemKey : null;

      if (idempotencyKey) {
        const [existingIdem] = await db
          .select({ id: billingOrders.id, orderRef: billingOrders.orderRef, status: billingOrders.status })
          .from(billingOrders)
          .where(and(eq(billingOrders.ownerUserId, user.id), eq(billingOrders.idempotencyKey, idempotencyKey)))
          .limit(1);
        if (existingIdem) {
          return NextResponse.json(
            {
              error: `An order already exists for this idempotency key (${existingIdem.orderRef}).`,
              orderRef: existingIdem.orderRef,
              status: existingIdem.status,
              duplicate: true,
            },
            { status: 409 }
          );
        }
      }

      const [existingPending] = await db
        .select({
          id: billingOrders.id,
          orderRef: billingOrders.orderRef,
          catalogPriceId: billingOrders.catalogPriceId,
        })
        .from(billingOrders)
        .where(
          and(
            eq(billingOrders.workspaceType, workspaceType),
            eq(billingOrders.workspaceId, workspaceId),
            eq(billingOrders.status, 'pending')
          )
        )
        .limit(1);
      if (existingPending) {
        return NextResponse.json(
          {
            error:
              existingPending.catalogPriceId === plan.planId
                ? 'A pending checkout already exists for this workspace and plan. Complete or wait for it to expire before retrying.'
                : `A pending checkout (${existingPending.catalogPriceId}) already exists for this workspace. Complete or cancel it before starting a different plan change.`,
            orderRef: existingPending.orderRef,
            pendingPlanId: existingPending.catalogPriceId,
            duplicate: true,
          },
          { status: 409 }
        );
      }

      const whopPlanId = getWhopPlanIdForPlan(plan.planId)!;
      const isPlanChangeOrder =
        dedup.orderType === 'upgrade' || dedup.orderType === 'downgrade' || dedup.orderType === 'lateral';
      const effectiveTiming =
        dedup.changeKind === 'downgrade' ? 'period_end_scheduled' : 'immediate';
      const effectiveAt =
        dedup.changeKind === 'downgrade' && existingSub?.currentPeriodEnd
          ? new Date(existingSub.currentPeriodEnd)
          : null;

      // Item 4: Never open a competing immediate checkout for a scheduled period-end downgrade.
      if (dedup.changeKind === 'downgrade' && existingSub) {
        const [scheduledOrder] = await db
          .insert(billingOrders)
          .values({
            orderRef,
            ownerUserId: user.id,
            subscriptionId: existingSub.id,
            workspaceType,
            workspaceId,
            orderType: 'downgrade',
            changeKind: 'downgrade',
            effectiveTiming: 'period_end_scheduled',
            effectiveAt,
            catalogPriceId: plan.planId,
            priceVersion: plan.priceVersion,
            quantity: 1,
            amountMinor: plan.monthlyPriceMinor,
            currency: 'USD',
            provider: existingSub.provider || 'whop',
            status: 'scheduled',
            fulfillmentStatus: 'pending',
            idempotencyKey,
            metadata: {
              planId: plan.planId,
              whopPlanId,
              workspaceType,
              workspaceId,
              orderKind: 'downgrade',
              planChangeKind: 'downgrade',
              effectiveTiming: 'period_end_scheduled',
              effectiveAt: effectiveAt ? effectiveAt.toISOString() : null,
              previousSubscriptionId: existingSub.id,
              previousMembershipId: existingSub.providerSubscriptionRef ?? null,
            },
          })
          .returning();

        await recordAuditLog({
          actorUserId: user.id,
          action: 'BILLING_DOWNGRADE_SCHEDULED',
          targetType: 'billing_order',
          targetId: String(scheduledOrder.id),
          metadata: {
            orderRef,
            fromPlan: existingSub.catalogPriceId,
            toPlan: plan.planId,
            effectiveAt: effectiveAt ? effectiveAt.toISOString() : null,
            workspaceType,
            workspaceId,
          },
        });

        return NextResponse.json(
          {
            ok: true,
            scheduled: true,
            orderRef,
            changeKind: 'downgrade',
            effectiveTiming: 'period_end_scheduled',
            effectiveAt: effectiveAt ? effectiveAt.toISOString() : null,
            notice: 'Downgrade scheduled for the end of the current billing period. No immediate checkout was created.',
          },
          { status: 200 }
        );
      }

      const persistedOrderType = dedup.orderType;
      let order: typeof billingOrders.$inferSelect;
      try {
        [order] = await db
          .insert(billingOrders)
          .values({
            orderRef,
            ownerUserId: user.id,
            // Never bind a pending plan-change order directly to an active subscription, so a failed/abandoned checkout cannot revoke existing access.
            subscriptionId: isPlanChangeOrder ? null : (existingSub?.id ?? null),
            workspaceType,
            workspaceId,
            orderType: persistedOrderType,
            changeKind: dedup.changeKind,
            effectiveTiming,
            effectiveAt,
            catalogPriceId: plan.planId,
            priceVersion: plan.priceVersion,
            quantity: 1,
            amountMinor: plan.monthlyPriceMinor,
            currency: 'USD',
            provider: 'whop',
            status: 'pending',
            fulfillmentStatus: 'pending',
            idempotencyKey,
            metadata: {
              planId: plan.planId,
              whopPlanId,
              variantSnapshot: snapshotCheck.snapshot,
              workspaceType,
              workspaceId,
              expectedPriceMinor: plan.monthlyPriceMinor,
              priceSnapshotMinor: plan.monthlyPriceMinor,
              orderKind: dedup.orderType,
              planChangeKind: dedup.changeKind,
              effectiveTiming,
              effectiveAt: effectiveAt ? effectiveAt.toISOString() : null,
              previousSubscriptionId: existingSub?.id ?? null,
              previousMembershipId: existingSub?.providerSubscriptionRef ?? null,
            },
          })
          .returning();
      } catch (insertErr) {
        const pgCode =
          (insertErr as { code?: string; cause?: { code?: string } })?.code ||
          (insertErr as { cause?: { code?: string } })?.cause?.code;
        if (pgCode === '23505') {
          return NextResponse.json(
            {
              error: 'A concurrent checkout request is already pending for this workspace and plan.',
              duplicate: true,
            },
            { status: 409 }
          );
        }
        throw insertErr;
      }

      const appBase = getAppBaseUrl(req);
      const checkout = await adapter.createCheckout({
        orderRef,
        planId: plan.planId,
        sidequestUserId: user.id,
        workspaceType,
        workspaceId,
        // NOTE: redirect_url is strictly for UX return — access is NEVER granted from this URL.
        redirectUrl: `${appBase}/billing?order=${encodeURIComponent(orderRef)}&returned=1`,
      });

      if (!checkout.ok) {
        await db
          .update(billingOrders)
          .set({ status: 'failed', failureReason: checkout.error, updatedAt: new Date() })
          .where(eq(billingOrders.id, order.id));
        return NextResponse.json(
          { error: checkout.error, blocked: checkout.blocked, orderRef },
          { status: checkout.blocked ? 503 : 502 }
        );
      }

      await db
        .update(billingOrders)
        .set({
          metadata: {
            ...(order.metadata && typeof order.metadata === 'object' ? (order.metadata as Record<string, unknown>) : {}),
            planId: plan.planId,
            whopPlanId: checkout.whopPlanId,
            checkoutConfigId: checkout.checkoutConfigId,
            workspaceType,
            workspaceId,
            expectedPriceMinor: plan.monthlyPriceMinor,
            previousSubscriptionId: existingSub?.id ?? null,
            previousMembershipId: existingSub?.providerSubscriptionRef ?? null,
          },
          updatedAt: new Date(),
        })
        .where(eq(billingOrders.id, order.id));

      await recordAuditLog({
        actorUserId: user.id,
        action: 'BILLING_WHOP_CHECKOUT_CREATED',
        targetType: 'billing_order',
        targetId: String(order.id),
        metadata: {
          orderRef,
          planId: plan.planId,
          workspaceType,
          workspaceId,
          amountMinor: plan.monthlyPriceMinor,
          currency: 'USD',
        },
      });

      return NextResponse.json(
        {
          ok: true,
          orderRef,
          checkoutConfigId: checkout.checkoutConfigId,
          checkoutUrl: checkout.checkoutUrl,
          amountMinor: plan.monthlyPriceMinor,
          currency: 'USD',
          notice: 'Access is granted ONLY after verified Whop webhook confirmation.',
        },
        { status: 201 }
      );
    }

    if (action === 'cancel_subscription') {
      const subscriptionId = parsePositiveInt(body.subscriptionId);
      if (!subscriptionId) {
        return NextResponse.json({ error: 'Valid subscriptionId required' }, { status: 400 });
      }
      const [sub] = await db
        .select()
        .from(billingSubscriptions)
        .where(eq(billingSubscriptions.id, subscriptionId))
        .limit(1);
      if (!sub) {
        return NextResponse.json({ error: 'Subscription not found' }, { status: 404 });
      }
      if (sub.ownerUserId !== user.id && !isPlatformAdmin(user.roles)) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
      const transition = transitionSubscriptionStatus(sub.status as SubscriptionStatus, 'canceled');
      if (!transition.ok) {
        return NextResponse.json({ error: transition.error }, { status: 400 });
      }

      // If backed by a Whop membership, cancel auto-renewal at period end via SDK and confirm flag
      if (sub.providerSubscriptionRef && sub.providerSubscriptionRef.startsWith('mem_')) {
        const adapter = getPaymentProviderAdapter();
        const canceled = await adapter.cancelMembershipAtPeriodEnd(sub.providerSubscriptionRef);
        if (!canceled.ok || !canceled.cancelAtPeriodEnd) {
          return NextResponse.json(
            { error: canceled.error || 'Could not confirm cancellation of renewal at Whop.' },
            { status: 502 }
          );
        }
      }

      const [updated] = await db
        .update(billingSubscriptions)
        .set({
          cancelAtPeriodEnd: true,
          canceledAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(billingSubscriptions.id, subscriptionId))
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'BILLING_SUB_CANCEL_REQUESTED',
        targetType: 'billing_subscription',
        targetId: String(subscriptionId),
        metadata: { planId: sub.catalogPriceId, workspaceType: sub.workspaceType, workspaceId: sub.workspaceId },
      });
      return NextResponse.json({ subscription: updated });
    }

    if (action === 'resume_subscription') {
      const subscriptionId = parsePositiveInt(body.subscriptionId);
      if (!subscriptionId) {
        return NextResponse.json({ error: 'Valid subscriptionId required' }, { status: 400 });
      }
      const [sub] = await db
        .select()
        .from(billingSubscriptions)
        .where(eq(billingSubscriptions.id, subscriptionId))
        .limit(1);
      if (!sub) {
        return NextResponse.json({ error: 'Subscription not found' }, { status: 404 });
      }
      if (sub.ownerUserId !== user.id && !isPlatformAdmin(user.roles)) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
      if (!sub.cancelAtPeriodEnd) {
        return NextResponse.json({ ok: true, subscription: sub, alreadyActive: true });
      }
      // For Whop-backed memberships, direct the user to Whop portal honestly rather than claiming renewal resumed locally
      if (sub.providerSubscriptionRef && sub.providerSubscriptionRef.startsWith('mem_')) {
        return NextResponse.json({
          ok: false,
          requiresProviderPortal: true,
          portalUrl: `https://whop.com/hub/${encodeURIComponent(sub.providerSubscriptionRef)}`,
          error: 'Manage or resume auto-renewal directly in your Whop Billing Portal. SIDEQUEST updates automatically once confirmed by webhook.',
        }, { status: 409 });
      }
      const [updated] = await db
        .update(billingSubscriptions)
        .set({ cancelAtPeriodEnd: false, canceledAt: null, updatedAt: new Date() })
        .where(eq(billingSubscriptions.id, subscriptionId))
        .returning();
      return NextResponse.json({ ok: true, subscription: updated });
    }

    return NextResponse.json({ error: 'Unsupported billing action' }, { status: 400 });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Migration 0011/0012 is pending on this database.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Billing POST failed', err);
    return NextResponse.json({ error: 'Failed to process billing request' }, { status: 500 });
  }
}
