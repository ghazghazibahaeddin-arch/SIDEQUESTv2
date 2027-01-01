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

/**
 * Capacity / stock metrics do NOT reset on monthly cycle rollovers or plan transitions.
 * They are tracked on a single permanent epoch window and decremented on deletion.
 */
export const PERSISTENT_STOCK_METRICS = new Set<QuotaMetric>([
  'servers',
  'resources',
  'team_seats',
  'storage_bytes',
  'asset_projects',
  'communities',
  'community_members',
]);

const STOCK_CYCLE_START = new Date('2020-01-01T00:00:00.000Z');
const STOCK_CYCLE_END = new Date('2099-12-31T23:59:59.999Z');

export function resolveMetricCycleWindow(
  metric: QuotaMetric,
  sub: { status: string; currentPeriodStart: Date | string | null; currentPeriodEnd: Date | string | null; metadata?: unknown } | null,
  now: Date
): { cycleStart: Date; cycleEnd: Date } {
  if (PERSISTENT_STOCK_METRICS.has(metric)) {
    return { cycleStart: STOCK_CYCLE_START, cycleEnd: STOCK_CYCLE_END };
  }
  return resolveActiveCycleWindow(sub, now);
}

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
  /** Optional canonical hash binding the operationId to the exact logical request payload. */
  payloadHash?: string;
  /** Optional clock override for deterministic tests. */
  now?: Date;
}

export class IdempotencyConflictError extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = 'IdempotencyConflictError';
  }
}

export function evaluateIdempotencyReplay(
  existingOp: {
    workspaceType: string;
    workspaceId: number;
    metric: string;
    delta: number;
    actorUserId: number | null;
    metadata?: unknown;
  },
  incoming: {
    workspaceType: string;
    workspaceId: number;
    metric: string;
    delta: number;
    actorUserId: number | null;
    payloadHash?: string;
  }
): { ok: true } | { ok: false; reason: string } {
  if (
    existingOp.workspaceType !== incoming.workspaceType ||
    Number(existingOp.workspaceId) !== Number(incoming.workspaceId) ||
    existingOp.metric !== incoming.metric ||
    Number(existingOp.delta) !== Number(incoming.delta)
  ) {
    return {
      ok: false,
      reason: 'Idempotency conflict: operationId was already used with a different workspace, metric, or delta.',
    };
  }
  if (
    incoming.actorUserId !== null &&
    existingOp.actorUserId !== null &&
    Number(existingOp.actorUserId) !== Number(incoming.actorUserId)
  ) {
    return {
      ok: false,
      reason: 'Idempotency conflict: operationId belongs to a different actor.',
    };
  }
  const existingMeta =
    existingOp.metadata && typeof existingOp.metadata === 'object'
      ? (existingOp.metadata as Record<string, unknown>)
      : {};
  const existingHash = typeof existingMeta.payloadHash === 'string' ? existingMeta.payloadHash : null;
  if (incoming.payloadHash && existingHash && incoming.payloadHash !== existingHash) {
    return {
      ok: false,
      reason: 'Idempotency conflict: operationId was already used with a different request payload.',
    };
  }
  return { ok: true };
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

  // Strict per-tenant quota policy: limits, usage, and renewal cycle come ONLY from the target
  // tenant's active subscription (with explicit server->parentOrg inheritance for linked servers).
  // Unrelated organizations, servers, or communities owned by the same user never pool or boost quotas.

  // Derive stable cycle: permanent epoch window for stock metrics (#17/#18), billing cycle for monthly metrics
  const { cycleStart, cycleEnd } = resolveMetricCycleWindow(params.metric, effectiveSub, now);
  const billingCycle = PERSISTENT_STOCK_METRICS.has(params.metric)
    ? 'persistent_stock'
    : `${cycleStart.toISOString().slice(0, 10)}/${cycleEnd.toISOString().slice(0, 10)}`;
  const planLimit = getQuotaLimitForPlan(effectivePlanId, params.metric);

  // 2. Idempotent ledger check (replaying an old operationId NEVER refunds or double-consumes)
  const [existingOp] = await tx
    .select()
    .from(usageLedger)
    .where(eq(usageLedger.operationId, opId))
    .limit(1);

  if (existingOp) {
    const replayCheck = evaluateIdempotencyReplay(existingOp, {
      workspaceType: params.workspaceType,
      workspaceId: params.workspaceId,
      metric: params.metric,
      delta: cleanDelta,
      actorUserId: params.actorUserId,
      payloadHash: params.payloadHash,
    });
    if (!replayCheck.ok) {
      throw new IdempotencyConflictError(replayCheck.reason);
    }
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
      ...(params.payloadHash ? { payloadHash: params.payloadHash } : {}),
      planId: effectivePlanId,
      billingCycle,
    },
  });

  if (triggeredAlert && params.notifyUserId) {
    const alertHref = buildTenantBillingUrl(params.workspaceType, params.workspaceId, params.metric);
    await tx.insert(notifications).values({
      userId: params.notifyUserId,
      type: 'quota_alert',
      title: `Quota Alert (${triggeredAlert}%): ${params.metric}`,
      body: `Your ${params.workspaceType} workspace (${effectivePlanId}) has used ${updated.usedValue} of ${totalCapacity} (${pct}%). No automatic charge will be made.`,
      linkPath: alertHref,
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

/**
 * Releases persistent capacity/stock quota on delete/remove/leave (never goes below zero).
 */
export async function releaseWorkspaceQuotaAtomic(params: {
  workspaceType: BillingWorkspaceScope;
  workspaceId: number;
  actorUserId: number | null;
  metric: QuotaMetric;
  delta?: number;
  operationId: string;
  reason: string;
}): Promise<void> {
  if (!PERSISTENT_STOCK_METRICS.has(params.metric)) return;
  const dec = Math.max(1, Math.trunc(params.delta ?? 1));
  try {
    await db.transaction(async (tx) => {
      const [existingOp] = await tx
        .select({ id: usageLedger.id })
        .from(usageLedger)
        .where(eq(usageLedger.operationId, params.operationId))
        .limit(1);
      if (existingOp) return;
      const [bal] = await tx
        .update(quotaBalances)
        .set({
          usedValue: sql`GREATEST(0, ${quotaBalances.usedValue} - ${dec})`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(quotaBalances.workspaceType, params.workspaceType),
            eq(quotaBalances.workspaceId, params.workspaceId),
            eq(quotaBalances.metric, params.metric),
            eq(quotaBalances.cycleStart, STOCK_CYCLE_START)
          )
        )
        .returning();
      if (bal) {
        await tx.insert(usageLedger).values({
          operationId: params.operationId,
          workspaceType: params.workspaceType,
          workspaceId: params.workspaceId,
          actorUserId: params.actorUserId,
          metric: params.metric,
          delta: -dec,
          balanceAfter: Math.max(0, bal.limitValue - bal.usedValue),
          reason: params.reason,
          metadata: { billingCycle: 'persistent_stock', released: true },
        });
      }
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err) === 'schema_missing') return;
    throw err;
  }
}

export function buildTenantBillingUrl(
  workspaceType: BillingWorkspaceScope,
  workspaceId: number,
  metric?: QuotaMetric
): string {
  const sp = new URLSearchParams();
  sp.set('workspaceType', workspaceType);
  if (workspaceType !== 'personal' && workspaceId > 0) {
    sp.set('workspaceId', String(workspaceId));
  }
  if (metric) {
    sp.set('metric', metric);
  }
  return `/billing?${sp.toString()}`;
}

export class QuotaExceededError extends Error {
  readonly status: number;
  readonly payload: Record<string, unknown>;
  constructor(
    outcome: ConsumeQuotaOutcome,
    metric: QuotaMetric,
    workspaceType?: BillingWorkspaceScope,
    workspaceId?: number
  ) {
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
      upgradeUrl: workspaceType
        ? buildTenantBillingUrl(workspaceType, workspaceId ?? 0, metric)
        : `/billing?metric=${encodeURIComponent(metric)}`,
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
          workspaceType: params.workspaceType,
          workspaceId: params.workspaceId,
          upgradeUrl: buildTenantBillingUrl(params.workspaceType, params.workspaceId, params.metric),
        },
      };
    }
    return { allowed: true, skippedPendingMigration: false, planId: out.planId };
  } catch (err) {
    if (err instanceof IdempotencyConflictError) {
      return {
        allowed: false,
        status: 409,
        body: { error: err.message, idempotencyConflict: true },
      };
    }
    if (classifyDatabaseSetupError(err) === 'schema_missing') {
      if (process.env.NODE_ENV === 'production') {
        return {
          allowed: false,
          status: 503,
          body: {
            error: 'Billing quota schema is not ready in production. Apply pending migrations before proceeding.',
            setupRequired: true,
          },
        };
      }
      return { allowed: true, skippedPendingMigration: true };
    }
    throw err;
  }
}
