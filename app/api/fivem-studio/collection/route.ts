import { NextRequest, NextResponse } from 'next/server';
import {
  COLLECTION_CATEGORIES,
  RESOURCE_COLLECTION,
  getCollectionSummary,
} from '@/src/lib/fivem-studio/resource-catalog';
import { isWave1ResourceSlug, loadWave1ResourceFiles } from '@/src/lib/fivem-studio/wave1-loader';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const category = searchParams.get('category')?.toUpperCase() || '';
  const stage = searchParams.get('stage') || '';
  const framework = searchParams.get('framework') || '';
  const query = (searchParams.get('q') || '').trim().toLowerCase();
  const slug = searchParams.get('slug')?.trim() || '';
  const includeFiles = searchParams.get('includeFiles') === '1';

  if (slug) {
    const item = RESOURCE_COLLECTION.find((r) => r.slug === slug || r.code.toLowerCase() === slug.toLowerCase());
    if (!item) {
      return NextResponse.json({ error: 'Resource not found in collection.' }, { status: 404 });
    }
    const files =
      includeFiles && item.stage === 'wave_1_built' && isWave1ResourceSlug(item.slug)
        ? loadWave1ResourceFiles(item.slug)
        : undefined;
    return NextResponse.json({
      item,
      files,
      pricingPolicy: {
        uniformPriceUsd: 0,
        model: 'free_open_source',
        purchaseChannel: 'direct_open_source',
        deliveryMethod: 'open_source_mit',
        whopLicenseRequired: false,
        cfxEscrowRequired: false,
        note: 'All built resources in the SIDEQUEST FiveM Resource Collection are currently free open-source (MIT) FXServer scripts with zero Whop locks, zero obfuscation, and zero remote code loading. Any future commercial FiveM resources must pass official Cfx.re / Tebex policy gates.',
      },
    });
  }

  let items = [...RESOURCE_COLLECTION];
  if (category && category in COLLECTION_CATEGORIES) {
    items = items.filter((r) => r.category === category);
  }
  if (stage === 'wave_1_built' || stage === 'concept_researched') {
    items = items.filter((r) => r.stage === stage);
  }
  if (framework) {
    const fwLow = framework.toLowerCase();
    items = items.filter((r) => r.frameworks.some((f) => f.toLowerCase() === fwLow));
  }
  if (query) {
    items = items.filter(
      (r) =>
        r.name.toLowerCase().includes(query) ||
        r.nameAr.toLowerCase().includes(query) ||
        r.slug.toLowerCase().includes(query) ||
        r.code.toLowerCase().includes(query) ||
        r.summary.toLowerCase().includes(query)
    );
  }

  return NextResponse.json({
    summary: getCollectionSummary(),
    categories: COLLECTION_CATEGORIES,
    totalMatched: items.length,
    items,
  });
}
