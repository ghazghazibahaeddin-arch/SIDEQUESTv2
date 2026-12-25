import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { fixloopPublicResolutions } from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { sanitizePublicResolutionText } from '@/src/lib/resolutions-sanitize.ts';
import { generateShortSlug, normalizeSlug } from '@/src/lib/smart-links.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { desc, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ ok: true, setupRequired: true, resolutions: [] });
  }
  try {
    const rows = await db
      .select()
      .from(fixloopPublicResolutions)
      .where(eq(fixloopPublicResolutions.isPublic, true))
      .orderBy(desc(fixloopPublicResolutions.createdAt))
      .limit(50);
    return NextResponse.json({ ok: true, resolutions: rows });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ ok: true, setupRequired: true, resolutions: [] });
    }
    logRouteError('Resolutions GET failed', err);
    return NextResponse.json({ error: 'Failed to load public resolutions' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  const body = await parseJsonBody(req);
  if (!body) return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });

  const title = sanitizePublicResolutionText(String(body.title || ''), 140);
  const summary = sanitizePublicResolutionText(String(body.summary || ''), 800);
  const rootCause = sanitizePublicResolutionText(String(body.rootCause || ''), 1200);
  const resolutionSteps = sanitizePublicResolutionText(String(body.resolutionSteps || ''), 2400);
  if (title.length < 4 || summary.length < 10) {
    return NextResponse.json({ error: 'Title and summary are required.' }, { status: 400 });
  }

  const slug = body.slug ? normalizeSlug(String(body.slug)) || generateShortSlug('fix') : generateShortSlug('fix');
  const allowedStatus = new Set(['PASS', 'PARTIAL', 'NOT TESTED']);
  const verificationStatus = allowedStatus.has(String(body.verificationStatus)) ? String(body.verificationStatus) : 'NOT TESTED';

  try {
    const [created] = await db.insert(fixloopPublicResolutions).values({
      slug,
      issueId: body.issueId ? parsePositiveInt(body.issueId) : null,
      publishedByUserId: user.id,
      title,
      summary,
      rootCause,
      resolutionSteps,
      framework: String(body.framework || 'Standalone').slice(0, 40),
      resourceName: sanitizePublicResolutionText(String(body.resourceName || ''), 80),
      verificationStatus,
      isPublic: body.isPublic !== false,
    }).returning();

    await recordAuditLog({ actorUserId: user.id, action: 'FIXLOOP_RESOLUTION_PUBLISHED', targetType: 'resolution', targetId: slug });
    return NextResponse.json({ ok: true, resolution: created }, { status: 201 });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ error: 'Run migration 0017_connect_growth_studio.sql first.', setupRequired: true }, { status: 503 });
    }
    logRouteError('Resolutions POST failed', err);
    return NextResponse.json({ error: 'Failed to publish resolution page' }, { status: 500 });
  }
}
