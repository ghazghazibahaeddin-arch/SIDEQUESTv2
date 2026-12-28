import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';

export const dynamic = 'force-dynamic';

/**
 * POST /api/dev-products/licenses/rotate
 *
 * Rotates a buyer's active standalone Developer Product license key, updates hash/prefix,
 * bumps key_version, and deactivates all bound devices immediately so old tokens fail `/run`.
 */
export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const limit = await checkEndpointRateLimit({
    operation: 'dev_license_rotate',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 5,
    windowMs: 60_000,
    sensitivity: 'sensitive',
  });
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many license rotation requests. Please wait and retry.' },
      { status: limit.backend === 'unavailable' ? 503 : 429, headers: rateLimitHeaders(limit) }
    );
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Database setup pending.', setupRequired: true },
      { status: 503 }
    );
  }

  const body = await parseJsonBody<Record<string, unknown>>(req);
  const licenseId = parsePositiveInt(body?.licenseId);
  if (!licenseId) {
    return NextResponse.json({ error: 'Valid licenseId is required.' }, { status: 400 });
  }

  try {
    const outcome = await db.transaction(async (tx) => {
      const locked = await tx.execute<{
        id: number;
        owner_user_id: number;
        product_id: string;
        status: string;
      }>(sql`
        SELECT id, owner_user_id, product_id, status
        FROM public.dev_product_licenses
        WHERE id = ${licenseId}
        FOR UPDATE
      `);

      const row = locked.rows?.[0];
      if (!row || row.owner_user_id !== user.id) {
        return { kind: 'not_found' as const };
      }
      if (row.status !== 'active') {
        return { kind: 'inactive' as const, status: row.status };
      }

      const rawKey = `SQDEV-${row.product_id}-${crypto.randomBytes(12).toString('hex').toUpperCase()}`;
      const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');
      const keyPrefix = rawKey.slice(0, 14);

      let nextVersion = 2;
      try {
        const updated = await tx.execute<{ key_version: number }>(sql`
          UPDATE public.dev_product_licenses
          SET license_key_hash = ${keyHash},
              key_prefix = ${keyPrefix},
              encrypted_key_once = NULL,
              key_delivered_at = NOW(),
              key_version = COALESCE(key_version, 1) + 1
          WHERE id = ${row.id}
          RETURNING key_version
        `);
        nextVersion = Number(updated.rows?.[0]?.key_version || 2);
      } catch (innerErr) {
        const pgCode =
          (innerErr as { code?: string; cause?: { code?: string } })?.code ||
          (innerErr as { cause?: { code?: string } })?.cause?.code;
        if (pgCode !== '42703') throw innerErr;
        await tx.execute(sql`
          UPDATE public.dev_product_licenses
          SET license_key_hash = ${keyHash},
              key_prefix = ${keyPrefix}
          WHERE id = ${row.id}
        `);
      }

      const deactivated = await tx.execute<{ id: number }>(sql`
        UPDATE public.dev_product_devices
        SET is_active = FALSE,
            reset_at = NOW()
        WHERE license_id = ${row.id}
          AND is_active = TRUE
        RETURNING id
      `);

      return {
        kind: 'rotated' as const,
        licenseId: row.id,
        productId: row.product_id,
        keyPrefix,
        keyVersion: nextVersion,
        licenseKey: rawKey,
        devicesRevoked: deactivated.rows?.length ?? 0,
      };
    });

    if (outcome.kind === 'not_found') {
      return NextResponse.json({ error: 'License not found for your account.' }, { status: 404 });
    }
    if (outcome.kind === 'inactive') {
      return NextResponse.json(
        { error: `License is ${outcome.status} and cannot be rotated.` },
        { status: 409 }
      );
    }

    await recordAuditLog({
      actorUserId: user.id,
      action: 'DEV_LICENSE_KEY_ROTATED',
      targetType: 'dev_product_license',
      targetId: String(outcome.licenseId),
      metadata: {
        productId: outcome.productId,
        keyPrefix: outcome.keyPrefix,
        keyVersion: outcome.keyVersion,
        devicesRevoked: outcome.devicesRevoked,
      },
    });

    return NextResponse.json(
      {
        ok: true,
        licenseId: outcome.licenseId,
        productId: outcome.productId,
        keyPrefix: outcome.keyPrefix,
        keyVersion: outcome.keyVersion,
        devicesRevoked: outcome.devicesRevoked,
        licenseKey: outcome.licenseKey,
        warning: 'Store this new license key securely now. Previously bound devices were deactivated and must re-verify.',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store, private' } }
    );
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Database setup pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('License rotation failed', err);
    return NextResponse.json({ error: 'Unable to rotate license key.' }, { status: 500 });
  }
}
