import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index';
import { verifyBearerUser } from '@/src/lib/auth';
import { checkEndpointRateLimit } from '@/src/lib/rate-limit';
import { parseJsonBody } from '@/src/lib/validation';
import { RESOURCE_COLLECTION } from '@/src/lib/fivem-studio/resource-catalog';

export const dynamic = 'force-dynamic';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function POST(req: NextRequest) {
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = await checkEndpointRateLimit({
    operation: 'commerce_resource_waitlist',
    ip,
    maxRequests: 15,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many requests. Please wait.' }, { status: 429 });
  }

  const body = await parseJsonBody<{
    resourceSlug?: string;
    email?: string;
    locale?: string;
  }>(req);

  if (!body || typeof body.resourceSlug !== 'string') {
    return NextResponse.json({ error: 'resourceSlug is required.' }, { status: 400 });
  }

  const product = RESOURCE_COLLECTION.find((r) => r.slug === body.resourceSlug);
  if (!product) {
    return NextResponse.json({ error: 'Resource not found in catalog.' }, { status: 404 });
  }

  const user = await verifyBearerUser(req);
  const email = (body.email || user?.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    return NextResponse.json({ error: 'Provide a valid email address to join the launch waitlist.' }, { status: 400 });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        error: 'Database is not configured. Waitlist storage requires migration 0015.',
        setupRequired: true,
        migration: 'supabase/migrations/0015_fivem_commerce_governance.sql',
      },
      { status: 503 }
    );
  }

  try {
    await db.execute(sql`
      INSERT INTO public.commerce_resource_waitlist (resource_slug, user_id, email, locale)
      VALUES (${product.slug}, ${user?.id ?? null}, ${email}, ${body.locale === 'ar' ? 'ar' : 'en'})
      ON CONFLICT (resource_slug, email) DO NOTHING
    `);
    return NextResponse.json({
      ok: true,
      resourceSlug: product.slug,
      message: 'Joined launch waitlist. You will only be notified after official distribution approval.',
    });
  } catch (err) {
    const setupReason = classifyDatabaseSetupError(err);
    if (setupReason) {
      return NextResponse.json(
        {
          error: 'Waitlist table is not yet applied. Run supabase/migrations/0015_fivem_commerce_governance.sql on Staging.',
          setupRequired: true,
          migration: 'supabase/migrations/0015_fivem_commerce_governance.sql',
        },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'Unable to save waitlist signup.' }, { status: 500 });
  }
}
