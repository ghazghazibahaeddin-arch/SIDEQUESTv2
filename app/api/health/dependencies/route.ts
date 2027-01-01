import { NextResponse } from 'next/server';
import { createPool, isDatabaseConfigured } from '@/src/db/index.ts';
import { getAssetStorageBackendMode } from '@/src/lib/asset-storage.ts';
import { validateWhopPricesJsonEnv } from '@/src/lib/billing/catalog.ts';
import { getLiveDevProductBundles } from '@/src/lib/dev-products/catalog.ts';
import { getRateLimitBackendStatus } from '@/src/lib/rate-limit.ts';
import { evaluateSchemaReadiness, SCHEMA_READINESS_REGISTRY } from '@/src/lib/schema-readiness.ts';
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

  let dbReachable = false;
  let schemaReadiness: ReturnType<typeof evaluateSchemaReadiness> = {
    overall: 'blocked',
    mandatoryReady: false,
    migrations: Object.fromEntries(
      SCHEMA_READINESS_REGISTRY.map((r) => [
        r.id,
        { ready: false, mandatory: r.mandatory, label: r.label, missingItems: [] },
      ])
    ),
  };

  if (isDatabaseConfigured()) {
    try {
      const pool = createPool();
      const allTables = Array.from(
        new Set(
          SCHEMA_READINESS_REGISTRY.flatMap((r) => [
            ...r.tables,
            ...r.columns.map((c) => c.split('.')[0]),
          ])
        )
      );
      const allFunctions = Array.from(new Set(SCHEMA_READINESS_REGISTRY.flatMap((r) => r.functions)));

      const [tblRes, colRes, fnRes] = await Promise.all([
        pool.query<{ table_name: string }>(
          `SELECT table_name FROM information_schema.tables
           WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
          [allTables]
        ),
        pool.query<{ table_name: string; column_name: string }>(
          `SELECT table_name, column_name FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
          [allTables]
        ),
        pool.query<{ proname: string; proconfig: string[] | null }>(
          `SELECT p.proname, p.proconfig
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = ANY($1::text[])`,
          [allFunctions]
        ),
      ]);
      dbReachable = true;
      const existingTables = new Set(tblRes.rows.map((r) => r.table_name));
      const existingColumns = new Set(colRes.rows.map((r) => `${r.table_name}.${r.column_name}`));
      const pinnedFunctions = new Set(
        fnRes.rows
          .filter((r) =>
            (r.proconfig || []).some((entry) => entry.replace(/\s+/g, '').toLowerCase() === 'search_path=public')
          )
          .map((r) => r.proname)
      );

      schemaReadiness = evaluateSchemaReadiness({ existingTables, existingColumns, pinnedFunctions });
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
    schemaReadiness,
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
    migration0021: schemaReadiness.migrations['0021'],
    migration0022: schemaReadiness.migrations['0022'],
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

  const healthy = dbReachable && schemaReadiness.mandatoryReady;
  return NextResponse.json(
    {
      ok: healthy,
      status: schemaReadiness.overall,
      timestamp,
      environment: secrets.mode,
      dependencies,
    },
    { status: healthy ? 200 : 503, headers: { 'Cache-Control': 'no-store' } }
  );
}
