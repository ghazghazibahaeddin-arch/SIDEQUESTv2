import { NextResponse } from 'next/server';
import { createPool, isDatabaseConfigured } from '@/src/db/index.ts';
import { getAssetStorageBackendMode } from '@/src/lib/asset-storage.ts';
import { validateWhopPricesJsonEnv } from '@/src/lib/billing/catalog.ts';
import { getLiveDevProductBundles } from '@/src/lib/dev-products/catalog.ts';
import { getRateLimitBackendStatus } from '@/src/lib/rate-limit.ts';
import { getSecretConfigurationStatus } from '@/src/lib/secrets.ts';

export const dynamic = 'force-dynamic';

export async function GET() {
  const timestamp = new Date().toISOString();
  const secrets = getSecretConfigurationStatus();
  const rateLimit = getRateLimitBackendStatus();
  const storageBackend = getAssetStorageBackendMode();
  const whopPrices = validateWhopPricesJsonEnv();
  const liveBundles = getLiveDevProductBundles();

  const bundleMatrix = liveBundles.map((b) => ({
    id: b.bundleId,
    slug: b.categoryId,
    toolCount: b.toolsCount,
    priceMinor: b.priceMinor,
    whopVariantMapped: Boolean(b.whopProductMapping),
    pricingTierEnvVar: b.whopBundleEnvVar || null,
  }));
  const whopMappedCount = bundleMatrix.filter((b) => b.whopVariantMapped).length;

  let migration0021Ready = false;
  let missing0021Items: string[] = [];
  let migration0022Ready = false;
  let missing0022Items: string[] = [];
  let dbReachable = false;

  if (isDatabaseConfigured()) {
    try {
      const pool = createPool();
      const [tblRes, colRes, fnRes] = await Promise.all([
        pool.query<{ table_name: string }>(
          `SELECT table_name FROM information_schema.tables
           WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
          [['billing_membership_cancellations', 'workspace_upgrade_requests', 'policy_consents', 'account_deletion_jobs', 'webhook_deliveries']]
        ),
        pool.query<{ table_name: string; column_name: string }>(
          `SELECT table_name, column_name FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
          [['billing_webhook_events', 'billing_orders', 'dev_product_licenses']]
        ),
        pool.query<{ proname: string; proconfig: string[] | null }>(
          `SELECT p.proname, p.proconfig
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = ANY($1::text[])`,
          [['is_sq_admin', 'is_sq_org_resource_reader']]
        ),
      ]);
      dbReachable = true;
      const tbls = new Set(tblRes.rows.map((r) => r.table_name));
      const cols = new Set(colRes.rows.map((r) => `${r.table_name}.${r.column_name}`));
      const requiredTbls = [
        'billing_membership_cancellations',
        'workspace_upgrade_requests',
        'policy_consents',
        'account_deletion_jobs',
      ];
      const requiredCols = [
        'billing_webhook_events.attempt_count',
        'billing_webhook_events.lease_owner',
        'billing_webhook_events.lease_expires_at',
        'billing_orders.fulfillment_status',
        'billing_orders.idempotency_key',
        'dev_product_licenses.encrypted_key_once',
        'dev_product_licenses.key_version',
      ];
      missing0021Items = [
        ...requiredTbls.filter((t) => !tbls.has(t)),
        ...requiredCols.filter((c) => !cols.has(c)),
      ];
      migration0021Ready = missing0021Items.length === 0;

      const fnByName = new Map(fnRes.rows.map((r) => [r.proname, r.proconfig || []]));
      const hasPinnedSearchPath = (name: string) =>
        (fnByName.get(name) || []).some((entry) => entry.replace(/\s+/g, '').toLowerCase() === 'search_path=public');
      missing0022Items = [
        ...(!tbls.has('webhook_deliveries') ? ['table:webhook_deliveries'] : []),
        ...(!hasPinnedSearchPath('is_sq_admin') ? ['fn:is_sq_admin(search_path=public)'] : []),
        ...(!hasPinnedSearchPath('is_sq_org_resource_reader') ? ['fn:is_sq_org_resource_reader(search_path=public)'] : []),
      ];
      migration0022Ready = missing0022Items.length === 0;
    } catch {
      dbReachable = false;
    }
  }

  const devLicenseSecretConfigured = Boolean((process.env.DEV_LICENSE_SIGNING_SECRET || '').trim());
  const whopCoreConfigured =
    Boolean((process.env.WHOP_API_KEY || '').trim()) &&
    Boolean((process.env.WHOP_ACCOUNT_ID || '').trim()) &&
    Boolean((process.env.WHOP_WEBHOOK_SECRET || '').trim()) &&
    Boolean((process.env.WHOP_PRODUCT_ID || '').trim());

  const dependencies = {
    database: { status: dbReachable ? 'ok' : isDatabaseConfigured() ? 'unreachable' : 'unconfigured' },
    supabaseAuth: {
      status:
        secrets.supabaseUrlConfigured &&
        secrets.supabasePublishableKeyConfigured &&
        secrets.supabaseSecretKeyConfigured
          ? 'configured'
          : 'missing',
    },
    storage: { status: storageBackend === 'supabase' ? 'supabase' : storageBackend },
    rateLimiter: { status: rateLimit.distributed ? 'distributed' : rateLimit.backend, distributed: rateLimit.distributed },
    whopBilling: {
      status: whopCoreConfigured && whopPrices.ok ? 'configured' : 'incomplete',
      mode: whopCoreConfigured
        ? ['production', 'live'].includes((process.env.WHOP_ENV || 'sandbox').toLowerCase())
          ? 'production'
          : 'sandbox'
        : 'unconfigured',
      whopPricesJsonValid: whopPrices.ok,
    },
    devLicenseSigning: { status: devLicenseSecretConfigured ? 'configured' : 'missing' },
    reconcileEndpoint: {
      status: Boolean((process.env.BILLING_RECONCILE_SECRET || process.env.CRON_SECRET || '').trim())
        ? 'secret_configured'
        : 'admin_session_only',
    },
    migration0021: {
      ready: migration0021Ready,
      missingItems: missing0021Items,
    },
    migration0022: {
      ready: migration0022Ready,
      missingItems: missing0022Items,
    },
    oauthProviders: {
      discord: Boolean((process.env.DISCORD_CLIENT_ID || '').trim() && (process.env.DISCORD_CLIENT_SECRET || '').trim()),
      github: Boolean((process.env.GITHUB_CLIENT_ID || '').trim() && (process.env.GITHUB_CLIENT_SECRET || '').trim()),
      twitch: Boolean((process.env.TWITCH_CLIENT_ID || '').trim() && (process.env.TWITCH_CLIENT_SECRET || '').trim()),
      youtube: Boolean(
        ((process.env.GOOGLE_YOUTUBE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || '').trim()) &&
        ((process.env.GOOGLE_YOUTUBE_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET || '').trim())
      ),
    },
    discordBot: {
      configured: Boolean((process.env.DISCORD_BOT_TOKEN || '').trim()),
    },
    discordInteractions: {
      configured: Boolean((process.env.DISCORD_PUBLIC_KEY || '').trim()),
    },
    devProductBundles: {
      totalBundles: bundleMatrix.length,
      whopMapped: whopMappedCount,
      whopUnmapped: bundleMatrix.length - whopMappedCount,
      bundles: bundleMatrix,
    },
  };

  return NextResponse.json(
    {
      ok: dbReachable,
      timestamp,
      environment: secrets.mode,
      dependencies,
    },
    { status: dbReachable ? 200 : 503, headers: { 'Cache-Control': 'no-store' } }
  );
}
