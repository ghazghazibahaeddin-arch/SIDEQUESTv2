import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerUser } from '@/src/lib/auth';
import { checkEndpointRateLimit } from '@/src/lib/rate-limit';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation';
import { RESOURCE_COLLECTION } from '@/src/lib/fivem-studio/resource-catalog';
import { attemptFiveMResourceDirectCheckout } from '@/src/lib/commerce/whop-resource-checkout';

export const dynamic = 'force-dynamic';

/**
 * Direct Whop Checkout endpoint for FiveM Resources.
 *
 * SECURITY & CFX COMPLIANCE GUARANTEES:
 * - Auth required (401).
 * - Server NEVER trusts priceMinor, productId, or variantId from client body.
 * - Server NEVER lets a client toggle FIVEM_DIRECT_WHOP_PAYMENT_APPROVED or
 *   FIVEM_NON_TEBEX_ESCROW_DISTRIBUTION_APPROVED.
 * - Fails closed with 403 BLOCKED_PENDING_CFX_APPROVAL unless both env flags AND
 *   a valid written CfxApprovalRecord are verified server-side.
 * - NEVER creates a fake successful purchase, fake license, or fake Cfx entitlement.
 */
export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = await checkEndpointRateLimit({
    operation: 'commerce_resource_checkout',
    ip,
    userId: user.id,
    maxRequests: 10,
    windowMs: 60_000,
    sensitivity: 'sensitive',
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
  }

  const body = await parseJsonBody<{
    resourceSlug?: string;
    workspaceType?: string;
    workspaceId?: number | string;
    priceMinor?: unknown;
    variantId?: unknown;
  }>(req);

  if (!body || typeof body.resourceSlug !== 'string') {
    return NextResponse.json({ error: 'Missing resourceSlug.' }, { status: 400 });
  }

  const exists = RESOURCE_COLLECTION.some((r) => r.slug === body.resourceSlug);
  if (!exists) {
    return NextResponse.json({ error: 'Unknown FiveM resource.' }, { status: 404 });
  }

  const workspaceType =
    body.workspaceType === 'server' || body.workspaceType === 'organization'
      ? body.workspaceType
      : 'personal';
  const workspaceId = parsePositiveInt(body.workspaceId) || user.id;

  const result = await attemptFiveMResourceDirectCheckout(
    {
      userId: user.id,
      workspaceType,
      workspaceId,
      resourceSlug: body.resourceSlug,
      clientSubmittedPriceMinor: body.priceMinor,
      clientSubmittedVariantId: body.variantId,
    },
    null
  );

  return NextResponse.json(result, { status: result.httpStatus });
}
