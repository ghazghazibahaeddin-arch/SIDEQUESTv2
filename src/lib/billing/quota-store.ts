import crypto from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db } from '@/src/db/index.ts';
import {
  billingSubscriptions,
  notifications,
  quotaBalances,
  servers,
  usageLedger,
} from '@/src/db/schema.ts';
import {
  getPlanRank,
  getQuotaLimitForPlan,
  isValidPlanId,
  type BillingWorkspaceScope,
  type PlanId,
  type QuotaMetric,
} from './catalog.ts';
import { evaluateQuotaConsumption, type QuotaConsumptionDecision } from './quotas.ts';
import { hasActiveEntitlementPeriod, resolveActiveCycleWindow } from './integrity.ts';

export interface AtomicConsumeParams {
  workspaceType: BillingWorkspaceScope;
  workspaceId: number;
  actorUserId: number | null;
  metric: QuotaMetric;
  delta: number;
  operationId: string;
  reason: string;
  notifyUserId?: number | null;
  metadata?: Record<string, unknown>;
  /** Optional clock override for deterministic tests. */
  now?: Date;
}

export interface ConsumeQuotaOutcome {
  decision: QuotaConsumptionDecision;
  idempotentReplay: boolean;
  planId: PlanId;
  cycleStart: Date;
  cycleEnd: Date;
}

/**
 * Core transaction-safe quota consumer shared by both standalone calls and
 * multi-step route transactions (so failed entity inserts automatically roll back quota).
 */
export async function consumeWorkspaceQuotaAtomicWithTx(
  tx: any,
  params: AtomicConsumeParams
): Promise<ConsumeQuotaOutcome> {
  const now = params.now ?? new Date();
  const cleanDelta = Number(params.delta);
  if (!Number.isInteger(cleanDelta) || cleanDelta <= 0) {
    const fallback = resolveActiveCycleWindow(null, now);
    return {
      planId: 'free',
      idempotentReplay: false,
      cycleStart: fallback.cycleStart,
      cycleEnd: fallback.cycleEnd,
      decision: evaluateQuotaConsumption(
        { metric: params.metric, limitValue: 0, usedValue: 0, alert80Sent: false, alert95Sent: false },
        cleanDelta
      ),
    };
  }

  const opId = params.operationId.trim() || `op_${crypto.randomUUID()}`;

  // 1. Resolve workspace primary subscription server-side (plus server->org inheritance)
  const [directSub] = await tx
    .select()
    .from(billingSubscriptions)
    .where(
      and(
        eq(billingSubscriptions.workspaceType, params.workspaceType),
        eq(billingSubscriptions.workspaceId, params.workspaceId)
      )
    )
    .limit(1);

  let effectiveSub = directSub ?? null;
  let effectivePlanId: PlanId =
    directSub && hasActiveEntitlementPeriod(directSub, now.getTime()) && isValidPlanId(directSub.catalogPriceId)
      ? directSub.catalogPriceId
      : 'free';

  if (params.workspaceType === 'server') {
    const [srv] = await tx
      .select({ organizationId: servers.organizationId })
      .from(servers)
      .where(eq(servers.id, params.workspaceId))
      .limit(1);
    if (srv?.organizationId) {
      const [orgSub] = await tx
        .select()
        .from(billingSubscriptions)
        .where(
          and(
            eq(billingSubscriptions.workspaceType, 'organization'),
            eq(billingSubscriptions.workspaceId, srv.organizationId)
          )
        )
        .limit(1);
      if (orgSub && hasActiveEntitlementPeriod(orgSub, now.getTime()) && isValidPlanId(orgSub.catalogPriceId)) {
        if (getPlanRank(orgSub.catalogPriceId) > getPlanRank(effectivePlanId)) {
          effectivePlanId = orgSub.catalogPriceId;
          effectiveSub = orgSub;
        }
      }
    }
  }

  // Derive stable cycle from verified subscription period (or UTC 1st-of-month fallback)
  const { cycleStart, cycleEnd } = resolveActiveCycleWindow(effectiveSub, now);
  const billingCycle = `${cycleStart.toISOString().slice(0, 10)}/${cycleEnd.toISOString().slice(0, 10)}`;
  const planLimit = getQuotaLimitForPlan(effectivePlanId, params.metric);

  // 2. Idempotent ledger check (replaying an old operationId NEVER refunds or double-consumes)
  const [existingOp] = await tx
    .select()
    .from(usageLedger)
    .where(eq(usageLedger.operationId, opId))
    .limit(1);

  if (existingOp) {
    const [bal] = await tx
      .select()
      .from(quotaBalances)
      .where(
        and(
          eq(quotaBalances.workspaceType, params.workspaceType),
          eq(quotaBalances.workspaceId, params.workspaceId),
          eq(quotaBalances.metric, params.metric),
          eq(quotaBalances.cycleStart, cycleStart)
        )
      )
      .limit(1);
    const cap = bal ? bal.limitValue : planLimit;
    const used = bal ? bal.usedValue : 0;
    return {
      planId: effectivePlanId,
      idempotentReplay: true,
      cycleStart,
      cycleEnd,
      decision: {
        allowed: true,
        httpStatus: 200,
        newUsedValue: used,
        totalCapacity: cap,
        remaining: Math.max(0, cap - used),
        utilizationPercent: cap > 0 ? Math.round((used / cap) * 100) : 100,
        triggeredAlert: null,
        quotaExceeded: false,
        reason: 'Duplicate operationId ignored (idempotent).',
      },
    };
  }

  // 3. Ensure quota row exists for this workspace/metric cycle with server-computed plan limit
  let [row] = await tx
    .select()
    .from(quotaBalances)
    .where(
      and(
        eq(quotaBalances.workspaceType, params.workspaceType),
        eq(quotaBalances.workspaceId, params.workspaceId),
        eq(quotaBalances.metric, params.metric),
        eq(quotaBalances.cycleStart, cycleStart)
      )
    )
    .limit(1);

  if (!row) {
    const inserted = await tx
      .insert(quotaBalances)
      .values({
        workspaceType: params.workspaceType,
        workspaceId: params.workspaceId,
        metric: params.metric,
        cycleStart,
        cycleEnd,
        limitValue: planLimit,
        topupValue: 0,
        usedValue: 0,
      })
      .onConflictDoNothing()
      .returning();
    if (inserted[0]) {
      row = inserted[0];
    } else {
      const [refetched] = await tx
        .select()
        .from(quotaBalances)
        .where(
          and(
            eq(quotaBalances.workspaceType, params.workspaceType),
            eq(quotaBalances.workspaceId, params.workspaceId),
            eq(quotaBalances.metric, params.metric),
            eq(quotaBalances.cycleStart, cycleStart)
          )
        )
        .limit(1);
      row = refetched;
    }
  } else if (row.limitValue !== planLimit) {
    // Sync limit strictly to active server plan while PRESERVING usedValue mid-cycle
    const [synced] = await tx
      .update(quotaBalances)
      .set({ limitValue: planLimit, topupValue: 0, updatedAt: new Date() })
      .where(eq(quotaBalances.id, row.id))
      .returning();
    if (synced) row = synced;
  }

  // 4. Atomic conditional UPDATE (prevents concurrent race-condition overshoot)
  const updatedRows = await tx
    .update(quotaBalances)
    .set({
      usedValue: sql`${quotaBalances.usedValue} + ${cleanDelta}`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(quotaBalances.id, row.id),
        sql`${quotaBalances.usedValue} + ${cleanDelta} <= ${quotaBalances.limitValue}`
      )
    )
    .returning();

  if (updatedRows.length === 0) {
    const decision = evaluateQuotaConsumption(
      {
        metric: params.metric,
        limitValue: row.limitValue,
        usedValue: row.usedValue,
        alert80Sent: row.alert80Sent,
        alert95Sent: row.alert95Sent,
      },
      cleanDelta
    );
    return { planId: effectivePlanId, idempotentReplay: false, cycleStart, cycleEnd, decision };
  }

  const updated = updatedRows[0];
  const totalCapacity = updated.limitValue;
  const pct = totalCapacity > 0 ? Math.round((updated.usedValue / totalCapacity) * 100) : 100;
  let triggeredAlert: '80' | '95' | '100' | null = null;

  if (pct >= 100) {
    triggeredAlert = '100';
  } else if (pct >= 95 && !updated.alert95Sent) {
    triggeredAlert = '95';
    await tx.update(quotaBalances).set({ alert95Sent: true }).where(eq(quotaBalances.id, updated.id));
  } else if (pct >= 80 && !updated.alert80Sent) {
    triggeredAlert = '80';
    await tx.update(quotaBalances).set({ alert80Sent: true }).where(eq(quotaBalances.id, updated.id));
  }

  const remaining = Math.max(0, totalCapacity - updated.usedValue);
  await tx.insert(usageLedger).values({
    operationId: opId,
    workspaceType: params.workspaceType,
    workspaceId: params.workspaceId,
    actorUserId: params.actorUserId,
    metric: params.metric,
    delta: cleanDelta,
    balanceAfter: remaining,
    reason: params.reason,
    metadata: {
      ...(params.metadata ?? {}),
      planId: effectivePlanId,
      billingCycle,
    },
  });

  if (triggeredAlert && params.notifyUserId) {
    await tx.insert(notifications).values({
      userId: params.notifyUserId,
      type: 'quota_alert',
      title: `Quota Alert (${triggeredAlert}%): ${params.metric}`,
      body: `Your ${params.workspaceType} workspace (${effectivePlanId}) has used ${updated.usedValue} of ${totalCapacity} (${pct}%). No automatic charge will be made.`,
      linkPath: '/billing',
    });
  }

  return {
    planId: effectivePlanId,
    idempotentReplay: false,
    cycleStart,
    cycleEnd,
    decision: {
      allowed: true,
      httpStatus: 200,
      newUsedValue: updated.usedValue,
      totalCapacity,
      remaining,
      utilizationPercent: pct,
      triggeredAlert,
      quotaExceeded: false,
      reason: 'Quota consumed successfully.',
    },
  };
}

/**
 * Standalone atomic PostgreSQL-backed quota consumption.
 */
export async function consumeWorkspaceQuotaAtomic(
  params: AtomicConsumeParams
): Promise<ConsumeQuotaOutcome> {
  return db.transaction((tx) => consumeWorkspaceQuotaAtomicWithTx(tx, params));
}

export class QuotaExceededError extends Error {
  readonly status: number;
  readonly payload: Record<string, unknown>;
  constructor(outcome: ConsumeQuotaOutcome, metric: QuotaMetric) {
    super(outcome.decision.reason);
    this.name = 'QuotaExceededError';
    this.status = outcome.decision.httpStatus;
    this.payload = {
      error: outcome.decision.reason,
      quotaExceeded: outcome.decision.quotaExceeded,
      metric,
      planId: outcome.planId,
      used: outcome.decision.newUsedValue,
      limit: outcome.decision.totalCapacity,
      remaining: outcome.decision.remaining,
      upgradeUrl: '/billing',
    };
  }
}

/**
 * Enforces a quota gate inside a standalone DB call for mutation endpoints.
 * When billing schema migrations 0011/0012 are not yet applied on a staging DB (`42P01`),
 * gracefully skips enforcement ONLY on core non-billing endpoints so existing features
 * keep functioning until billingSchemaReady === true (billing routes themselves return 503).
 */
export async function enforceQuotaGate(
  params: AtomicConsumeParams
): Promise<
  | { allowed: true; skippedPendingMigration: boolean; planId?: PlanId }
  | { allowed: false; status: number; body: Record<string, unknown> }
> {
  try {
    const out = await consumeWorkspaceQuotaAtomic(params);
    if (!out.decision.allowed) {
      return {
        allowed: false,
        status: out.decision.httpStatus,
        body: {
          error: out.decision.reason,
          quotaExceeded: out.decision.quotaExceeded,
          metric: params.metric,
          planId: out.planId,
          used: out.decision.newUsedValue,
          limit: out.decision.totalCapacity,
          remaining: out.decision.remaining,
          upgradeUrl: '/billing',
        },
      };
    }
    return { allowed: true, skippedPendingMigration: false, planId: out.planId };
  } catch (err) {
    if (classifyDatabaseSetupError(err) === 'schema_missing') {
      return { allowed: true, skippedPendingMigration: true };
    }
    throw err;
  }
}
