import { NextResponse } from 'next/server';
import { getPublicCatalogPayload } from '@/src/lib/billing/catalog.ts';
import { getPaymentProviderAdapter } from '@/src/lib/billing/provider.ts';

export const dynamic = 'force-dynamic';

export async function GET() {
  const adapter = getPaymentProviderAdapter();
  const catalog = getPublicCatalogPayload();
  return NextResponse.json({
    ok: true,
    ...catalog,
    provider: {
      name: adapter.name,
      configured: adapter.isConfigured(),
      productConfigured: adapter.isProductConfigured(),
      mode: adapter.getMode(),
      missingConfigVars: adapter.getMissingConfigVars(),
      missingPlanMappings: adapter.getMissingPlanMappings({ includeFree: false }),
      freePlanVariantOptional: true,
      freePlanVariantConfigured: Boolean((process.env.WHOP_PLAN_ID_FREE || '').trim()),
      supportsAutomatedRecurring: adapter.supportsAutomatedRecurring,
      supportsProgrammaticRefund: adapter.supportsProgrammaticRefund,
    },
    note: 'SIDEQUEST uses ONE Whop product (SIDEQUEST NETWORK Membership) with 7 plans (Free activates internally; WHOP_PLAN_ID_FREE is optional + 6 paid recurring Whop variants). Whop checkout is created strictly server-side from Plan ID; browser-supplied prices, currencies, roles, or quotas are ignored.',
  });
}
