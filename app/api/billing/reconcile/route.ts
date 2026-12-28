import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { and, eq, lte, or, sql } from 'drizzle-orm';
import { db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  billingMembershipCancellations,
  billingOrders,
  billingWebhookEvents,
} from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import { getPaymentProviderAdapter } from '@/src/lib/billing/provider.ts';
import { isPlatformAdmin } from '@/src/lib/rbac.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';

export const dynamic = 'force-dynamic';

function isAuthorizedReconcileCaller(req: NextRequest): boolean {
  const configured = (process.env.BILLING_RECONCILE_SECRET || process.env.CRON_SECRET || '').trim();
  const provided = (req.headers.get('x-reconcile-secret') || '').trim();
  if (!configured || !provided) return false;
  const a = Buffer.from(configured);
  const b = Buffer.from(provided);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * POST /api/billing/reconcile
 *
 * Protected reconciliation endpoint (admin session OR `x-reconcile-secret` matching
 * BILLING_RECONCILE_SECRET / CRON_SECRET):
 *  1. Recovers stale `processing` webhook leases so retries can reclaim them (A2).
 *  2. Retries due old-membership cancellations in `billing_membership_cancellations`
 *     with backoff & dead-letter after 8 attempts (A11).
 *  3. Reports succeeded orders stuck in `fulfillment_status = 'entitlement_pending'` (A1).
 */
export async function POST(req: NextRequest) {
  const secretOk = isAuthorizedReconcileCaller(req);
  if (!secretOk) {
    const user = await verifyBearerUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }
    if (!isPlatformAdmin(user.roles)) {
      return NextResponse.json({ error: 'Administrator privileges required.' }, { status: 403 });
    }
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database unavailable.', setupRequired: true }, { status: 503 });
  }

  try {
    const staleReleased = await db
      .update(billingWebhookEvents)
      .set({
        processingStatus: 'retryable',
        leaseOwner: null,
        leaseExpiresAt: null,
        nextRetryAt: new Date(),
        lastErrorCode: 'lease_expired_recovered',
      })
      .where(
        and(
          eq(billingWebhookEvents.processingStatus, 'processing'),
          lte(billingWebhookEvents.leaseExpiresAt, new Date())
        )
      )
      .returning({ id: billingWebhookEvents.id });

    const stuckOrders = await db
      .select({ id: billingOrders.id, orderRef: billingOrders.orderRef, workspaceType: billingOrders.workspaceType, workspaceId: billingOrders.workspaceId })
      .from(billingOrders)
      .where(
        and(
          eq(billingOrders.status, 'succeeded'),
          eq(billingOrders.fulfillmentStatus, 'entitlement_pending')
        )
      )
      .limit(50);

    const adapter = getPaymentProviderAdapter();
    let cancellationsSucceeded = 0;
    let cancellationsFailed = 0;
    let cancellationsDeadLetter = 0;

    try {
      const dueCancels = await db
        .select()
        .from(billingMembershipCancellations)
        .where(
          and(
            or(
              eq(billingMembershipCancellations.status, 'pending'),
              eq(billingMembershipCancellations.status, 'retryable')
            ),
            lte(billingMembershipCancellations.nextRetryAt, new Date())
          )
        )
        .limit(20);

      for (const job of dueCancels) {
        if (job.attemptCount >= 8) {
          await db
            .update(billingMembershipCancellations)
            .set({ status: 'dead_letter', leaseOwner: null, leaseExpiresAt: null, updatedAt: new Date() })
            .where(eq(billingMembershipCancellations.id, job.id));
          cancellationsDeadLetter += 1;
          continue;
        }
        const cancelRes = await adapter.cancelMembershipAtPeriodEnd(
          job.oldMembershipId,
          `Reconciliation retry for superseded membership (order #${job.orderId ?? 'n/a'}).`
        );
        if (cancelRes.ok) {
          await db
            .update(billingMembershipCancellations)
            .set({
              status: 'completed',
              attemptCount: sql`${billingMembershipCancellations.attemptCount} + 1`,
              completedAt: new Date(),
              leaseOwner: null,
              leaseExpiresAt: null,
              updatedAt: new Date(),
            })
            .where(eq(billingMembershipCancellations.id, job.id));
          cancellationsSucceeded += 1;
        } else {
          const nextDelayMs = Math.min(6 * 60 * 60_000, 60_000 * 2 ** Math.min(job.attemptCount, 6));
          await db
            .update(billingMembershipCancellations)
            .set({
              status: 'retryable',
              attemptCount: sql`${billingMembershipCancellations.attemptCount} + 1`,
              nextRetryAt: new Date(Date.now() + nextDelayMs),
              lastError: String(cancelRes.error || 'Provider cancellation failed').slice(0, 400),
              leaseOwner: null,
              leaseExpiresAt: null,
              updatedAt: new Date(),
            })
            .where(eq(billingMembershipCancellations.id, job.id));
          cancellationsFailed += 1;
        }
      }
    } catch (cancelErr) {
      const pgCode =
        (cancelErr as { code?: string; cause?: { code?: string } })?.code ||
        (cancelErr as { cause?: { code?: string } })?.cause?.code;
      if (pgCode !== '42P01') throw cancelErr;
    }

    return NextResponse.json({
      ok: true,
      staleWebhookLeasesReleased: staleReleased.length,
      stuckOrdersCount: stuckOrders.length,
      stuckOrders,
      cancellations: {
        succeeded: cancellationsSucceeded,
        failed: cancellationsFailed,
        deadLetter: cancellationsDeadLetter,
      },
      ranAt: new Date().toISOString(),
    });
  } catch (err) {
    logRouteError('Billing reconciliation failed', err);
    return NextResponse.json({ error: 'Reconciliation failed.' }, { status: 500 });
  }
}
