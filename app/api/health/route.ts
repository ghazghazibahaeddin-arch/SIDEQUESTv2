import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createPool, diagnoseDatabaseUrl, extractSafeDatabaseErrorInfo, getDatabaseUrl, isDatabaseConfigured } from '@/src/db/index.ts';
import { getAssetStorageBackendMode } from '@/src/lib/asset-storage.ts';
import { validateWhopPricesJsonEnv } from '@/src/lib/billing/catalog.ts';
import { getBuildFingerprint } from '@/src/lib/build-fingerprint.ts';
import { getLiveDevProductBundles } from '@/src/lib/dev-products/catalog.ts';
import { getRateLimitBackendStatus } from '@/src/lib/rate-limit.ts';
import { getSecretConfigurationStatus } from '@/src/lib/secrets.ts';

export const dynamic = 'force-dynamic';

function isHealthDiagnosticAuthorized(req?: Request, strict = false): boolean {
  if (!strict) return true;
  const expected = (process.env.HEALTH_CHECK_SECRET || '').trim();
  if (!expected || !req) return false;
  const authHeader = req.headers.get('authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const provided = (req.headers.get('x-health-secret') || bearer || '').trim();
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const REQUIRED_CORE_TABLES = [
  'users',
  'organizations',
  'servers',
  'resources',
  'resource_releases',
  'compatibility_tests',
  'server_resources',
  'incident_clusters',
  'issues',
  'issue_comments',
  'issue_history',
  'fix_verifications',
  'communities',
  'community_events',
  'tickets',
  'posts',
  'post_comments',
  'campaigns',
  'campaign_submissions',
  'asset_projects',
  'integrations',
  'credentials',
  'managed_clients',
  'events_log',
  'resource_benchmarks',
  'issue_votes',
  'blender_asset_versions',
  'founding_members',
  'event_rsvps',
  'managed_hosting_plans',
  'managed_operations',
  'rate_limit_counters',
] as const;

const REQUIRED_SCHEMA_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ['users', 'onboarding_state'],
  ['issues', 'public_publish_consent_at'],
  ['incident_clusters', 'is_public'],
  ['incident_clusters', 'server_id'],
  ['tickets', 'resource_id'],
];

export async function GET(req?: Request) {
  const timestamp = new Date().toISOString();
  try {
    const secrets = getSecretConfigurationStatus();
    const rateLimit = getRateLimitBackendStatus();
    const includeDiagnostics = isHealthDiagnosticAuthorized(req, secrets.strict);

  const missingSupabaseVars = [
    ...(!secrets.supabaseUrlConfigured ? ['NEXT_PUBLIC_SUPABASE_URL'] : []),
    ...(!secrets.supabasePublishableKeyConfigured ? ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'] : []),
    ...(!secrets.supabaseSecretKeyConfigured ? ['SUPABASE_SECRET_KEY'] : []),
    ...(!secrets.databaseUrlConfigured ? ['DATABASE_URL'] : []),
  ];

  const missingSecrets = [
    ...missingSupabaseVars,
    ...(!secrets.sessionSecretConfigured ? ['SESSION_SECRET'] : []),
    ...(!secrets.integrationEncryptionKeyConfigured ? ['INTEGRATION_ENCRYPTION_KEY'] : []),
  ];

  const supabaseAuthConfigured =
    secrets.supabaseUrlConfigured &&
    secrets.supabasePublishableKeyConfigured &&
    secrets.supabaseSecretKeyConfigured;

  if (!secrets.sidequestEnvValid) {
    return NextResponse.json(
      {
        ok: false,
        service: 'sidequest-network',
        provider: 'supabase',
        environment: secrets.mode,
        sidequestEnvValid: false,
        ...(includeDiagnostics ? { error: secrets.sidequestEnvError, missingSecrets, missingSupabaseVars } : {}),
        database: isDatabaseConfigured() ? 'configured' : 'unconfigured',
        schemaReady: false,
        supabaseAuthConfigured,
        supabaseStorageConfigured: false,
        secretsConfigured: false,
        sessionSecretConfigured: secrets.sessionSecretConfigured,
        integrationEncryptionKeyConfigured: secrets.integrationEncryptionKeyConfigured,
        storageBackend: 'unavailable',
        rateLimitBackend: rateLimit.backend,
        rateLimitDistributed: rateLimit.distributed,
        coreReady: false,
        databaseReady: false,
        billingReady: false,
        commerceReady: false,
        storageReady: false,
        integrationsReady: false,
        stagingReady: false,
        timestamp,
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const storageBackend = getAssetStorageBackendMode();

  if (!isDatabaseConfigured()) {
    const dbDiag = diagnoseDatabaseUrl();
    return NextResponse.json(
      {
        ok: false,
        service: 'sidequest-network',
        provider: 'supabase',
        environment: secrets.mode,
        sidequestEnvValid: true,
        database: 'unconfigured',
        ...(includeDiagnostics
          ? {
              databaseConfigIssue: dbDiag.issue,
              databaseConfigHint: dbDiag.hint,
              missingSecrets,
              missingSupabaseVars,
            }
          : {}),
        schemaReady: false,
        supabaseAuthConfigured,
        supabaseStorageConfigured: storageBackend === 'supabase',
        secretsConfigured:
          secrets.sessionSecretConfigured && secrets.integrationEncryptionKeyConfigured,
        sessionSecretConfigured: secrets.sessionSecretConfigured,
        integrationEncryptionKeyConfigured: secrets.integrationEncryptionKeyConfigured,
        storageBackend,
        rateLimitBackend: rateLimit.backend,
        rateLimitDistributed: rateLimit.distributed,
        coreReady: false,
        databaseReady: false,
        billingReady: false,
        commerceReady: false,
        storageReady: storageBackend === 'supabase',
        integrationsReady: false,
        stagingReady: false,
        timestamp,
      },
      { status: 503 }
    );
  }

  try {
    const pool = createPool();
    await pool.query('SELECT 1');

    const BILLING_ADMIN_0011_TABLES = [
      'billing_catalog_items',
      'billing_subscriptions',
      'billing_orders',
      'billing_webhook_events',
      'billing_invoices',
      'resource_entitlements',
      'quota_balances',
      'usage_ledger',
    ] as const;

    const COMMERCE_INTEGRATION_TABLES = [
      'dev_product_orders',
      'dev_product_licenses',
      'dev_product_devices',
      'dev_product_downloads',
      'blender_upload_grants',
      'twitch_eventsub_events',
    ] as const;

    const [regRes, colRes, m11Res, extraRes, rlFnRes] = await Promise.all([
      pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
        [Array.from(REQUIRED_CORE_TABLES)]
      ),
      pool.query<{ table_name: string; column_name: string }>(
        `SELECT table_name, column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
        [Array.from(new Set(REQUIRED_SCHEMA_COLUMNS.map(([t]) => t)))]
      ),
      pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
        [Array.from(BILLING_ADMIN_0011_TABLES)]
      ),
      pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
        [Array.from(COMMERCE_INTEGRATION_TABLES)]
      ),
      pool.query<{
        args: string;
        can_execute: boolean;
      }>(
        `SELECT pg_get_function_identity_arguments(p.oid) AS args,
                has_function_privilege(current_user, p.oid, 'EXECUTE') AS can_execute
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = 'consume_rate_limit'`
      ),
    ]);
    const rlFnRow = rlFnRes.rows.find((r) => {
      const norm = r.args.toLowerCase().replace(/\s+/g, ' ').trim();
      return (
        norm === 'p_bucket_key text, p_operation text, p_subject_type text, p_subject_hash text, p_max_requests integer, p_window_ms bigint' ||
        norm === 'text, text, text, text, integer, bigint'
      );
    }) || null;
    const rateLimitFunctionReady = Boolean(rlFnRow && rlFnRow.can_execute);
    const rateLimitFunctionAmbiguous = rlFnRes.rows.length > 1;
    const rateLimitFunctionIssue = !rlFnRow
      ? 'missing_canonical_function'
      : !rlFnRow.can_execute
        ? 'missing_execute_privilege'
        : rateLimitFunctionAmbiguous
          ? 'legacy_overload_present_casts_active'
          : null;
    const present = new Set(regRes.rows.map((r) => r.table_name));
    const missingTables = REQUIRED_CORE_TABLES.filter((tbl) => !present.has(tbl));
    const presentCols = new Set(colRes.rows.map((r) => `${r.table_name}.${r.column_name}`));
    const missingColumns = REQUIRED_SCHEMA_COLUMNS
      .filter(([t]) => present.has(t as (typeof REQUIRED_CORE_TABLES)[number]))
      .map(([t, c]) => `${t}.${c}`)
      .filter((key) => !presentCols.has(key));
    const schemaReady = missingTables.length === 0 && missingColumns.length === 0;

    const m11Present = new Set(m11Res.rows.map((r) => r.table_name));
    const missingBillingTables = BILLING_ADMIN_0011_TABLES.filter((tbl) => !m11Present.has(tbl));
    const billingSchemaReady = missingBillingTables.length === 0;

    const extraPresent = new Set(extraRes.rows.map((r) => r.table_name));
    const missingCommerceTables = (['dev_product_orders', 'dev_product_licenses', 'dev_product_devices', 'dev_product_downloads'] as const).filter(
      (tbl) => !extraPresent.has(tbl)
    );
    const missingIntegrationTables = (['blender_upload_grants', 'twitch_eventsub_events'] as const).filter(
      (tbl) => !extraPresent.has(tbl)
    );

    const missingWhopVars: string[] = [];
    if (!(process.env.WHOP_API_KEY || '').trim()) missingWhopVars.push('WHOP_API_KEY');
    if (!(process.env.WHOP_ACCOUNT_ID || '').trim()) missingWhopVars.push('WHOP_ACCOUNT_ID');
    if (!(process.env.WHOP_WEBHOOK_SECRET || '').trim()) missingWhopVars.push('WHOP_WEBHOOK_SECRET');
    if (!(process.env.WHOP_PRODUCT_ID || '').trim()) missingWhopVars.push('WHOP_PRODUCT_ID');
    const whopConfigured = missingWhopVars.length === 0;
    const whopPaidPlanEnvVars = [
      'WHOP_PLAN_ID_PLAYER_PLUS',
      'WHOP_PLAN_ID_CREATOR',
      'WHOP_PLAN_ID_COMMUNITY',
      'WHOP_PLAN_ID_DEVELOPER',
      'WHOP_PLAN_ID_SERVER',
      'WHOP_PLAN_ID_BUSINESS',
    ];
    const missingWhopPlanMappings = whopPaidPlanEnvVars.filter((k) => !(process.env[k] || '').trim());
    const freePlanVariantConfigured = Boolean((process.env.WHOP_PLAN_ID_FREE || '').trim());
    const whopPricesCheck = validateWhopPricesJsonEnv();
    const whopPricesJsonValid = whopPricesCheck.ok;

    const databaseReady = schemaReady;
    const storageReady = storageBackend === 'supabase';
    const coreReady =
      secrets.sidequestEnvValid &&
      schemaReady &&
      supabaseAuthConfigured &&
      secrets.sessionSecretConfigured &&
      secrets.integrationEncryptionKeyConfigured &&
      rateLimit.distributed &&
      rateLimitFunctionReady;
    const billingReady =
      billingSchemaReady &&
      whopConfigured &&
      missingWhopPlanMappings.length === 0 &&
      whopPricesJsonValid;
    const liveBundles = getLiveDevProductBundles();
    const devBundleSummary = {
      total: liveBundles.length,
      whopMapped: liveBundles.filter((b) => Boolean(b.whopProductMapping)).length,
      whopUnmapped: liveBundles.filter((b) => !b.whopProductMapping).length,
    };
    const devLicenseSecretConfigured = Boolean((process.env.DEV_LICENSE_SIGNING_SECRET || '').trim());
    const commerceReady =
      billingSchemaReady &&
      missingCommerceTables.length === 0 &&
      devLicenseSecretConfigured &&
      devBundleSummary.whopMapped > 0;
    const integrationsReady =
      secrets.integrationEncryptionKeyConfigured &&
      schemaReady &&
      missingIntegrationTables.length === 0;

    const stagingReady =
      secrets.sidequestEnvValid &&
      schemaReady &&
      supabaseAuthConfigured &&
      secrets.databaseUrlConfigured &&
      secrets.sessionSecretConfigured &&
      secrets.integrationEncryptionKeyConfigured &&
      storageBackend === 'supabase' &&
      rateLimit.distributed &&
      rateLimitFunctionReady;

    if (!includeDiagnostics) {
      return NextResponse.json(
        {
          ok: schemaReady,
          service: 'sidequest-network',
          provider: 'supabase',
          environment: secrets.mode,
          sidequestEnvValid: true,
          database: 'connected',
          schemaReady,
          coreReady,
          databaseReady,
          billingReady,
          commerceReady,
          storageReady,
          integrationsReady,
          stagingReady,
          timestamp,
        },
        { status: schemaReady ? 200 : 503, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(
      {
        ok: schemaReady,
        service: 'sidequest-network',
        provider: 'supabase',
        environment: secrets.mode,
        buildFingerprint: getBuildFingerprint(),
        sidequestEnvValid: true,
        database: 'connected',
        schemaReady,
        missingTablesCount: missingTables.length,
        missingTables,
        missingColumnsCount: missingColumns.length,
        missingColumns,
        billingSchemaReady,
        missingBillingTables,
        missingCommerceTables,
        missingIntegrationTables,
        devLicenseSecretConfigured,
        devBundleSummary,
        coreReady,
        databaseReady,
        billingReady,
        commerceReady,
        storageReady,
        integrationsReady,
        paymentProvider: {
          name: 'whop',
          productName: 'SIDEQUEST NETWORK Membership',
          productIdConfigured: Boolean((process.env.WHOP_PRODUCT_ID || '').trim()),
          planCount: 7,
          paidVariantCount: 6,
          freePlanVariantOptional: true,
          freePlanVariantConfigured,
          whopPricesJsonValid,
          ...(whopPricesCheck.ok ? {} : { whopPricesJsonError: whopPricesCheck.error }),
          configured: whopConfigured,
          mode: whopConfigured
            ? ['production', 'live'].includes((process.env.WHOP_ENV || 'sandbox').toLowerCase())
              ? 'production'
              : 'sandbox'
            : 'unconfigured',
          missingConfigVars: missingWhopVars,
          missingPlanMappings: missingWhopPlanMappings,
        },
        supabaseAuthConfigured,
        supabaseStorageConfigured: storageBackend === 'supabase',
        secretsConfigured:
          secrets.sessionSecretConfigured && secrets.integrationEncryptionKeyConfigured,
        sessionSecretConfigured: secrets.sessionSecretConfigured,
        integrationEncryptionKeyConfigured: secrets.integrationEncryptionKeyConfigured,
        missingSecrets,
        missingSupabaseVars,
        storageBackend,
        rateLimitBackend: rateLimit.backend,
        rateLimitDistributed: rateLimit.distributed,
        rateLimitFunctionReady,
        rateLimitFunctionAmbiguous,
        rateLimitFunctionIssue,
        rateLimitFunctionArgCount: rlFnRes.rows.length,
        stagingReady,
        timestamp,
      },
      { status: schemaReady ? 200 : 503, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    const safeInfo = extractSafeDatabaseErrorInfo(err, getDatabaseUrl());
    const safeMsg =
      err instanceof Error
        ? err.message.replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, '[REDACTED_DB_URL]')
        : 'Database probe failed';
    if (secrets.strict) {
      const g = globalThis as { __sqHealthLastLogAt?: number };
      const now = Date.now();
      if (!g.__sqHealthLastLogAt || now - g.__sqHealthLastLogAt > 60_000) {
        g.__sqHealthLastLogAt = now;
        console.error('Health check Supabase DB probe failed:', safeInfo.code || safeMsg);
      }
    }
    return NextResponse.json(
      {
        ok: false,
        service: 'sidequest-network',
        provider: 'supabase',
        environment: secrets.mode,
        sidequestEnvValid: secrets.sidequestEnvValid,
        database: 'unreachable',
        databaseErrorCode: safeInfo.code,
        databaseHint: safeInfo.hint,
        schemaReady: false,
        supabaseAuthConfigured,
        supabaseStorageConfigured: storageBackend === 'supabase',
        secretsConfigured:
          secrets.sessionSecretConfigured && secrets.integrationEncryptionKeyConfigured,
        sessionSecretConfigured: secrets.sessionSecretConfigured,
        integrationEncryptionKeyConfigured: secrets.integrationEncryptionKeyConfigured,
        missingSecrets,
        missingSupabaseVars,
        storageBackend,
        rateLimitBackend: rateLimit.backend,
        rateLimitDistributed: rateLimit.distributed,
        coreReady: false,
        databaseReady: false,
        billingReady: false,
        commerceReady: false,
        storageReady: storageBackend === 'supabase',
        integrationsReady: false,
        stagingReady: false,
        timestamp,
      },
      { status: 503 }
    );
  }
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message.replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, '[REDACTED_DB_URL]')
        : 'Health configuration check failed';
    return NextResponse.json(
      {
        ok: false,
        service: 'sidequest-network',
        provider: 'supabase',
        database: 'unconfigured',
        schemaReady: false,
        stagingReady: false,
        error: message,
        timestamp,
      },
      { status: 503 }
    );
  }
}
