import { NextRequest, NextResponse } from 'next/server';
import {
  DEVELOPER_PRODUCTS,
  DEV_PRODUCT_CATEGORIES,
  getDeveloperProductsSummary,
  getLiveDevProductBundles,
} from '@/src/lib/dev-products/catalog';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const slug = searchParams.get('slug')?.trim() || '';
  const bundleParam = searchParams.get('bundle')?.trim() || '';
  const category = searchParams.get('category')?.trim() || '';
  const stage = searchParams.get('stage')?.trim() || '';
  const q = (searchParams.get('q') || '').trim().toLowerCase();
  const liveBundles = getLiveDevProductBundles();

  if (slug) {
    const product = DEVELOPER_PRODUCTS.find(
      (p) => p.slug === slug || p.productId.toLowerCase() === slug.toLowerCase()
    );
    if (!product) {
      return NextResponse.json({ error: 'Developer product not found.' }, { status: 404 });
    }
    const bundle = liveBundles.find((b) => b.bundleId === product.bundleId) || null;
    return NextResponse.json({ product, bundle });
  }

  let items = [...DEVELOPER_PRODUCTS];
  if (bundleParam) {
    items = items.filter((p) => p.bundleId.toLowerCase() === bundleParam.toLowerCase());
  }
  if (category && category in DEV_PRODUCT_CATEGORIES) {
    items = items.filter((p) => p.categoryId === category);
  }
  if (stage === 'wave_1_built' || stage === 'planned_concept') {
    items = items.filter((p) => p.stage === stage);
  }
  if (q) {
    items = items.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.nameAr.toLowerCase().includes(q) ||
        p.productId.toLowerCase().includes(q) ||
        p.bundleId.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.problemStatement.toLowerCase().includes(q)
    );
  }

  const liveBundleMap = new Map(liveBundles.map((b) => [b.bundleId, b]));
  const enrichedItems = items.map((item) => {
    const bundle = liveBundleMap.get(item.bundleId);
    if (!bundle) return item;
    return {
      ...item,
      pricingTier: bundle.pricingTier,
      priceUsd: bundle.priceUsd,
      priceMinor: bundle.priceMinor,
      billingInterval: bundle.billingInterval,
      billingIntervalMonths: bundle.billingIntervalMonths,
      pricingModel: bundle.pricingModel,
      whopProductMapping: bundle.whopProductMapping,
      whopMappingSource: bundle.whopMappingSource,
    };
  });

  return NextResponse.json({
    summary: getDeveloperProductsSummary(),
    bundles: liveBundles,
    categories: DEV_PRODUCT_CATEGORIES,
    totalMatched: enrichedItems.length,
    separationNotice:
      'SIDEQUEST Developer Tools are sold as 10 Category Bundles ($100 USD every 6 months per 10-tool bundle via Whop). Each bundle requires its dedicated WHOP_DEV_BUNDLE_01..10 recurring 6-month plan ID (plan_...) strictly under isolated standalone_developer_bundle metadata — they NEVER grant or alter SaaS subscriptions or lock free open-source MIT resources.',
    items: enrichedItems,
  });
}
