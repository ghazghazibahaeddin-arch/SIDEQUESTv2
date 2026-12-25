import { NextRequest, NextResponse } from 'next/server';
import {
  COLLECTION_CATEGORIES,
  RESOURCE_COLLECTION,
  getCollectionSummary,
} from '@/src/lib/fivem-studio/resource-catalog';
import { isWave1ResourceSlug, loadWave1ResourceFiles } from '@/src/lib/fivem-studio/wave1-loader';
import { evaluateFiveMDirectCommerceGate } from '@/src/lib/commerce/cfx-policy-gate';
import { buildCodeProtectionReport } from '@/src/lib/commerce/protection-report';
import {
  FIVEM_RESOURCE_CURRENCY,
  FIVEM_RESOURCE_PRICE_MINOR,
  type CommerceReadinessStatus,
} from '@/src/lib/commerce/types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const slug = searchParams.get('slug')?.trim() || '';
  const gate = evaluateFiveMDirectCommerceGate(null);

  if (slug) {
    const item = RESOURCE_COLLECTION.find(
      (r) => r.slug === slug || r.code.toLowerCase() === slug.toLowerCase()
    );
    if (!item) {
      return NextResponse.json({ error: 'Resource product not found.' }, { status: 404 });
    }
    const isBuilt = item.stage === 'wave_1_built' && isWave1ResourceSlug(item.slug);
    const files = isBuilt ? loadWave1ResourceFiles(item.slug) : [];
    const protection = isBuilt ? buildCodeProtectionReport(files) : null;
    const readinessStatus: CommerceReadinessStatus = isBuilt
      ? 'BLOCKED_PENDING_CFX_APPROVAL'
      : 'DEVELOPMENT';

    return NextResponse.json({
      item,
      productClass: 'fivem_resource_purchase',
      priceMinor: FIVEM_RESOURCE_PRICE_MINOR,
      currency: FIVEM_RESOURCE_CURRENCY,
      commerceReadiness: readinessStatus,
      purchaseAllowed: gate.directWhopSaleAllowed,
      cfxEntitlementStatus: 'unverified',
      cfxPolicyGate: gate,
      protectionReport: protection,
      files: isBuilt ? files.map((f) => ({ path: f.path, sizeBytes: f.sizeBytes ?? 0 })) : [],
    });
  }

  const enriched = RESOURCE_COLLECTION.map((item) => {
    const isBuilt = item.stage === 'wave_1_built' && isWave1ResourceSlug(item.slug);
    const readinessStatus: CommerceReadinessStatus = isBuilt
      ? 'BLOCKED_PENDING_CFX_APPROVAL'
      : 'DEVELOPMENT';
    return {
      ...item,
      productClass: 'fivem_resource_purchase',
      priceMinor: FIVEM_RESOURCE_PRICE_MINOR,
      currency: FIVEM_RESOURCE_CURRENCY,
      commerceReadiness: readinessStatus,
      purchaseAllowed: false,
      cfxEntitlementStatus: 'unverified',
    };
  });

  return NextResponse.json({
    summary: {
      ...getCollectionSummary(),
      priceMinor: FIVEM_RESOURCE_PRICE_MINOR,
      currency: FIVEM_RESOURCE_CURRENCY,
      directWhopSaleAllowed: gate.directWhopSaleAllowed,
      commerceStatus: gate.status,
    },
    categories: COLLECTION_CATEGORIES,
    cfxPolicyGate: {
      status: gate.status,
      directWhopPaymentEnvFlag: gate.directWhopPaymentEnvFlag,
      nonTebexDistributionEnvFlag: gate.nonTebexDistributionEnvFlag,
      directWhopSaleAllowed: gate.directWhopSaleAllowed,
      nonTebexEscrowDistributionAllowed: gate.nonTebexEscrowDistributionAllowed,
      blockingReasons: gate.blockingReasons,
      officialPolicySummary: gate.officialPolicySummary,
    },
    items: enriched,
  });
}
