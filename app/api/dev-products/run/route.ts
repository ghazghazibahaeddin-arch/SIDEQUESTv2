import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index';
import { verifyBearerUser } from '@/src/lib/auth';
import { isPlatformAdmin } from '@/src/lib/rbac';
import { DEVELOPER_PRODUCTS } from '@/src/lib/dev-products/catalog';
import { verifyLicenseVerificationToken } from '@/src/lib/dev-products/licensing';
import { checkEndpointRateLimit } from '@/src/lib/rate-limit';
import { parseJsonBody } from '@/src/lib/validation';
import {
  ALL_TOOL_RUNNERS,
  getToolRunner,
  getToolRunnerMetadata,
  listToolRunnerMetadata,
  runDeveloperTool,
} from '@/src/lib/dev-products/engine';

export const dynamic = 'force-dynamic';

const MAX_INPUT_CHARS = 200_000;

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id') || req.nextUrl.searchParams.get('slug');
  if (id) {
    const meta = getToolRunnerMetadata(id);
    if (!meta) {
      return NextResponse.json({ error: `Tool runner "${id}" not found.` }, { status: 404 });
    }
    return NextResponse.json({ ok: true, tool: meta });
  }
  return NextResponse.json({
    ok: true,
    total: ALL_TOOL_RUNNERS.length,
    tools: listToolRunnerMetadata(),
  });
}

export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  const licenseTokenHeader = (req.headers.get('x-sidequest-license-token') || '').trim();
  const verifiedToken = licenseTokenHeader ? verifyLicenseVerificationToken(licenseTokenHeader) : null;

  if (!user && !(verifiedToken && verifiedToken.valid && verifiedToken.payload)) {
    return NextResponse.json(
      { error: 'Authentication or valid developer bundle license token required.' },
      { status: 401 }
    );
  }

  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = await checkEndpointRateLimit({
    operation: 'dev_tool_run',
    ip,
    userId: user?.id ?? verifiedToken?.payload?.userId ?? null,
    maxRequests: 60,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    if (rl.backend === 'unavailable') {
      return NextResponse.json(
        { error: 'Rate-limiting service is temporarily unavailable. Please try again shortly.' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: 'Rate limit exceeded. Please wait a moment before running more analyses.' },
      { status: 429 }
    );
  }

  const body = await parseJsonBody<{
    productId?: string;
    slug?: string;
    input?: unknown;
    secondaryInput?: unknown;
  }>(req);

  const key = (body?.productId || body?.slug || '').trim();
  if (!key) {
    return NextResponse.json(
      { error: 'Missing required field: productId (SQD-001..SQD-100) or slug.' },
      { status: 400 }
    );
  }

  const runner = getToolRunner(key);
  if (!runner) {
    return NextResponse.json(
      { error: `Developer tool "${key}" was not found.` },
      { status: 404 }
    );
  }

  const catalogProduct = DEVELOPER_PRODUCTS.find((p) => p.productId === runner.productId);
  const requiredBundleId = catalogProduct?.bundleId || '';
  const isAdmin = Boolean(user && isPlatformAdmin(user.roles));

  if (!isAdmin) {
    if (!isDatabaseConfigured()) {
      return NextResponse.json(
        { error: 'License verification database is unavailable.', setupRequired: true },
        { status: 503 }
      );
    }

    const tokenClaims = verifiedToken?.valid ? verifiedToken.payload : null;
    const tokenCoversProduct = Boolean(
      tokenClaims &&
        (tokenClaims.productId === requiredBundleId ||
          tokenClaims.productId === runner.productId)
    );

    try {
      if (tokenCoversProduct && tokenClaims) {
        const liveLicRes = await db.execute(sql`
          SELECT l.id
          FROM public.dev_product_licenses l
          JOIN public.users u ON u.id = l.owner_user_id
          JOIN public.dev_product_devices d ON d.license_id = l.id
          WHERE l.id = ${tokenClaims.licenseId}
            AND l.owner_user_id = ${tokenClaims.userId}
            AND l.product_id IN (${requiredBundleId}, ${runner.productId})
            AND l.status = 'active'
            AND u.account_status = 'active'
            AND d.device_hash = ${tokenClaims.deviceHash}
            AND d.is_active = TRUE
          LIMIT 1
        `);
        if (!liveLicRes.rows?.[0]) {
          return NextResponse.json(
            {
              error: 'License token or device binding is no longer active (device reset, revoked, refunded, disputed, or account inactive).',
              bundleId: requiredBundleId,
              productId: runner.productId,
            },
            { status: 403 }
          );
        }
      } else {
        if (!user) {
          return NextResponse.json(
            { error: `License token does not cover bundle ${requiredBundleId}.` },
            { status: 403 }
          );
        }
        const licRes = await db.execute(sql`
          SELECT l.id
          FROM public.dev_product_licenses l
          JOIN public.users u ON u.id = l.owner_user_id
          WHERE l.owner_user_id = ${user.id}
            AND l.product_id IN (${requiredBundleId}, ${runner.productId})
            AND l.status = 'active'
            AND u.account_status = 'active'
          LIMIT 1
        `);
        if (!licRes.rows?.[0]) {
          return NextResponse.json(
            {
              error: `Active license required for ${requiredBundleId} to run ${runner.productId}.`,
              bundleId: requiredBundleId,
              productId: runner.productId,
            },
            { status: 403 }
          );
        }
      }
    } catch (err) {
      if (classifyDatabaseSetupError(err)) {
        return NextResponse.json(
          { error: 'Developer license tables are not migrated yet.', setupRequired: true },
          { status: 503 }
        );
      }
      return NextResponse.json({ error: 'Unable to verify developer license.' }, { status: 500 });
    }
  }

  const input = typeof body?.input === 'string' ? body.input : '';
  const secondaryInput = typeof body?.secondaryInput === 'string' ? body.secondaryInput : undefined;

  if (input.length > MAX_INPUT_CHARS || (secondaryInput && secondaryInput.length > MAX_INPUT_CHARS)) {
    return NextResponse.json(
      { error: `Input exceeds maximum allowed size (${MAX_INPUT_CHARS.toLocaleString()} characters).` },
      { status: 413 }
    );
  }

  try {
    const result = runDeveloperTool({
      productId: runner.productId,
      input,
      secondaryInput,
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Tool execution error.' },
      { status: 500 }
    );
  }
}
