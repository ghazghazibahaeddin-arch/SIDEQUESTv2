import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { creatorLinkInBio } from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import { normalizeSlug, validateSafeRedirectUrl } from '@/src/lib/smart-links.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  try {
    const [bio] = await db.select().from(creatorLinkInBio).where(eq(creatorLinkInBio.userId, user.id)).limit(1);
    return NextResponse.json({ ok: true, bio: bio || null });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ ok: true, setupRequired: true, bio: null });
    }
    logRouteError('Link-in-bio GET failed', err);
    return NextResponse.json({ error: 'Failed to load Link-in-Bio' }, { status: 500 });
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

  const slug = normalizeSlug(String(body.slug || user.handle || `creator-${user.id}`));
  const displayTitle = String(body.displayTitle || user.displayName).trim().slice(0, 80);
  const subtitle = String(body.subtitle || '').trim().slice(0, 180);
  const accentColor = /^#[0-9A-Fa-f]{6}$/.test(String(body.accentColor || '')) ? String(body.accentColor) : '#3B82F6';
  const themeMode = body.themeMode === 'light' ? 'light' : 'dark';
  const isPublic = body.isPublic !== false;

  const linksProvided = Array.isArray(body.links);
  const rawLinks = linksProvided ? body.links : [];
  const safeLinks: Array<{ label: string; url: string; kind: string }> = [];
  for (const item of rawLinks.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const label = String(rec.label || '').trim().slice(0, 60);
    const check = validateSafeRedirectUrl(String(rec.url || ''));
    if (!label || !check.ok || !check.url) {
      return NextResponse.json(
        { error: `Link "${label || 'item'}" rejected: ${check.reason || 'unsafe URL'}` },
        { status: 400 }
      );
    }
    safeLinks.push({ label, url: check.url, kind: String(rec.kind || 'custom').slice(0, 24) });
  }

  try {
    const [existing] = await db.select().from(creatorLinkInBio).where(eq(creatorLinkInBio.userId, user.id)).limit(1);
    let saved;
    if (existing) {
      const [updated] = await db
        .update(creatorLinkInBio)
        .set({
          slug,
          displayTitle,
          subtitle,
          accentColor,
          themeMode,
          isPublic,
          linksJson: linksProvided ? safeLinks : existing.linksJson,
          updatedAt: new Date(),
        })
        .where(eq(creatorLinkInBio.userId, user.id))
        .returning();
      saved = updated;
    } else {
      const [created] = await db
        .insert(creatorLinkInBio)
        .values({ userId: user.id, slug, displayTitle, subtitle, accentColor, themeMode, isPublic, linksJson: safeLinks })
        .returning();
      saved = created;
    }
    return NextResponse.json({ ok: true, bio: saved });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ error: 'Run migration 0017_connect_growth_studio.sql first.', setupRequired: true }, { status: 503 });
    }
    logRouteError('Link-in-bio POST failed', err);
    return NextResponse.json({ error: 'Failed to save Link-in-Bio' }, { status: 500 });
  }
}
