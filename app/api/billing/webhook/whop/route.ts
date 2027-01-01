import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { and, eq, sql } from 'drizzle-orm';
import { db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  billingInvoices,
  billingMembershipCancellations,
  billingOrders,
  billingSubscriptions,
  billingWebhookEvents,
  notifications,
  quotaBalances,
} from '@/src/db/schema.ts';
import { recordAuditLog } from '@/src/lib/auth.ts';
import { encryptSecret } from '@/src/lib/crypto-vault.ts';
import {
  getQuotaLimitForPlan,
  getWhopPlanIdForPlan,
  getWhopProductId,
  isValidPlanId,
  resolvePlanById,
  resolvePlanIdFromWhopVariantId,
  type PlanId,
  type QuotaMetric,
} from '@/src/lib/billing/catalog.ts';
import {
  syncOrganizationLegacyPlanInTx,
} from '@/src/lib/billing/entitlements.ts';
import {
  addOneUtcMonthClamped,
  buildRenewalCycleKey,
  computeMonthlyPeriodWindow,
  hasActiveEntitlementPeriod,
  resolveActiveCycleWindow,
  transitionSubscriptionStatus,
  verifyWhopPaymentAgainstOrder,
  type SubscriptionStatus,
} from '@/src/lib/billing/integrity.ts';
import { getPaymentProviderAdapter } from '@/src/lib/billing/provider.ts';
import { resolveMetricCycleWindow } from '@/src/lib/billing/quota-store.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';

export const dynamic = 'force-dynamic';

/**
 * Whop Standard Webhooks endpoint (RAW BODY verification via `@whop/sdk/helpers` `unwrapWebhook`).
 * - NEVER reads `req.json()` before signature verification.
 * - Deduplicates deliveries using unique `event_key` in `billing_webhook_events`.
 * - Double-verifies payments/memberships against Whop API when configured.
 * - Enforces idempotent cycle renewal keys so quota is NEVER refreshed twice per period.
 */
export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  }

  const adapter = getPaymentProviderAdapter();
  const rawBody = await req.text();
  const headers: Record<string, string> = {};
  req.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });

  const unwrapped = adapter.verifyAndUnwrapWebhook(rawBody, headers);
  if (!unwrapped.ok) {
    return NextResponse.json({ error: unwrapped.error }, { status: unwrapped.status });
  }

  let claimedEvtId: number | null = null;
  let claimedLeaseOwner: string | null = null;
  try {
    const event = unwrapped.event;
    const eventType = String(event.type || event.action || 'unknown').toLowerCase();
    const data = (event.data && typeof event.data === 'object' ? event.data : {}) as Record<string, unknown>;
    const entityId = typeof data.id === 'string' ? data.id : null;
    const webhookId = unwrapped.webhookId || `${eventType}:${entityId || 'none'}:${Date.now()}`;
    const eventKey = `whop:${webhookId}`;

    const leaseOwner = `whop-worker:${process.pid}:${crypto.randomBytes(4).toString('hex')}`;
    const leaseMs = 5 * 60_000;
    const leaseExpiresAt = new Date(Date.now() + leaseMs);
    const maxAttempts = 8;

    // 1. Insert idempotency row with true atomic lease claim (`processing` + lease_owner + lease_expires_at)
    let [evtRow] = await db
      .insert(billingWebhookEvents)
      .values({
        provider: 'whop',
        eventKey,
        paymentRef: entityId,
        eventType,
        processingStatus: 'processing',
        attemptCount: 1,
        leaseOwner,
        leaseExpiresAt,
        payload: {
          webhookId,
          eventType,
          entityId,
          status: data.status ?? null,
          variantId: data.variant_id ?? null,
        },
      })
      .onConflictDoNothing({ target: billingWebhookEvents.eventKey })
      .returning();

    if (!evtRow) {
      const [existingEvt] = await db
        .select()
        .from(billingWebhookEvents)
        .where(eq(billingWebhookEvents.eventKey, eventKey))
        .limit(1);
      if (
        !existingEvt ||
        existingEvt.processingStatus === 'processed' ||
        existingEvt.processingStatus === 'ignored' ||
        existingEvt.processingStatus === 'dead_letter'
      ) {
        return NextResponse.json({
          ok: true,
          duplicate: true,
          deadLetter: existingEvt?.processingStatus === 'dead_letter',
          eventKey,
        });
      }
      const nowMs = Date.now();
      const leaseExpMs = existingEvt.leaseExpiresAt
        ? new Date(existingEvt.leaseExpiresAt).getTime()
        : existingEvt.receivedAt
          ? new Date(existingEvt.receivedAt).getTime() + leaseMs
          : 0;
      const nextRetryMs = existingEvt.nextRetryAt ? new Date(existingEvt.nextRetryAt).getTime() : 0;
      const attempts = Number(existingEvt.attemptCount || 0);
      const isRetryable =
        (existingEvt.processingStatus === 'failed' || existingEvt.processingStatus === 'retryable') &&
        nextRetryMs <= nowMs;
      const isExpiredLease =
        (existingEvt.processingStatus === 'processing' || existingEvt.processingStatus === 'received') &&
        leaseExpMs <= nowMs;
      if (!isRetryable && !isExpiredLease) {
        return NextResponse.json({ ok: true, inProgress: true, eventKey });
      }
      if (attempts >= maxAttempts) {
        await db
          .update(billingWebhookEvents)
          .set({
            processingStatus: 'dead_letter',
            lastErrorCode: 'max_attempts_exceeded',
            leaseOwner: null,
            leaseExpiresAt: null,
            processedAt: new Date(),
          })
          .where(eq(billingWebhookEvents.id, existingEvt.id));
        return NextResponse.json({ ok: true, deadLetter: true, eventKey });
      }
      const [reclaimed] = await db
        .update(billingWebhookEvents)
        .set({
          processingStatus: 'processing',
          attemptCount: sql`${billingWebhookEvents.attemptCount} + 1`,
          leaseOwner,
          leaseExpiresAt,
          errorMessage: null,
          lastErrorCode: null,
          processedAt: null,
        })
        .where(
          and(
            eq(billingWebhookEvents.id, existingEvt.id),
            eq(billingWebhookEvents.processingStatus, existingEvt.processingStatus),
            eq(billingWebhookEvents.attemptCount, existingEvt.attemptCount),
            sql`(${billingWebhookEvents.leaseExpiresAt} IS NULL OR ${billingWebhookEvents.leaseExpiresAt} <= NOW() OR ${billingWebhookEvents.processingStatus} IN ('failed', 'retryable'))`
          )
        )
        .returning();
      if (!reclaimed) {
        return NextResponse.json({ ok: true, inProgress: true, eventKey });
      }
      evtRow = reclaimed;
    }

    claimedEvtId = evtRow.id;
    claimedLeaseOwner = leaseOwner;
    const markEvent = async (
      status: 'processed' | 'ignored' | 'failed' | 'retryable' | 'dead_letter',
      errorMessage?: string,
      errorCode?: string
    ) => {
      const nextRetryAt =
        status === 'retryable'
          ? new Date(Date.now() + Math.min(60 * 60_000, 30_000 * 2 ** Math.min(Number(evtRow.attemptCount || 1), 6)))
          : null;
      // Item #24: Fence final event status updates by leaseOwner so a stale worker cannot overwrite a new claimant.
      await db
        .update(billingWebhookEvents)
        .set({
          processingStatus: status,
          leaseOwner: null,
          leaseExpiresAt: null,
          nextRetryAt,
          errorMessage: errorMessage ?? null,
          lastErrorCode: errorCode ?? null,
          processedAt: new Date(),
        })
        .where(
          and(
            eq(billingWebhookEvents.id, evtRow.id),
            eq(billingWebhookEvents.leaseOwner, leaseOwner)
          )
        );
    };

    // 2. Payment lifecycle events (`payment.succeeded`, `payment.failed`, `payment.canceled`, `payment.refunded`, `refund.created`, `dispute.*`)
    if (
      eventType.startsWith('payment.') ||
      eventType.startsWith('refund.') ||
      eventType.startsWith('dispute.')
    ) {
      const paymentId =
        eventType.startsWith('payment.') && entityId
          ? entityId
          : typeof data.payment_id === 'string'
          ? data.payment_id
          : null;

      if (!paymentId) {
        await markEvent('ignored', 'Missing payment_id in webhook payload');
        return NextResponse.json({ ok: true, ignored: true });
      }

      const verifiedPayment = await adapter.retrievePayment(paymentId);
      if (!verifiedPayment.ok) {
        await markEvent('failed', verifiedPayment.error);
        return NextResponse.json({ error: verifiedPayment.error }, { status: 502 });
      }

      const metaOrderRef =
        typeof verifiedPayment.metadata.order_ref === 'string'
          ? verifiedPayment.metadata.order_ref
          : null;
      const metaProductLine =
        typeof verifiedPayment.metadata.product_line === 'string'
          ? verifiedPayment.metadata.product_line
          : null;

      const maybeDevOrderRes =
        metaProductLine === 'standalone_developer_bundle' || metaOrderRef?.startsWith('SQDEV-')
          ? await db.execute(sql`
              SELECT id, order_ref, buyer_user_id, product_id, product_slug, amount_minor, currency, status, whop_payment_id
              FROM public.dev_product_orders
              WHERE whop_payment_id = ${paymentId}
                 OR (${metaOrderRef ?? ''} <> '' AND order_ref = ${metaOrderRef ?? ''})
              LIMIT 1
            `)
          : await db.execute(sql`
              SELECT id, order_ref, buyer_user_id, product_id, product_slug, amount_minor, currency, status, whop_payment_id
              FROM public.dev_product_orders
              WHERE whop_payment_id = ${paymentId}
              LIMIT 1
            `);
      const matchedDevOrder = maybeDevOrderRes.rows?.[0] as
        | {
            id: number;
            order_ref: string;
            buyer_user_id: number;
            product_id: string;
            product_slug: string;
            amount_minor: number;
            currency: string;
            status: string;
            whop_payment_id: string | null;
          }
        | undefined;

      if (
        metaProductLine === 'standalone_developer_bundle' ||
        metaOrderRef?.startsWith('SQDEV-') ||
        matchedDevOrder
      ) {
        const devOrder = matchedDevOrder;

        if (!devOrder) {
          await markEvent('ignored', 'No matching standalone developer bundle order');
          return NextResponse.json({ ok: true, ignored: true, productLine: 'standalone_developer_bundle' });
        }

        if (verifiedPayment.status === 'completed') {
          if (devOrder.status === 'refunded' || devOrder.status === 'disputed') {
            await markEvent('ignored', `Skipped late completion for ${devOrder.status} developer bundle order`);
            return NextResponse.json({ ok: true, productLine: 'standalone_developer_bundle', outcome: 'ignored_terminal_state' });
          }

          const amountMismatch =
            typeof verifiedPayment.amountMinor === 'number' &&
            verifiedPayment.amountMinor !== Number(devOrder.amount_minor);
          const currencyMismatch =
            typeof verifiedPayment.currency === 'string' &&
            verifiedPayment.currency.toUpperCase() !== String(devOrder.currency).toUpperCase();
          // Item #22: Verify Whop variant ID matches the expected bundle env mapping (prevent cross-variant fulfillment)
          const bundleEnvVar = `WHOP_DEV_BUNDLE_${String(devOrder.product_id || '').replace(/^SQB-/i, '')}`;
          const expectedBundleVariant = process.env[bundleEnvVar]?.trim() || null;
          const variantMismatch = Boolean(
            expectedBundleVariant &&
              verifiedPayment.variantId &&
              verifiedPayment.variantId !== expectedBundleVariant
          );
          const missingVariantWithExpected = Boolean(
            expectedBundleVariant && !verifiedPayment.variantId
          );

          if (amountMismatch || currencyMismatch || variantMismatch || missingVariantWithExpected) {
            await db.execute(sql`
              UPDATE public.dev_product_orders
              SET status = 'failed', whop_payment_id = COALESCE(whop_payment_id, ${paymentId}), updated_at = NOW()
              WHERE id = ${devOrder.id} AND status NOT IN ('refunded', 'disputed')
            `);
            await markEvent(
              'failed',
              variantMismatch || missingVariantWithExpected
                ? 'Verified Whop variant mismatch for developer bundle'
                : 'Verified Whop amount/currency mismatch for developer bundle'
            );
            return NextResponse.json({
              ok: true,
              outcome: variantMismatch || missingVariantWithExpected ? 'variant_mismatch' : 'amount_mismatch',
            });
          }

          await db.transaction(async (tx) => {
            await tx.execute(sql`
              UPDATE public.dev_product_orders
              SET status = 'completed',
                  whop_payment_id = COALESCE(whop_payment_id, ${paymentId}),
                  whop_membership_id = COALESCE(whop_membership_id, ${verifiedPayment.membershipId ?? null}),
                  updated_at = NOW()
              WHERE id = ${devOrder.id} AND status NOT IN ('refunded', 'disputed')
            `);

            const existingLic = await tx.execute(sql`
              SELECT id FROM public.dev_product_licenses WHERE order_id = ${devOrder.id} LIMIT 1
            `);
            let issuedRawKey: string | null = null;
            if ((existingLic.rows?.length ?? 0) === 0) {
              const rawKey = `SQDEV-${devOrder.product_id}-${crypto.randomBytes(12).toString('hex').toUpperCase()}`;
              const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');
              const keyPrefix = rawKey.slice(0, 14);
              // Item #32: Never swallow encryption failure and issue an active license without encrypted_key_once
              const encryptedKeyOnce = encryptSecret(rawKey);
              if (!encryptedKeyOnce) {
                throw new Error('Failed to encrypt generated developer bundle license key.');
              }
              const keyExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
              const ins = await tx.execute(sql`
                INSERT INTO public.dev_product_licenses (
                  order_id, owner_user_id, product_id, license_key_hash, key_prefix, status, max_devices,
                  encrypted_key_once, key_version, key_expires_at
                ) VALUES (
                  ${devOrder.id}, ${devOrder.buyer_user_id}, ${devOrder.product_id}, ${keyHash}, ${keyPrefix}, 'active', 2,
                  ${encryptedKeyOnce}, 1, ${keyExpiresAt}
                )
                ON CONFLICT (license_key_hash) DO NOTHING
                RETURNING id
              `);
              if ((ins.rows?.length ?? 0) > 0) {
                issuedRawKey = rawKey;
              }
            }

            // Item #40: Align notification deep link with actual Licenses UI inside FiveM Studio
            await tx.insert(notifications).values({
              userId: devOrder.buyer_user_id,
              type: 'billing_paid',
              title: `Developer Bundle Activated: ${devOrder.product_id}`,
              body: issuedRawKey
                ? `Your Whop payment (${paymentId}) activated bundle ${devOrder.product_id} (${devOrder.product_slug} — $100 USD / 6 months). License prefix: ${issuedRawKey.slice(0, 14)}…. Reveal or rotate your key inside FiveM Studio → Licenses.`
                : `Your Whop payment (${paymentId}) activated bundle ${devOrder.product_id} (${devOrder.product_slug} — $100 USD / 6 months). Separate from SaaS plans.`,
              linkPath: '/fivem-studio?section=licenses',
            });

            // Item #27: Handle partial refunds consistently for standalone developer bundles
            if (verifiedPayment.partiallyRefunded) {
              await tx.insert(notifications).values({
                userId: devOrder.buyer_user_id,
                type: 'billing_warning',
                title: `Partial Refund Recorded: ${devOrder.product_id}`,
                body: `Whop reported a partial refund on payment ${paymentId}. Your license remains active pending review; contact support for adjustment details.`,
                linkPath: '/fivem-studio?section=purchases',
              });
            }
          });

          await recordAuditLog({
            actorUserId: devOrder.buyer_user_id,
            action: verifiedPayment.partiallyRefunded
              ? 'DEV_BUNDLE_WHOP_PARTIALLY_REFUNDED'
              : 'DEV_BUNDLE_WHOP_COMPLETED',
            targetType: 'dev_product_order',
            targetId: String(devOrder.id),
            metadata: {
              webhookId,
              paymentId,
              bundleId: devOrder.product_id,
              amountMinor: devOrder.amount_minor,
              partiallyRefunded: Boolean(verifiedPayment.partiallyRefunded),
            },
          });
          await markEvent('processed');
          return NextResponse.json({
            ok: true,
            productLine: 'standalone_developer_bundle',
            outcome: verifiedPayment.partiallyRefunded ? 'completed_partially_refunded' : 'completed',
          });
        }

        if (
          verifiedPayment.status === 'failed' ||
          verifiedPayment.status === 'refunded' ||
          verifiedPayment.status === 'disputed'
        ) {
          const nextOrderStatus = verifiedPayment.status;
          await db.transaction(async (tx) => {
            await tx.execute(sql`
              UPDATE public.dev_product_orders
              SET status = ${nextOrderStatus},
                  refunded_at = CASE WHEN ${nextOrderStatus} = 'refunded' THEN NOW() ELSE refunded_at END,
                  disputed_at = CASE WHEN ${nextOrderStatus} = 'disputed' THEN NOW() ELSE disputed_at END,
                  updated_at = NOW()
              WHERE id = ${devOrder.id}
            `);
            if (nextOrderStatus === 'refunded' || nextOrderStatus === 'disputed') {
              await tx.execute(sql`
                UPDATE public.dev_product_licenses
                SET status = ${nextOrderStatus}, updated_at = NOW()
                WHERE order_id = ${devOrder.id}
              `);
            }
          });
          await markEvent('processed');
          return NextResponse.json({ ok: true, productLine: 'standalone_developer_bundle', outcome: nextOrderStatus });
        }

        await markEvent('ignored', `Unhandled dev bundle payment status: ${verifiedPayment.status}`);
        return NextResponse.json({ ok: true, ignored: true, productLine: 'standalone_developer_bundle' });
      }

      // Match server order by paymentRef first, then verified metadata order_ref
      let [order] = await db
        .select()
        .from(billingOrders)
        .where(eq(billingOrders.providerPaymentRef, paymentId))
        .limit(1);

      if (!order && metaOrderRef) {
        const [metaMatched] = await db
          .select()
          .from(billingOrders)
          .where(eq(billingOrders.orderRef, metaOrderRef))
          .limit(1);
        // Whop recurring renewal payments inherit checkout metadata.order_ref from the initial order.
        // If that initial order already succeeded with a DIFFERENT paymentId on a recurring membership,
        // route this payment to the renewal branch below instead of rejecting with foreign_reference.
        const isInheritedRenewalMeta = Boolean(
          metaMatched &&
            metaMatched.status === 'succeeded' &&
            metaMatched.providerPaymentRef &&
            metaMatched.providerPaymentRef !== verifiedPayment.paymentId &&
            verifiedPayment.membershipId
        );
        if (!isInheritedRenewalMeta) {
          order = metaMatched;
        }
      }

      // Check if this payment is a recurring renewal for an existing membership
      if (!order && verifiedPayment.membershipId) {
        const [memSub] = await db
          .select()
          .from(billingSubscriptions)
          .where(eq(billingSubscriptions.providerSubscriptionRef, verifiedPayment.membershipId))
          .limit(1);

        if (memSub) {
          // Derive deterministic renewal identity from verified Whop membership period or payment timestamps (NEVER new Date())
          const verifiedMem = await adapter.retrieveMembership(verifiedPayment.membershipId);
          const verifiedPeriodStart =
            (verifiedMem.ok ? verifiedMem.currentPeriodStart : null) ||
            verifiedPayment.paidAt ||
            verifiedPayment.createdAt ||
            null;
          const verifiedPeriodEnd = verifiedMem.ok ? verifiedMem.currentPeriodEnd : null;
          const renewalKey = buildRenewalCycleKey({
            membershipId: verifiedPayment.membershipId,
            periodStartIso: verifiedPeriodStart,
            periodEndIso: verifiedPeriodEnd,
            paymentId: verifiedPayment.paymentId,
          });
          if (verifiedPayment.status === 'completed') {
            const renewalPlanId: PlanId = isValidPlanId(memSub.catalogPriceId)
              ? memSub.catalogPriceId
              : 'free';
            // A6: Honor grandfathered subscription amountMinor when positive so renewals match contracted price
            const authoritativeRenewalAmount =
              memSub.amountMinor > 0
                ? memSub.amountMinor
                : resolvePlanById(renewalPlanId)?.monthlyPriceMinor ?? 0;
            const [renewalOrder] = await db
              .insert(billingOrders)
              .values({
                orderRef: renewalKey,
                ownerUserId: memSub.ownerUserId,
                subscriptionId: memSub.id,
                workspaceType: memSub.workspaceType,
                workspaceId: memSub.workspaceId,
                orderType: 'renewal',
                catalogPriceId: renewalPlanId,
                priceVersion: memSub.priceVersion,
                quantity: 1,
                amountMinor: authoritativeRenewalAmount,
                currency: 'USD',
                provider: 'whop',
                providerPaymentRef: verifiedPayment.paymentId,
                status: 'pending',
                metadata: {
                  renewalKey,
                  originalOrderRef: typeof verifiedPayment.metadata.order_ref === 'string' ? verifiedPayment.metadata.order_ref : null,
                  membershipId: verifiedPayment.membershipId,
                  verifiedPeriodStart,
                  verifiedPeriodEnd,
                },
              })
              .onConflictDoNothing({ target: billingOrders.orderRef })
              .returning();
            if (!renewalOrder) {
              // Item #23: Resume incomplete renewal fulfillment instead of silently ignoring conflict!
              const [existingRenewal] = await db
                .select()
                .from(billingOrders)
                .where(eq(billingOrders.orderRef, renewalKey))
                .limit(1);
              if (!existingRenewal || existingRenewal.fulfillmentStatus === 'completed') {
                await markEvent('ignored', 'Duplicate renewal cycle key already fulfilled');
                return NextResponse.json({ ok: true, duplicateRenewal: true });
              }
              order = existingRenewal;
            } else {
              order = renewalOrder;
            }
          } else if (verifiedPayment.status === 'failed') {
            // Keep existing access during a 3-day payment-retry grace window before hard downgrade
            const graceUntil = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
            const existingMeta =
              memSub.metadata && typeof memSub.metadata === 'object'
                ? (memSub.metadata as Record<string, unknown>)
                : {};
            await db.transaction(async (tx) => {
              await tx
                .update(billingSubscriptions)
                .set({
                  status: 'past_due',
                  metadata: { ...existingMeta, gracePeriodUntil: graceUntil.toISOString(), lastRenewalFailurePaymentId: verifiedPayment.paymentId },
                  updatedAt: new Date(),
                })
                .where(eq(billingSubscriptions.id, memSub.id));
              await tx.insert(notifications).values({
                userId: memSub.ownerUserId,
                type: 'billing_warning',
                title: 'Subscription renewal failed — grace period active',
                body: `Renewal payment (${verifiedPayment.paymentId}) failed. Update your payment method before ${graceUntil.toISOString().slice(0, 10)} to avoid downgrade.`,
                linkPath: '/billing',
              });
            });
            await markEvent('processed');
            return NextResponse.json({ ok: true, renewalFailed: true, gracePeriodUntil: graceUntil.toISOString() });
          } else if (verifiedPayment.status === 'refunded' || verifiedPayment.status === 'disputed') {
            await db.transaction(async (tx) => {
              await tx
                .update(billingSubscriptions)
                .set({ status: verifiedPayment.status, updatedAt: new Date() })
                .where(eq(billingSubscriptions.id, memSub.id));
              if (memSub.workspaceType === 'organization') {
                await syncOrganizationLegacyPlanInTx(tx, memSub.workspaceId, memSub.catalogPriceId, false);
              }
            });
            await markEvent('processed');
            return NextResponse.json({ ok: true, subscriptionStatus: verifiedPayment.status });
          }
        }
      }

      if (!order) {
        await markEvent('ignored', 'No matching SIDEQUEST order for payment');
        return NextResponse.json({ ok: true, ignored: true });
      }

      const [existingRefOrder] = await db
        .select({ id: billingOrders.id })
        .from(billingOrders)
        .where(eq(billingOrders.providerPaymentRef, verifiedPayment.paymentId))
        .limit(1);

      const expectedPlanId: PlanId = isValidPlanId(order.catalogPriceId) ? order.catalogPriceId : 'free';
      const orderMetaForVerify =
        order.metadata && typeof order.metadata === 'object'
          ? (order.metadata as Record<string, unknown>)
          : {};
      const existingInvoiceRows =
        order.status === 'succeeded'
          ? await db
              .select({ id: billingInvoices.id })
              .from(billingInvoices)
              .where(eq(billingInvoices.orderId, order.id))
              .limit(1)
          : [];
      const entitlementFulfilled =
        order.status === 'succeeded'
          ? Boolean(order.subscriptionId !== null && existingInvoiceRows.length > 0)
          : undefined;
      const outcome = verifyWhopPaymentAgainstOrder({
        order: {
          id: order.id,
          orderRef: order.orderRef,
          ownerUserId: order.ownerUserId,
          workspaceType: order.workspaceType,
          workspaceId: order.workspaceId,
          catalogPriceId: order.catalogPriceId,
          amountMinor: order.amountMinor,
          currency: order.currency,
          status: order.status,
          providerPaymentRef: order.providerPaymentRef,
          expectedWhopPlanId: getWhopPlanIdForPlan(expectedPlanId),
          expectedWhopProductId: getWhopProductId(),
          originalOrderRef:
            typeof orderMetaForVerify.originalOrderRef === 'string'
              ? orderMetaForVerify.originalOrderRef
              : null,
          isRenewal: order.orderType === 'renewal',
          entitlementFulfilled,
        },
        payment: verifiedPayment,
        existingRefOwnerOrderId: existingRefOrder?.id ?? null,
      });

      await db
        .update(billingOrders)
        .set({
          status: outcome.nextOrderStatus,
          fulfillmentStatus: outcome.shouldGrantEntitlement ? 'entitlement_pending' : outcome.nextOrderStatus === 'succeeded' ? 'completed' : outcome.nextOrderStatus,
          providerPaymentRef: order.providerPaymentRef ?? verifiedPayment.paymentId,
          failureReason: outcome.accepted ? null : outcome.message,
          verifiedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(billingOrders.id, order.id));

      if (outcome.shouldGrantEntitlement) {
        const planId = expectedPlanId;
        // Prefer Whop's verified membership period when available; otherwise anchor from verified payment timestamp
        let cycleStart: Date;
        let cycleEnd: Date;
        const verifiedMem = verifiedPayment.membershipId
          ? await adapter.retrieveMembership(verifiedPayment.membershipId)
          : null;
        if (verifiedMem?.ok && verifiedMem.currentPeriodStart && verifiedMem.currentPeriodEnd) {
          cycleStart = new Date(verifiedMem.currentPeriodStart);
          cycleEnd = new Date(verifiedMem.currentPeriodEnd);
        } else {
          const anchorIso = verifiedPayment.paidAt || verifiedPayment.createdAt;
          const anchorDate = anchorIso ? new Date(anchorIso) : null;
          if (anchorDate && !Number.isNaN(anchorDate.getTime())) {
            cycleStart = new Date(Date.UTC(anchorDate.getUTCFullYear(), anchorDate.getUTCMonth(), anchorDate.getUTCDate(), 0, 0, 0, 0));
            cycleEnd = addOneUtcMonthClamped(cycleStart);
          } else {
            const win = computeMonthlyPeriodWindow();
            cycleStart = win.cycleStart;
            cycleEnd = win.cycleEnd;
          }
        }

        const isMidCyclePlanChange =
          order.orderType === 'upgrade' || order.orderType === 'downgrade' || order.orderType === 'lateral';
        let previousMembershipToCancel: string | null = null;
        let savedSubId: number | null = null;
        let savedSubMetadata: Record<string, unknown> = {};

        await db.transaction(async (tx) => {
          const [existingSub] = await tx
            .select()
            .from(billingSubscriptions)
            .where(
              and(
                eq(billingSubscriptions.workspaceType, order.workspaceType),
                eq(billingSubscriptions.workspaceId, order.workspaceId)
              )
            )
            .limit(1);

          const orderMeta =
            order.metadata && typeof order.metadata === 'object'
              ? (order.metadata as Record<string, unknown>)
              : {};
          const metaPrevMem =
            typeof orderMeta.previousMembershipId === 'string' && orderMeta.previousMembershipId.startsWith('mem_')
              ? orderMeta.previousMembershipId
              : null;
          const isPeriodEndScheduledDowngrade =
            order.orderType === 'downgrade' &&
            orderMeta.effectiveTiming === 'period_end_scheduled' &&
            Boolean(
              existingSub &&
                existingSub.status === 'active' &&
                existingSub.currentPeriodEnd &&
                new Date(existingSub.currentPeriodEnd).getTime() > Date.now()
            );

          if (isPeriodEndScheduledDowngrade && existingSub) {
            const effectiveAtIso = new Date(existingSub.currentPeriodEnd!).toISOString();
            const existingMeta =
              existingSub.metadata && typeof existingSub.metadata === 'object'
                ? (existingSub.metadata as Record<string, unknown>)
                : {};
            await tx
              .update(billingSubscriptions)
              .set({
                cancelAtPeriodEnd: true,
                metadata: {
                  ...existingMeta,
                  scheduledChangeKind: 'downgrade',
                  scheduledPlanId: planId,
                  scheduledEffectiveAt: effectiveAtIso,
                  scheduledOrderId: order.id,
                  scheduledOrderRef: order.orderRef,
                },
                updatedAt: new Date(),
              })
              .where(eq(billingSubscriptions.id, existingSub.id));

            await tx
              .update(billingOrders)
              .set({
                subscriptionId: existingSub.id,
                fulfillmentStatus: 'scheduled',
                updatedAt: new Date(),
              })
              .where(eq(billingOrders.id, order.id));

            await tx.insert(notifications).values({
              userId: order.ownerUserId,
              type: 'billing_info',
              title: `Downgrade Scheduled: ${planId}`,
              body: `Your plan change to ${planId} is scheduled for the end of your current billing period (${effectiveAtIso.slice(0, 10)}). Your current plan remains active until then.`,
              linkPath: `/billing?workspaceType=${encodeURIComponent(order.workspaceType)}&workspaceId=${encodeURIComponent(String(order.workspaceId))}`,
            });

            savedSubId = existingSub.id;
            return;
          }

          if (isMidCyclePlanChange) {
            const candidateOld =
              existingSub?.providerSubscriptionRef && existingSub.providerSubscriptionRef.startsWith('mem_')
                ? existingSub.providerSubscriptionRef
                : metaPrevMem;
            if (candidateOld && candidateOld !== verifiedPayment.membershipId) {
              previousMembershipToCancel = candidateOld;
            }
          }

          // Use the newly verified Whop billing period for the new membership so renewal dates match Whop!
          const effectiveCycle = { cycleStart, cycleEnd };

          const [sub] = await tx
            .insert(billingSubscriptions)
            .values({
              ownerUserId: order.ownerUserId,
              workspaceType: order.workspaceType,
              workspaceId: order.workspaceId,
              catalogPriceId: planId,
              priceVersion: order.priceVersion,
              userType: 'workspace',
              tier: planId,
              status: 'active',
              provider: 'whop',
              providerSubscriptionRef: verifiedPayment.membershipId,
              currency: order.currency,
              amountMinor: order.amountMinor,
              billingInterval: 'month',
              seatCount: 1,
              currentPeriodStart: effectiveCycle.cycleStart,
              currentPeriodEnd: effectiveCycle.cycleEnd,
              cancelAtPeriodEnd: false,
              metadata: { whopUserId: verifiedPayment.whopUserId },
            })
            .onConflictDoUpdate({
              target: [billingSubscriptions.workspaceType, billingSubscriptions.workspaceId],
              set: {
                ownerUserId: order.ownerUserId,
                catalogPriceId: planId,
                priceVersion: order.priceVersion,
                tier: planId,
                status: 'active',
                provider: 'whop',
                providerSubscriptionRef: verifiedPayment.membershipId,
                amountMinor: order.amountMinor,
                currentPeriodStart: effectiveCycle.cycleStart,
                currentPeriodEnd: effectiveCycle.cycleEnd,
                cancelAtPeriodEnd: false,
                canceledAt: null,
                updatedAt: new Date(),
              },
            })
            .returning();

          savedSubId = sub.id;
          savedSubMetadata =
            sub.metadata && typeof sub.metadata === 'object'
              ? (sub.metadata as Record<string, unknown>)
              : {};

          if (order.workspaceType === 'organization') {
            await syncOrganizationLegacyPlanInTx(tx, order.workspaceId, planId, true);
          }

          // Sync cycle quota limits (stock metrics stay on permanent epoch window; monthly metrics stay on billing cycle; NEVER resets usedValue)
          const quotaKeys: QuotaMetric[] = [
            'servers', 'resources', 'releases', 'downloads', 'team_seats', 'storage_bytes',
            'asset_projects', 'campaigns', 'obs_sessions', 'communities', 'community_members',
            'community_events', 'tickets', 'managed_ops', 'api_calls',
          ];
          for (const metric of quotaKeys) {
            const limit = getQuotaLimitForPlan(planId, metric);
            const metricWin = resolveMetricCycleWindow(
              metric,
              {
                status: 'active',
                currentPeriodStart: effectiveCycle.cycleStart,
                currentPeriodEnd: effectiveCycle.cycleEnd,
              },
              effectiveCycle.cycleStart
            );
            await tx
              .insert(quotaBalances)
              .values({
                workspaceType: order.workspaceType,
                workspaceId: order.workspaceId,
                metric,
                cycleStart: metricWin.cycleStart,
                cycleEnd: metricWin.cycleEnd,
                limitValue: limit,
                topupValue: 0,
                usedValue: 0,
              })
              .onConflictDoUpdate({
                target: [quotaBalances.workspaceType, quotaBalances.workspaceId, quotaBalances.metric, quotaBalances.cycleStart],
                set: { limitValue: limit, cycleEnd: metricWin.cycleEnd, topupValue: 0, updatedAt: new Date() },
              });
          }

          if (!order.subscriptionId) {
            await tx.update(billingOrders).set({ subscriptionId: sub.id }).where(eq(billingOrders.id, order.id));
          }

          await tx
            .insert(billingInvoices)
            .values({
              invoiceNumber: `SQINV-${order.id}-${verifiedPayment.paymentId.slice(-8)}`,
              orderId: order.id,
              ownerUserId: order.ownerUserId,
              workspaceType: order.workspaceType,
              workspaceId: order.workspaceId,
              amountMinor: order.amountMinor,
              currency: order.currency,
              status: 'paid',
              lineItems: [
                {
                  description: `SIDEQUEST Plan: ${planId}`,
                  quantity: 1,
                  unitAmountMinor: order.amountMinor,
                  totalAmountMinor: order.amountMinor,
                },
              ],
              paidAt: verifiedPayment.paidAt ? new Date(verifiedPayment.paidAt) : new Date(),
            })
            .onConflictDoNothing();

          await tx
            .update(billingOrders)
            .set({ fulfillmentStatus: 'completed', updatedAt: new Date() })
            .where(eq(billingOrders.id, order.id));

          await tx.insert(notifications).values({
            userId: order.ownerUserId,
            type: 'billing_paid',
            title: `Plan Activated: ${planId}`,
            body: `Your Whop payment (${verifiedPayment.paymentId}) was verified and your ${order.workspaceType} workspace is active.`,
            linkPath: '/billing',
          });
        });

        // Cancel the superseded Whop membership AFTER the new upgrade subscription succeeds (prevents double-charging)
        if (previousMembershipToCancel) {
          const cancelOldRes = await adapter.cancelMembershipAtPeriodEnd(
            previousMembershipToCancel,
            `Superseded by ${order.orderType} order ${order.orderRef}.`
          );
          if (!cancelOldRes.ok) {
            if (savedSubId !== null) {
              await db
                .update(billingSubscriptions)
                .set({
                  metadata: {
                    ...savedSubMetadata,
                    pendingCancelOldMembershipId: previousMembershipToCancel,
                    pendingCancelError: String(cancelOldRes.error || 'Unknown error').slice(0, 240),
                    pendingCancelRecordedAt: new Date().toISOString(),
                  },
                  updatedAt: new Date(),
                })
                .where(eq(billingSubscriptions.id, savedSubId))
                .catch(() => {});
            }
            // A11: Durably enqueue old membership cancellation for reconciliation retry
            await db
              .insert(billingMembershipCancellations)
              .values({
                orderId: order.id,
                subscriptionId: savedSubId,
                ownerUserId: order.ownerUserId,
                workspaceType: order.workspaceType,
                workspaceId: order.workspaceId,
                oldMembershipId: previousMembershipToCancel,
                newMembershipId: verifiedPayment.membershipId ?? null,
                status: 'pending',
                attemptCount: 1,
                nextRetryAt: new Date(Date.now() + 60_000),
                lastError: String(cancelOldRes.error || 'Unknown error').slice(0, 400),
              })
              .catch(() => {});
            await db
              .insert(notifications)
              .values({
                userId: order.ownerUserId,
                type: 'billing_warning',
                title: 'Action Needed: Cancel Previous Subscription',
                body: `Your upgrade to ${planId} is active, but we could not automatically cancel your previous Whop membership (${previousMembershipToCancel}). Please verify in Billing or Whop to avoid double billing.`,
                linkPath: '/billing',
              })
              .catch(() => {});
            await recordAuditLog({
              actorUserId: order.ownerUserId,
              action: 'BILLING_OLD_MEMBERSHIP_CANCEL_FAILED',
              targetType: 'billing_order',
              targetId: String(order.id),
              metadata: { previousMembershipToCancel, error: cancelOldRes.error },
            });
          }
        }
      } else if (
        outcome.nextSubscriptionStatus &&
        order.subscriptionId &&
        (order.orderType !== 'upgrade' ||
          outcome.nextSubscriptionStatus === 'refunded' ||
          outcome.nextSubscriptionStatus === 'disputed')
      ) {
        await db.transaction(async (tx) => {
          await tx
            .update(billingSubscriptions)
            .set({ status: outcome.nextSubscriptionStatus!, updatedAt: new Date() })
            .where(eq(billingSubscriptions.id, order.subscriptionId!));
          if (order.workspaceType === 'organization') {
            const stillActive =
              outcome.nextSubscriptionStatus === 'active' || outcome.nextSubscriptionStatus === 'trialing';
            await syncOrganizationLegacyPlanInTx(tx, order.workspaceId, expectedPlanId, stillActive);
          }
        });
      }

      if (verifiedPayment.partiallyRefunded) {
        await db
          .insert(notifications)
          .values({
            userId: order.ownerUserId,
            type: 'billing_warning',
            title: 'Partial Refund Recorded',
            body: `Whop reported a partial refund on payment (${verifiedPayment.paymentId}) for order ${order.orderRef}. Access remains active while billing support reviews the adjustment.`,
            linkPath: '/billing',
          })
          .catch(() => {});
      }

      await recordAuditLog({
        actorUserId: order.ownerUserId,
        action: `BILLING_WHOP_${outcome.reason.toUpperCase()}`,
        targetType: 'billing_order',
        targetId: String(order.id),
        metadata: {
          webhookId,
          paymentId: verifiedPayment.paymentId,
          eventType,
          accepted: outcome.accepted,
        },
      });

      await markEvent(outcome.accepted ? 'processed' : 'failed', outcome.accepted ? undefined : outcome.message);
      return NextResponse.json({ ok: true, outcome: outcome.reason });
    }

    // 3. Membership lifecycle events (re-verifies against Whop API)
    if (eventType.startsWith('membership.') && entityId && entityId.startsWith('mem_')) {
      const rawMeta =
        data.metadata && typeof data.metadata === 'object'
          ? (data.metadata as Record<string, unknown>)
          : {};
      const isDevBundleMembership =
        rawMeta.product_line === 'standalone_developer_bundle' ||
        Boolean(
          (
            await db.execute(sql`
              SELECT id FROM public.dev_product_orders WHERE whop_membership_id = ${entityId} LIMIT 1
            `)
          ).rows?.[0]
        );
      if (isDevBundleMembership) {
        const bundleMem = await adapter.retrieveMembership(entityId);
        if (bundleMem.ok) {
          const nextLicStatus =
            bundleMem.status === 'active' || bundleMem.status === 'trialing'
              ? 'active'
              : bundleMem.status === 'expired'
              ? 'revoked'
              : bundleMem.status === 'canceled' || bundleMem.status === 'past_due'
              ? 'suspended'
              : null;
          if (nextLicStatus) {
            await db.execute(sql`
              UPDATE public.dev_product_licenses
              SET status = ${nextLicStatus}, updated_at = NOW()
              WHERE order_id IN (
                SELECT id FROM public.dev_product_orders WHERE whop_membership_id = ${bundleMem.membershipId}
              )
              AND status NOT IN ('refunded', 'disputed')
            `);
          }
          await markEvent('processed', `Synced standalone developer bundle membership status: ${bundleMem.status}`);
        } else {
          await markEvent('failed', bundleMem.error);
          return NextResponse.json({ error: bundleMem.error }, { status: 502 });
        }
        return NextResponse.json({ ok: true, productLine: 'standalone_developer_bundle', outcome: 'membership_synced' });
      }
      const mem = await adapter.retrieveMembership(entityId);
      if (!mem.ok) {
        await markEvent('failed', mem.error);
        return NextResponse.json({ error: mem.error }, { status: 502 });
      }

      const [existing] = await db
        .select()
        .from(billingSubscriptions)
        .where(eq(billingSubscriptions.providerSubscriptionRef, mem.membershipId))
        .limit(1);

      if (existing) {
        const mappedPlan = resolvePlanIdFromWhopVariantId(mem.variantId);
        const currentStatus = existing.status as SubscriptionStatus;
        const requestedStatus: SubscriptionStatus = mem.status;
        const statusTransition = transitionSubscriptionStatus(currentStatus, requestedStatus);
        const nextStatus: SubscriptionStatus = statusTransition.ok ? requestedStatus : currentStatus;
        const nextPlanId = mappedPlan ?? existing.catalogPriceId;
        const nextPeriodStart = mem.currentPeriodStart ? new Date(mem.currentPeriodStart) : existing.currentPeriodStart;
        const nextPeriodEnd = mem.currentPeriodEnd ? new Date(mem.currentPeriodEnd) : existing.currentPeriodEnd;

        await db.transaction(async (tx) => {
          await tx
            .update(billingSubscriptions)
            .set({
              status: nextStatus,
              catalogPriceId: nextPlanId,
              tier: nextPlanId,
              amountMinor:
                mappedPlan && mappedPlan !== existing.catalogPriceId && isValidPlanId(mappedPlan)
                  ? resolvePlanById(mappedPlan)?.monthlyPriceMinor ?? existing.amountMinor
                  : existing.amountMinor,
              cancelAtPeriodEnd: mem.cancelAtPeriodEnd,
              currentPeriodStart: nextPeriodStart,
              currentPeriodEnd: nextPeriodEnd,
              updatedAt: new Date(),
            })
            .where(eq(billingSubscriptions.id, existing.id));

          if (existing.workspaceType === 'organization') {
            await syncOrganizationLegacyPlanInTx(
              tx,
              existing.workspaceId,
              nextPlanId,
              hasActiveEntitlementPeriod({ status: nextStatus, currentPeriodEnd: nextPeriodEnd })
            );
          }

          if (mappedPlan && mappedPlan !== existing.catalogPriceId && isValidPlanId(mappedPlan)) {
            const { cycleStart, cycleEnd } = resolveActiveCycleWindow({
              status: nextStatus,
              currentPeriodStart: nextPeriodStart,
              currentPeriodEnd: nextPeriodEnd,
            });
            const quotaKeys: QuotaMetric[] = [
              'servers', 'resources', 'releases', 'downloads', 'team_seats', 'storage_bytes',
              'asset_projects', 'campaigns', 'obs_sessions', 'communities', 'community_members',
              'community_events', 'tickets', 'managed_ops', 'api_calls',
            ];
            for (const metric of quotaKeys) {
              const limit = getQuotaLimitForPlan(mappedPlan, metric);
              const metricWin = resolveMetricCycleWindow(
                metric,
                {
                  status: nextStatus,
                  currentPeriodStart: nextPeriodStart,
                  currentPeriodEnd: nextPeriodEnd,
                },
                cycleStart
              );
              await tx
                .insert(quotaBalances)
                .values({
                  workspaceType: existing.workspaceType,
                  workspaceId: existing.workspaceId,
                  metric,
                  cycleStart: metricWin.cycleStart,
                  cycleEnd: metricWin.cycleEnd,
                  limitValue: limit,
                  topupValue: 0,
                  usedValue: 0,
                })
                .onConflictDoUpdate({
                  target: [quotaBalances.workspaceType, quotaBalances.workspaceId, quotaBalances.metric, quotaBalances.cycleStart],
                  set: { limitValue: limit, cycleEnd: metricWin.cycleEnd, topupValue: 0, updatedAt: new Date() },
                });
            }
          }
        });

        await recordAuditLog({
          actorUserId: existing.ownerUserId,
          action: 'BILLING_WHOP_MEMBERSHIP_SYNCED',
          targetType: 'billing_subscription',
          targetId: String(existing.id),
          metadata: {
            membershipId: mem.membershipId,
            fromStatus: currentStatus,
            status: nextStatus,
            transitionAllowed: statusTransition.ok,
            planId: nextPlanId,
            cancelAtPeriodEnd: mem.cancelAtPeriodEnd,
            ...(mem.variantId && !mappedPlan ? { unknownVariantId: mem.variantId } : {}),
          },
        });
      }

      await markEvent('processed');
      return NextResponse.json({ ok: true, membershipSynced: Boolean(existing) });
    }

    await markEvent('ignored', `Unhandled event type: ${eventType}`);
    return NextResponse.json({ ok: true, ignored: true });
  } catch (err) {
    if (claimedEvtId !== null && claimedLeaseOwner !== null) {
      await db
        .update(billingWebhookEvents)
        .set({
          processingStatus: 'retryable',
          leaseOwner: null,
          leaseExpiresAt: null,
          nextRetryAt: new Date(Date.now() + 60_000),
          lastErrorCode: 'unhandled_exception',
          errorMessage: err instanceof Error ? err.message.slice(0, 500) : 'Unhandled webhook error',
          processedAt: new Date(),
        })
        .where(
          and(
            eq(billingWebhookEvents.id, claimedEvtId),
            eq(billingWebhookEvents.leaseOwner, claimedLeaseOwner)
          )
        )
        .catch(() => {});
    }
    logRouteError('Whop webhook processing error', err);
    return NextResponse.json({ error: 'Webhook processing error' }, { status: 500 });
  }
}
