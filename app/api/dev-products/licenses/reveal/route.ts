import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { decryptSecret } from '@/src/lib/crypto-vault.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';

export const dynamic = 'force-dynamic';

/**
 * POST /api/dev-products/licenses/reveal
 *
 * Atomically reveals a newly issued standalone Developer Product license key ONCE
 * for the verified buyer using row-level locking (`FOR UPDATE`), decrypting via
 * AES-256-GCM, and clearing `encrypted_key_once` inside the same transaction.
 */
export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const limit = await checkEndpointRateLimit({
    operation: 'dev_license_reveal',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 10,
    windowMs: 60_000,
    sensitivity: 'sensitive',
  });
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many license reveal requests. Please wait and retry.' },
      { status: limit.backend === 'unavailable' ? 503 : 429, headers: rateLimitHeaders(limit) }
    );
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        error: 'Database setup pending.',
        setupRequired: true,
        migration: 'supabase/migrations/0021_go_fix_deep_hardening.sql',
      },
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
        key_prefix: string;
        status: string;
        encrypted_key_once: string | null;
        key_version: number | null;
        key_expires_at: string | Date | null;
        key_delivered_at: string | Date | null;
      }>(sql`
        SELECT id, owner_user_id, product_id, key_prefix, status,
               encrypted_key_once, key_version, key_expires_at, key_delivered_at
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
      if (!row.encrypted_key_once) {
        return { kind: 'already_revealed' as const, deliveredAt: row.key_delivered_at };
      }
      if (row.key_expires_at && new Date(row.key_expires_at).getTime() <= Date.now()) {
        await tx.execute(sql`
          UPDATE public.dev_product_licenses
          SET encrypted_key_once = NULL
          WHERE id = ${row.id}
        `);
        return { kind: 'expired' as const };
      }

      const plaintextKey = decryptSecret(row.encrypted_key_once);
      if (!plaintextKey) {
        return { kind: 'decrypt_failed' as const };
      }

      await tx.execute(sql`
        UPDATE public.dev_product_licenses
        SET encrypted_key_once = NULL,
            key_delivered_at = NOW()
        WHERE id = ${row.id}
      `);

      return {
        kind: 'revealed' as const,
        licenseId: row.id,
        productId: row.product_id,
        keyPrefix: row.key_prefix,
        keyVersion: Number(row.key_version || 1),
        licenseKey: plaintextKey,
      };
    });

    if (outcome.kind === 'not_found') {
      return NextResponse.json({ error: 'License not found for your account.' }, { status: 404 });
    }
    if (outcome.kind === 'inactive') {
      return NextResponse.json(
        { error: `License is ${outcome.status} and cannot be revealed.` },
        { status: 409 }
      );
    }
    if (outcome.kind === 'already_revealed') {
      return NextResponse.json(
        {
          error: 'This license key was already revealed or issued without a pending copy. Use Rotate Key to generate a new key.',
          alreadyDelivered: true,
        },
        { status: 409 }
      );
    }
    if (outcome.kind === 'expired') {
      return NextResponse.json(
        { error: 'The one-time reveal window has expired. Use Rotate Key to generate a fresh key.' },
        { status: 410 }
      );
    }
    if (outcome.kind === 'decrypt_failed') {
      return NextResponse.json(
        { error: 'Unable to decrypt stored license key. Use Rotate Key to issue a replacement key.' },
        { status: 500 }
      );
    }

    await recordAuditLog({
      actorUserId: user.id,
      action: 'DEV_LICENSE_KEY_REVEALED_ONCE',
      targetType: 'dev_product_license',
      targetId: String(outcome.licenseId),
      metadata: { productId: outcome.productId, keyPrefix: outcome.keyPrefix, keyVersion: outcome.keyVersion },
    });

    return NextResponse.json(
      {
        ok: true,
        licenseId: outcome.licenseId,
        productId: outcome.productId,
        keyPrefix: outcome.keyPrefix,
        keyVersion: outcome.keyVersion,
        licenseKey: outcome.licenseKey,
        warning: 'Store this license key securely now. It will not be shown again.',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store, private' } }
    );
  } catch (err) {
    const pgCode =
      (err as { code?: string; cause?: { code?: string } })?.code ||
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === '42703' || pgCode === '42P01' || classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        {
          error: 'One-time license reveal requires migration 0021_go_fix_deep_hardening.sql to be applied.',
          setupRequired: true,
          migration: 'supabase/migrations/0021_go_fix_deep_hardening.sql',
        },
        { status: 503 }
      );
    }
    logRouteError('License reveal failed', err);
    return NextResponse.json({ error: 'Unable to reveal license key.' }, { status: 500 });
  }
}
