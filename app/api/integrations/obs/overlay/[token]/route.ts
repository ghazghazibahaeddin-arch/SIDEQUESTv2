import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { obsStreamSessions } from '@/src/db/schema.ts';
import { resolveObsOverlayPayload } from '@/src/lib/obs-overlay-data.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { and, eq, sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const rl = await checkEndpointRateLimit({
    operation: 'obs_overlay_read',
    ip: extractClientIp(req),
    maxRequests: 120,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded' },
      { status: 429, headers: rateLimitHeaders(rl) }
    );
  }
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  try {
    const { token } = await context.params;
    const presetQuery = req.nextUrl.searchParams.get('preset');
    const countView = req.nextUrl.searchParams.get('countView') === '1';
    const result = await resolveObsOverlayPayload(token, presetQuery);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    if (countView) {
      await db
        .update(obsStreamSessions)
        .set({
          overlayViewsCount: sql`${obsStreamSessions.overlayViewsCount} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(obsStreamSessions.userId, result.creator.id),
            eq(obsStreamSessions.status, 'live')
          )
        );
    }

    return NextResponse.json(result, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('OBS overlay GET error:', err);
    return NextResponse.json({ error: 'Failed to load overlay data' }, { status: 500 });
  }
}
