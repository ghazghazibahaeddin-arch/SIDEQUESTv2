import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index';
import { verifyBearerUser } from '@/src/lib/auth';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const body = await parseJsonBody<{ deviceId?: number | string }>(req);
  const deviceId = parsePositiveInt(body?.deviceId);
  if (!deviceId) {
    return NextResponse.json({ error: 'Valid deviceId is required.' }, { status: 400 });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }

  try {
    const result = await db.transaction(async (tx) => {
      const ownedRes = await tx.execute(sql`
        SELECT d.id, d.license_id, d.is_active
        FROM public.dev_product_devices d
        INNER JOIN public.dev_product_licenses l ON l.id = d.license_id
        WHERE d.id = ${deviceId} AND l.owner_user_id = ${user.id}
        LIMIT 1
      `);
      const devRow = ownedRes.rows?.[0] as { id: number; license_id: number; is_active: boolean } | undefined;
      if (!devRow) {
        return { kind: 'not_found' as const };
      }

      // Serialize concurrent resets for the same license so the 3/30d quota cannot race.
      await tx.execute(sql`
        SELECT id FROM public.dev_product_licenses
        WHERE id = ${devRow.license_id}
        FOR UPDATE
      `);

      const currentDevRes = await tx.execute(sql`
        SELECT is_active FROM public.dev_product_devices
        WHERE id = ${deviceId}
        FOR UPDATE
      `);
      const isCurrentlyActive = Boolean(
        (currentDevRes.rows?.[0] as { is_active?: boolean } | undefined)?.is_active
      );
      if (!isCurrentlyActive) {
        return { kind: 'already_unbound' as const };
      }

      const recentResetsRes = await tx.execute(sql`
        SELECT COUNT(*)::int AS cnt
        FROM public.dev_product_devices
        WHERE license_id = ${devRow.license_id}
          AND reset_at IS NOT NULL
          AND reset_at >= NOW() - INTERVAL '30 days'
      `);
      const recentResets = Number((recentResetsRes.rows?.[0] as { cnt?: number } | undefined)?.cnt ?? 0);
      if (recentResets >= 3) {
        return { kind: 'limit_reached' as const };
      }

      await tx.execute(sql`
        UPDATE public.dev_product_devices
        SET is_active = FALSE, reset_at = NOW()
        WHERE id = ${deviceId}
      `);

      return {
        kind: 'ok' as const,
        resetsRemaining30d: Math.max(0, 3 - (recentResets + 1)),
      };
    });

    if (result.kind === 'not_found') {
      return NextResponse.json({ error: 'Device not found for your account.' }, { status: 404 });
    }
    if (result.kind === 'already_unbound') {
      return NextResponse.json({ ok: true, deviceId, message: 'Device is already unbound.' });
    }
    if (result.kind === 'limit_reached') {
      return NextResponse.json(
        { error: 'Device reset limit reached (maximum 3 resets per 30 days per license).' },
        { status: 429 }
      );
    }

    return NextResponse.json({
      ok: true,
      deviceId,
      resetsRemaining30d: result.resetsRemaining30d,
      message: 'Device unbound cleanly. You may reactivate this or another device within your license limit.',
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Run supabase/migrations/0016_dual_product_lines.sql first.', setupRequired: true },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'Unable to reset device.' }, { status: 500 });
  }
}
