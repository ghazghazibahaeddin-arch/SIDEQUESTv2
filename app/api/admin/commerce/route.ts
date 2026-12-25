import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerUser } from '@/src/lib/auth';
import { isPlatformAdmin } from '@/src/lib/rbac';
import { parseJsonBody } from '@/src/lib/validation';
import { RESOURCE_COLLECTION } from '@/src/lib/fivem-studio/resource-catalog';
import { isWave1ResourceSlug, loadWave1ResourceFiles } from '@/src/lib/fivem-studio/wave1-loader';
import {
  canTransitionResourceToPublished,
  evaluateFiveMDirectCommerceGate,
  getFutureWhopLicensePolicy,
} from '@/src/lib/commerce/cfx-policy-gate';
import { buildCodeProtectionReport } from '@/src/lib/commerce/protection-report';
import { FIVEM_RESOURCE_PRICE_MINOR } from '@/src/lib/commerce/types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }
  if (!isPlatformAdmin(user.roles)) {
    return NextResponse.json({ error: 'SIDEQUEST Administrator access required.' }, { status: 403 });
  }

  const gate = evaluateFiveMDirectCommerceGate(null);
  const licensePolicy = getFutureWhopLicensePolicy(gate);

  const products = RESOURCE_COLLECTION.map((item) => {
    const isBuilt = item.stage === 'wave_1_built' && isWave1ResourceSlug(item.slug);
    const protection = isBuilt ? buildCodeProtectionReport(loadWave1ResourceFiles(item.slug)) : null;

    return {
      code: item.code,
      slug: item.slug,
      name: item.name,
      category: item.category,
      wave: item.wave,
      stage: item.stage,
      productClass: 'fivem_resource_purchase',
      priceMinor: FIVEM_RESOURCE_PRICE_MINOR,
      currency: 'USD',
      readinessStatus: isBuilt ? 'BLOCKED_PENDING_CFX_APPROVAL' : 'DEVELOPMENT',
      paymentPolicyStatus: gate.directWhopSaleAllowed ? 'APPROVED' : 'BLOCKED_PENDING_CFX_APPROVAL',
      distributionStatus: gate.nonTebexEscrowDistributionAllowed ? 'APPROVED' : 'BLOCKED_PENDING_CFX_APPROVAL',
      escrowStatus: isBuilt ? 'NOT_PACKAGED' : 'NOT_BUILT',
      cfxAssetStatus: 'NOT_REGISTERED',
      protectionBadge: protection?.badgeLabel || 'Not Built',
      escrowEligibleFiles: protection?.escrowEligibleCount ?? 0,
      unencryptedFiles: protection?.unencryptedCount ?? 0,
      nuiUnencryptedFiles: protection?.nuiUnencryptedCount ?? 0,
      secretLeaks: protection?.secretFindings.length ?? 0,
    };
  });

  return NextResponse.json({
    policyGate: gate,
    futureWhopLicensePolicy: licensePolicy,
    approvalRecords: [],
    migrationRequired: 'supabase/migrations/0015_fivem_commerce_governance.sql',
    totals: {
      products: products.length,
      builtWave1: products.filter((p) => p.stage === 'wave_1_built').length,
      blockedPendingApproval: products.filter((p) => p.readinessStatus === 'BLOCKED_PENDING_CFX_APPROVAL').length,
      published: 0,
      orders: 0,
      refunds: 0,
      disputes: 0,
    },
    products,
  });
}

export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }
  if (!isPlatformAdmin(user.roles)) {
    return NextResponse.json({ error: 'SIDEQUEST Administrator access required.' }, { status: 403 });
  }

  const body = await parseJsonBody<{ action?: string; resourceSlug?: string }>(req);
  if (!body || !body.action) {
    return NextResponse.json({ error: 'Missing action.' }, { status: 400 });
  }

  // Browser / API requests can NEVER flip legal Cfx feature flags
  if (
    body.action === 'enable_direct_whop' ||
    body.action === 'toggle_feature_gate' ||
    body.action === 'override_cfx_gate'
  ) {
    return NextResponse.json(
      {
        error: 'Cfx legal policy gates cannot be enabled via browser or user request.',
        status: 'BLOCKED_PENDING_CFX_APPROVAL',
      },
      { status: 403 }
    );
  }

  if (body.action === 'publish_resource') {
    const gate = evaluateFiveMDirectCommerceGate(null);
    const check = canTransitionResourceToPublished({
      currentStatus: 'BLOCKED_PENDING_CFX_APPROVAL',
      paymentPolicyApproved: gate.directWhopSaleAllowed,
      distributionPolicyApproved: gate.nonTebexEscrowDistributionAllowed,
      codeProtectionReviewed: false,
      hasSecretLeaks: false,
      fxServerVerified: false,
    });
    return NextResponse.json(
      {
        allowed: check.allowed,
        status: 'BLOCKED_PENDING_CFX_APPROVAL',
        reasons: check.reasons,
      },
      { status: 403 }
    );
  }

  return NextResponse.json({ error: 'Unsupported admin commerce action.' }, { status: 400 });
}
