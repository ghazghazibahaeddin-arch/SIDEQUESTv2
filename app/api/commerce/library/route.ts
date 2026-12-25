import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index';
import { billingSubscriptions } from '@/src/db/schema';
import { verifyBearerUser } from '@/src/lib/auth';
import { evaluateFiveMDirectCommerceGate } from '@/src/lib/commerce/cfx-policy-gate';

export const dynamic = 'force-dynamic';

/**
 * Customer Library API strictly separating:
 *   1. SIDEQUEST SaaS Subscriptions (Whop recurring plans)
 *   2. FiveM Resource Purchases ($15 one-time, blocked pending Cfx approval)
 *   3. Cfx Asset Entitlements (NEVER fabricated or auto-granted by SaaS plans)
 */
export async function GET(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const gate = evaluateFiveMDirectCommerceGate(null);
  let saasSubscriptions: Array<{
    id: number;
    planId: string;
    workspaceType: string;
    workspaceId: number;
    status: string;
  }> = [];

  if (isDatabaseConfigured()) {
    try {
      const rows = await db
        .select({
          id: billingSubscriptions.id,
          planId: billingSubscriptions.catalogPriceId,
          workspaceType: billingSubscriptions.workspaceType,
          workspaceId: billingSubscriptions.workspaceId,
          status: billingSubscriptions.status,
        })
        .from(billingSubscriptions)
        .where(eq(billingSubscriptions.ownerUserId, user.id));
      saasSubscriptions = rows;
    } catch (err) {
      if (!classifyDatabaseSetupError(err)) {
        return NextResponse.json({ error: 'Failed to load subscriptions.' }, { status: 500 });
      }
    }
  }

  return NextResponse.json({
    separationPolicy:
      'SIDEQUEST SaaS subscriptions never grant FiveM Cfx Asset Entitlements, and canceling SaaS never revokes a separately authorized FiveM resource purchase.',
    saasSubscriptions,
    fivemResourcePurchases: [],
    cfxEntitlementsStatus: 'none_verified',
    commerceGateStatus: gate.status,
  });
}
