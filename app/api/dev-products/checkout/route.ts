import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index';
import { verifyBearerUser } from '@/src/lib/auth';
import { getPaymentProviderAdapter } from '@/src/lib/billing/provider';
import { resolveRequestOrigin } from '@/src/lib/oauth';
import { checkEndpointRateLimit, extractClientIp } from '@/src/lib/rate-limit';
import { readCleanSecretEnv } from '@/src/lib/secrets';
import { parseJsonBody } from '@/src/lib/validation';
import {
  DEVELOPER_PRODUCTS,
  getLiveDevProductBundles,
} from '@/src/lib/dev-products/catalog';
import {
  DEV_BUNDLE_TOOLS_COUNT,
  DEV_PRODUCT_CURRENCY,
} from '@/src/lib/dev-products/types';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const ip = extractClientIp(req);
  const rl = await checkEndpointRateLimit({
    operation: 'dev_product_checkout',
    ip,
    userId: user.id,
    maxRequests: 15,
    windowMs: 60_000,
    sensitivity: 'sensitive',
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many requests.' }, { status: 429 });
  }

  const body = await parseJsonBody<{
    bundleId?: string;
    categoryId?: string;
    productId?: string;
    slug?: string;
    priceMinor?: unknown;
    whopVariantId?: unknown;
  }>(req);

  const liveBundles = getLiveDevProductBundles();
  const bundleKey = (body?.bundleId || '').trim().toLowerCase();
  const categoryKey = (body?.categoryId || '').trim().toLowerCase();
  const toolKey = (body?.productId || body?.slug || '').trim().toLowerCase();

  let bundle = bundleKey
    ? liveBundles.find((b) => b.bundleId.toLowerCase() === bundleKey)
    : categoryKey
    ? liveBundles.find((b) => b.categoryId.toLowerCase() === categoryKey)
    : undefined;

  if (!bundle && toolKey) {
    const product = DEVELOPER_PRODUCTS.find(
      (p) => p.productId.toLowerCase() === toolKey || p.slug.toLowerCase() === toolKey
    );
    if (product) {
      bundle = liveBundles.find((b) => b.bundleId === product.bundleId);
    }
  }

  if (!bundle) {
    return NextResponse.json(
      { error: 'Developer Tool Category Bundle not found. Pass bundleId (SQB-01..SQB-10) or categoryId.' },
      { status: 404 }
    );
  }

  if (bundle.builtCount === 0) {
    return NextResponse.json(
      {
        error: `Bundle ${bundle.bundleId} (${bundle.name}) is currently in specification planning (${bundle.builtCount}/10 built) and cannot be purchased yet.`,
        bundleId: bundle.bundleId,
        builtCount: bundle.builtCount,
        toolsIncluded: DEV_BUNDLE_TOOLS_COUNT,
      },
      { status: 400 }
    );
  }

  if (!bundle.whopProductMapping) {
    return NextResponse.json(
      {
        ok: false,
        setupRequired: true,
        bundleId: bundle.bundleId,
        categoryId: bundle.categoryId,
        toolsIncluded: DEV_BUNDLE_TOOLS_COUNT,
        builtCount: bundle.builtCount,
        pricingTier: bundle.pricingTier,
        priceUsd: bundle.priceUsd,
        priceMinor: bundle.priceMinor,
        billingInterval: bundle.billingInterval,
        billingIntervalMonths: bundle.billingIntervalMonths,
        currency: DEV_PRODUCT_CURRENCY,
        productClass: 'standalone_developer_bundle',
        grantsCfxEntitlement: false,
        error: `Whop mapping is not configured yet for ${bundle.bundleId} (${bundle.name} — $${bundle.priceUsd} USD every 6 months). Configure ${bundle.whopBundleEnvVar} with a $100 / 6-month Whop plan_... ID in environment Secrets.`,
        checkoutUrl: null,
        requiredEnvVar: bundle.whopBundleEnvVar,
        fallbackEnvVar: null,
        requiredMigration: 'supabase/migrations/0018_dev_bundle_tier_pricing.sql',
      },
      { status: 503 }
    );
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { ok: false, error: 'Database unavailable for recording developer bundle order.' },
      { status: 503 }
    );
  }

  // Item #31: Fail closed before creating any paid order if license signing or encryption secret is missing
  const missingLicenseSecrets: string[] = [];
  if (readCleanSecretEnv('DEV_LICENSE_SIGNING_SECRET').length < 16) {
    missingLicenseSecrets.push('DEV_LICENSE_SIGNING_SECRET');
  }
  if (readCleanSecretEnv('INTEGRATION_ENCRYPTION_KEY').length < 16) {
    missingLicenseSecrets.push('INTEGRATION_ENCRYPTION_KEY');
  }
  if (missingLicenseSecrets.length > 0) {
    return NextResponse.json(
      {
        ok: false,
        setupRequired: true,
        error: 'Developer bundle checkout is temporarily unavailable while license signing security is being configured.',
      },
      { status: 503 }
    );
  }

  const orderRef = `SQDEV-${bundle.bundleId}-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  try {
    const existingLic = await db.execute(sql`
      SELECT id FROM public.dev_product_licenses
      WHERE owner_user_id = ${user.id}
        AND product_id = ${bundle.bundleId}
        AND status = 'active'
      LIMIT 1
    `);
    if (existingLic.rows?.[0]) {
      return NextResponse.json(
        {
          ok: false,
          error: `You already own an active license for ${bundle.bundleId} (${bundle.name}). Duplicate purchase blocked.`,
          bundleId: bundle.bundleId,
        },
        { status: 409 }
      );
    }

    // Item #25: Block duplicate pending checkout orders for the same buyer + bundle
    const existingPending = await db.execute(sql`
      SELECT id, order_ref FROM public.dev_product_orders
      WHERE buyer_user_id = ${user.id}
        AND product_id = ${bundle.bundleId}
        AND status = 'pending'
      LIMIT 1
    `);
    const pendingRow = existingPending.rows?.[0] as { id?: number; order_ref?: string } | undefined;
    if (pendingRow?.order_ref) {
      return NextResponse.json(
        {
          ok: false,
          duplicate: true,
          orderRef: pendingRow.order_ref,
          error: `You already have a pending checkout (${pendingRow.order_ref}) for ${bundle.bundleId}. Complete or wait for it to expire before retrying.`,
          bundleId: bundle.bundleId,
        },
        { status: 409 }
      );
    }

    await db.execute(sql`
      INSERT INTO public.dev_product_orders (
        order_ref, buyer_user_id, workspace_type, workspace_id,
        product_id, product_slug, product_class, amount_minor, currency, provider, status
      ) VALUES (
        ${orderRef}, ${user.id}, 'personal', ${user.id},
        ${bundle.bundleId}, ${bundle.categoryId}, 'standalone_developer_tool',
        ${bundle.priceMinor}, 'USD', 'whop', 'pending'
      )
    `);
  } catch (err) {
    const pgCode =
      (err as { code?: string; cause?: { code?: string } })?.code ||
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === '23505') {
      const existing = await db
        .execute(sql`
          SELECT order_ref FROM public.dev_product_orders
          WHERE buyer_user_id = ${user.id}
            AND product_id = ${bundle.bundleId}
            AND status = 'pending'
          LIMIT 1
        `)
        .catch(() => null);
      const existingRef = (existing?.rows?.[0] as { order_ref?: string } | undefined)?.order_ref || null;
      return NextResponse.json(
        {
          ok: false,
          duplicate: true,
          orderRef: existingRef,
          bundleId: bundle.bundleId,
          error: existingRef
            ? `A pending checkout (${existingRef}) already exists for ${bundle.bundleId}. Complete or wait for it to expire before retrying.`
            : `A concurrent checkout request is already pending for ${bundle.bundleId}.`,
        },
        { status: 409 }
      );
    }
    const errText = err instanceof Error ? err.message : String(err);
    if (errText.includes('amount_minor') && bundle.priceMinor === 10000) {
      return NextResponse.json(
        {
          ok: false,
          setupRequired: true,
          requiredMigration: 'supabase/migrations/0018_dev_bundle_tier_pricing.sql',
          error:
            'Run migration supabase/migrations/0018_dev_bundle_tier_pricing.sql in Supabase SQL Editor to enable $100 / 6-month developer bundle orders.',
        },
        { status: 503 }
      );
    }
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        {
          ok: false,
          setupRequired: true,
          requiredMigration: 'supabase/migrations/0016_dual_product_lines.sql',
          error: 'Run migration 0016_dual_product_lines.sql before purchasing developer tool bundles.',
        },
        { status: 503 }
      );
    }
    return NextResponse.json({ ok: false, error: 'Unable to create developer bundle order.' }, { status: 500 });
  }

  const origin = resolveRequestOrigin(req);
  const adapter = getPaymentProviderAdapter();
  const checkout = await adapter.createBundleCheckout({
    orderRef,
    bundleId: bundle.bundleId,
    categoryId: bundle.categoryId,
    whopVariantId: bundle.whopProductMapping,
    priceMinor: bundle.priceMinor,
    billingInterval: bundle.billingInterval,
    billingIntervalMonths: bundle.billingIntervalMonths,
    pricingTierEnvVar: bundle.whopResolvedEnvVar || bundle.whopBundleEnvVar,
    mappingSource: bundle.whopMappingSource,
    sidequestUserId: user.id,
    redirectUrl: `${origin}/developer-products?bundle=${encodeURIComponent(bundle.bundleId)}&order=${encodeURIComponent(orderRef)}&returned=1`,
  });

  if (!checkout.ok) {
    await db
      .execute(sql`
        UPDATE public.dev_product_orders
        SET status = 'failed', updated_at = NOW()
        WHERE order_ref = ${orderRef} AND status = 'pending'
      `)
      .catch(() => {});

    return NextResponse.json(
      {
        ok: false,
        setupRequired: checkout.blocked,
        bundleId: bundle.bundleId,
        pricingTier: bundle.pricingTier,
        priceUsd: bundle.priceUsd,
        toolsIncluded: DEV_BUNDLE_TOOLS_COUNT,
        priceMinor: bundle.priceMinor,
        currency: DEV_PRODUCT_CURRENCY,
        whopMappingSource: bundle.whopMappingSource,
        whopResolvedEnvVar: bundle.whopResolvedEnvVar,
        orderRef,
        missingConfigVars: checkout.missingConfigVars,
        error: checkout.error,
        checkoutUrl: null,
      },
      { status: checkout.blocked ? 503 : 502 }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      orderRef,
      bundleId: bundle.bundleId,
      pricingTier: bundle.pricingTier,
      priceUsd: bundle.priceUsd,
      toolsIncluded: DEV_BUNDLE_TOOLS_COUNT,
      priceMinor: bundle.priceMinor,
      billingInterval: bundle.billingInterval,
      billingIntervalMonths: bundle.billingIntervalMonths,
      currency: DEV_PRODUCT_CURRENCY,
      whopMappingSource: bundle.whopMappingSource,
      whopResolvedEnvVar: bundle.whopResolvedEnvVar,
      productClass: 'standalone_developer_bundle',
      grantsCfxEntitlement: false,
      checkoutConfigId: checkout.checkoutConfigId,
      checkoutUrl: checkout.checkoutUrl,
      notice:
        'Access ($100 / 6 months) is granted ONLY after verified Whop webhook confirmation. This subscription unlocks ONLY this developer tool bundle — it does NOT activate a workspace SaaS plan.',
    },
    { status: 201 }
  );
}
