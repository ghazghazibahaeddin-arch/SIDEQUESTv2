import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index';
import { verifyBearerUser } from '@/src/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json({
      setupRequired: true,
      migration: 'supabase/migrations/0016_dual_product_lines.sql',
      orders: [],
      licenses: [],
      devices: [],
      downloads: [],
      separationNotice:
        'Standalone Developer Product purchases are strictly isolated from SIDEQUEST SaaS subscriptions and free FiveM resources.',
    });
  }

  try {
    const ordersRes = await db.execute(sql`
      SELECT id, order_ref, product_id, product_slug, amount_minor, currency, status, created_at
      FROM public.dev_product_orders
      WHERE buyer_user_id = ${user.id}
      ORDER BY created_at DESC
    `);

    let licensesRes: { rows?: Record<string, unknown>[] };
    try {
      licensesRes = await db.execute(sql`
        SELECT id, order_id, product_id, key_prefix, status, max_devices, created_at,
               (encrypted_key_once IS NOT NULL AND (key_expires_at IS NULL OR key_expires_at > NOW())) AS has_pending_key_reveal,
               COALESCE(key_version, 1) AS key_version,
               key_delivered_at,
               key_expires_at
        FROM public.dev_product_licenses
        WHERE owner_user_id = ${user.id}
        ORDER BY created_at DESC
      `);
    } catch (licErr) {
      const pgCode =
        (licErr as { code?: string; cause?: { code?: string } })?.code ||
        (licErr as { cause?: { code?: string } })?.cause?.code;
      if (pgCode !== '42703') throw licErr;
      licensesRes = await db.execute(sql`
        SELECT id, order_id, product_id, key_prefix, status, max_devices, created_at,
               FALSE AS has_pending_key_reveal,
               1 AS key_version
        FROM public.dev_product_licenses
        WHERE owner_user_id = ${user.id}
        ORDER BY created_at DESC
      `);
    }

    const devicesRes = await db.execute(sql`
      SELECT d.id, d.license_id, d.device_label, d.os_platform, d.is_active, d.last_verified_at, d.reset_at
      FROM public.dev_product_devices d
      INNER JOIN public.dev_product_licenses l ON l.id = d.license_id
      WHERE l.owner_user_id = ${user.id}
      ORDER BY d.last_verified_at DESC
    `);

    const downloadsRes = await db.execute(sql`
      SELECT id, product_id, version, artifact_sha256, downloaded_at
      FROM public.dev_product_downloads
      WHERE user_id = ${user.id}
      ORDER BY downloaded_at DESC
    `);

    return NextResponse.json({
      setupRequired: false,
      orders: ordersRes.rows || [],
      licenses: licensesRes.rows || [],
      devices: devicesRes.rows || [],
      downloads: downloadsRes.rows || [],
      separationNotice:
        'Standalone Developer Product purchases are strictly isolated from SIDEQUEST SaaS subscriptions and free FiveM resources.',
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({
        setupRequired: true,
        migration: 'supabase/migrations/0016_dual_product_lines.sql',
        orders: [],
        licenses: [],
        devices: [],
        downloads: [],
        separationNotice:
          'Apply migration 0016_dual_product_lines.sql to activate purchase history, license management, and device tracking.',
      });
    }
    return NextResponse.json({ error: 'Unable to load purchases.' }, { status: 500 });
  }
}
