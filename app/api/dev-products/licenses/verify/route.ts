import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index';
import { checkEndpointRateLimit } from '@/src/lib/rate-limit';
import { parseJsonBody } from '@/src/lib/validation';
import { DEVELOPER_PRODUCTS } from '@/src/lib/dev-products/catalog';
import {
  evaluateLicenseActivationAllowed,
  hashDeviceFingerprint,
  hashLicenseKey,
  signLicenseVerificationToken,
} from '@/src/lib/dev-products/licensing';

export const dynamic = 'force-dynamic';

/**
 * Server-side license verification endpoint for SIDEQUEST Desktop Agent.
 * - ZERO WHOP_API_KEY ever leaves the server.
 * - Compares SHA-256 hash of license key and device fingerprint.
 * - Enforces device limits and returns short-lived HMAC-SHA256 verification token when valid.
 * - NEVER grants Cfx Asset Entitlements.
 */
export async function POST(req: NextRequest) {
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = await checkEndpointRateLimit({
    operation: 'dev_license_verify',
    ip,
    maxRequests: 25,
    windowMs: 60_000,
    sensitivity: 'sensitive',
  });
  if (!rl.allowed) {
    return NextResponse.json({ valid: false, error: 'Too many verification attempts.' }, { status: 429 });
  }

  const body = await parseJsonBody<{
    licenseKey?: string;
    productId?: string;
    deviceFingerprint?: string;
    deviceLabel?: string;
    osPlatform?: string;
  }>(req);

  if (
    !body ||
    typeof body.licenseKey !== 'string' ||
    body.licenseKey.trim().length < 10 ||
    typeof body.productId !== 'string' ||
    typeof body.deviceFingerprint !== 'string' ||
    body.deviceFingerprint.trim().length < 8
  ) {
    return NextResponse.json(
      { valid: false, error: 'licenseKey, productId, and deviceFingerprint are required.' },
      { status: 400 }
    );
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        valid: false,
        setupRequired: true,
        error: 'Database is not configured. Apply migration 0016_dual_product_lines.sql first.',
      },
      { status: 503 }
    );
  }

  const keyHash = hashLicenseKey(body.licenseKey);
  const deviceHash = hashDeviceFingerprint(body.deviceFingerprint);
  const deviceLabel = (body.deviceLabel || 'Windows Device').trim().slice(0, 80);
  const osPlatform = (body.osPlatform || 'windows').trim().slice(0, 32);

  const requestedProductId = body.productId.trim().toUpperCase();
  const matchedTool = DEVELOPER_PRODUCTS.find((p) => p.productId.toUpperCase() === requestedProductId);
  const bundleIdCandidate = matchedTool?.bundleId?.toUpperCase() || requestedProductId;

  try {
    const now = Date.now();
    // Fail closed if signing secret is missing before touching device activation slots
    const probeToken = signLicenseVerificationToken({
      licenseId: 0,
      productId: requestedProductId,
      userId: 0,
      deviceHash,
      issuedAt: now,
      expiresAt: now + 60_000,
      productLine: 'standalone_developer_tool',
      grantsCfxEntitlement: false,
    });
    if (!probeToken) {
      return NextResponse.json(
        {
          valid: false,
          signedToken: null,
          signingConfigured: false,
          error: 'License signing secret is not configured on the server.',
        },
        { status: 503 }
      );
    }

    const txOutcome = await db.transaction(async (tx) => {
      const res = await tx.execute(sql`
        SELECT l.id, l.owner_user_id, l.product_id, l.status, l.max_devices, u.account_status
        FROM public.dev_product_licenses l
        JOIN public.users u ON u.id = l.owner_user_id
        WHERE l.license_key_hash = ${keyHash}
          AND l.product_id IN (${requestedProductId}, ${bundleIdCandidate})
        FOR UPDATE OF l
        LIMIT 1
      `);
      const row = (res.rows?.[0] || null) as
        | {
            id: number;
            owner_user_id: number;
            product_id: string;
            status: string;
            max_devices: number;
            account_status: string;
          }
        | null;

      if (!row) {
        return { ok: false as const, status: 403, error: 'Invalid license key for this product.' };
      }

      if (row.account_status !== 'active') {
        return { ok: false as const, status: 403, error: 'License owner account is not active.' };
      }

      const activation = evaluateLicenseActivationAllowed(row.status);
      if (!activation.allowed) {
        return { ok: false as const, status: 403, error: activation.reason };
      }

      const existingDevRes = await tx.execute(sql`
        SELECT id, is_active FROM public.dev_product_devices
        WHERE license_id = ${row.id} AND device_hash = ${deviceHash}
        LIMIT 1
      `);
      const existingDev = (existingDevRes.rows?.[0] || null) as { id: number; is_active: boolean } | null;

      if (!existingDev) {
        const countRes = await tx.execute(sql`
          SELECT COUNT(*)::int AS cnt FROM public.dev_product_devices
          WHERE license_id = ${row.id} AND is_active = TRUE
        `);
        const activeCount = Number((countRes.rows?.[0] as { cnt?: number } | undefined)?.cnt ?? 0);
        if (activeCount >= row.max_devices) {
          return {
            ok: false as const,
            status: 403,
            error: `Device limit (${row.max_devices}) reached. Reset a device from SIDEQUEST Licenses.`,
          };
        }
        await tx.execute(sql`
          INSERT INTO public.dev_product_devices (license_id, device_hash, device_label, os_platform, is_active)
          VALUES (${row.id}, ${deviceHash}, ${deviceLabel}, ${osPlatform}, TRUE)
        `);
      } else if (!existingDev.is_active) {
        const countRes = await tx.execute(sql`
          SELECT COUNT(*)::int AS cnt FROM public.dev_product_devices
          WHERE license_id = ${row.id} AND is_active = TRUE
        `);
        const activeCount = Number((countRes.rows?.[0] as { cnt?: number } | undefined)?.cnt ?? 0);
        if (activeCount >= row.max_devices) {
          return {
            ok: false as const,
            status: 403,
            error: `Device limit (${row.max_devices}) reached. Reset a device from SIDEQUEST Licenses.`,
          };
        }
        await tx.execute(sql`
          UPDATE public.dev_product_devices
          SET is_active = TRUE, device_label = ${deviceLabel}, os_platform = ${osPlatform}, last_verified_at = NOW()
          WHERE id = ${existingDev.id}
        `);
      } else {
        await tx.execute(sql`
          UPDATE public.dev_product_devices SET last_verified_at = NOW() WHERE id = ${existingDev.id}
        `);
      }

      return { ok: true as const, row };
    });

    if (!txOutcome.ok) {
      return NextResponse.json({ valid: false, error: txOutcome.error }, { status: txOutcome.status });
    }

    const row = txOutcome.row;
    const token = signLicenseVerificationToken({
      licenseId: row.id,
      productId: row.product_id,
      userId: row.owner_user_id,
      deviceHash,
      issuedAt: now,
      expiresAt: now + 24 * 60 * 60 * 1000,
      productLine: 'standalone_developer_tool',
      grantsCfxEntitlement: false,
    });
    if (!token) {
      return NextResponse.json(
        {
          valid: false,
          signedToken: null,
          signingConfigured: false,
          error: 'License signing secret is not configured on the server.',
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      valid: true,
      productId: row.product_id,
      productLine: 'standalone_developer_tool',
      grantsCfxEntitlement: false,
      signedToken: token,
      signingConfigured: true,
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        {
          valid: false,
          setupRequired: true,
          error: 'License tables not yet applied. Run supabase/migrations/0016_dual_product_lines.sql.',
        },
        { status: 503 }
      );
    }
    return NextResponse.json({ valid: false, error: 'License verification failed.' }, { status: 500 });
  }
}
