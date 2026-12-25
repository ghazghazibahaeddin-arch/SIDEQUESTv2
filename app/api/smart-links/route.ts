import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { smartLinkEvents, smartLinks } from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import {
  generateShortSlug,
  hashLinkPassword,
  normalizeSlug,
  SMART_LINK_TYPES,
  validateSafeRedirectUrl,
} from '@/src/lib/smart-links.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { and, desc, eq, inArray } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

const VALID_TYPES = new Set<string>(SMART_LINK_TYPES);

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  try {
    const links = await db
      .select()
      .from(smartLinks)
      .where(eq(smartLinks.ownerUserId, user.id))
      .orderBy(desc(smartLinks.createdAt));

    const linkIds = links.map((l) => l.id);
    const events = linkIds.length
      ? await db
          .select()
          .from(smartLinkEvents)
          .where(inArray(smartLinkEvents.smartLinkId, linkIds))
          .orderBy(desc(smartLinkEvents.createdAt))
          .limit(200)
      : [];

    const byDevice: Record<string, number> = {};
    const byReferrer: Record<string, number> = {};
    for (const ev of events) {
      byDevice[ev.deviceClass] = (byDevice[ev.deviceClass] || 0) + 1;
      const host = ev.referrerHost || 'direct';
      byReferrer[host] = (byReferrer[host] || 0) + 1;
    }

    return NextResponse.json({
      ok: true,
      linkTypes: SMART_LINK_TYPES,
      links: links.map((l) => ({ ...l, requiresPasswordHash: undefined, hasPassword: Boolean(l.requiresPasswordHash) })),
      analytics: {
        totalClicks: links.reduce((a, l) => a + l.clickCount, 0),
        byDevice,
        byReferrer,
        privacyNotice: 'No IP addresses, cookies, or browser fingerprints are stored in click analytics.',
      },
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({
        ok: true,
        setupRequired: true,
        linkTypes: SMART_LINK_TYPES,
        links: [],
        analytics: {
          totalClicks: 0,
          byDevice: {},
          byReferrer: {},
          privacyNotice: 'No IP addresses, cookies, or browser fingerprints are stored in click analytics.',
        },
      });
    }
    logRouteError('Smart links GET failed', err);
    return NextResponse.json({ error: 'Failed to load Smart Links' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const body = await parseJsonBody(req);
  if (!body) {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }
  const action = String(body.action || 'create');

  try {
    if (action === 'revoke' || action === 'restore') {
      const id = parsePositiveInt(body.id);
      if (!id) return NextResponse.json({ error: 'Valid id required' }, { status: 400 });
      const [updated] = await db
        .update(smartLinks)
        .set({ isRevoked: action === 'revoke', updatedAt: new Date() })
        .where(and(eq(smartLinks.id, id), eq(smartLinks.ownerUserId, user.id)))
        .returning();
      if (!updated) return NextResponse.json({ error: 'Link not found' }, { status: 404 });
      return NextResponse.json({ ok: true, link: { ...updated, requiresPasswordHash: undefined, hasPassword: Boolean(updated.requiresPasswordHash) } });
    }

    if (action === 'delete') {
      const id = parsePositiveInt(body.id);
      if (!id) return NextResponse.json({ error: 'Valid id required' }, { status: 400 });
      await db.delete(smartLinks).where(and(eq(smartLinks.id, id), eq(smartLinks.ownerUserId, user.id)));
      return NextResponse.json({ ok: true, deletedId: id });
    }

    // Create Smart Link
    const title = String(body.title || '').trim().slice(0, 120);
    const description = String(body.description || '').trim().slice(0, 280);
    const linkType = VALID_TYPES.has(String(body.linkType)) ? String(body.linkType) : 'custom';
    const rawTarget = String(body.targetUrl || '').trim();
    const targetCheck = validateSafeRedirectUrl(rawTarget);
    if (!targetCheck.ok || !targetCheck.url) {
      return NextResponse.json({ error: targetCheck.reason || 'Disallowed target URL.' }, { status: 400 });
    }
    if (title.length < 2) {
      return NextResponse.json({ error: 'Title (at least 2 characters) is required.' }, { status: 400 });
    }

    let mobileTargetUrl: string | null = null;
    if (body.mobileTargetUrl && String(body.mobileTargetUrl).trim()) {
      const mc = validateSafeRedirectUrl(String(body.mobileTargetUrl));
      if (!mc.ok) return NextResponse.json({ error: `Mobile URL rejected: ${mc.reason}` }, { status: 400 });
      mobileTargetUrl = mc.url;
    }

    let desktopTargetUrl: string | null = null;
    if (body.desktopTargetUrl && String(body.desktopTargetUrl).trim()) {
      const dc = validateSafeRedirectUrl(String(body.desktopTargetUrl));
      if (!dc.ok) return NextResponse.json({ error: `Desktop URL rejected: ${dc.reason}` }, { status: 400 });
      desktopTargetUrl = dc.url;
    }

    const customSlug = body.slug ? normalizeSlug(String(body.slug)) : '';
    const slug = customSlug && customSlug.length >= 3 ? customSlug : generateShortSlug(linkType);
    const maxClicks = body.maxClicks ? Math.max(1, Math.min(1_000_000, Number(body.maxClicks) || 0)) : null;
    const expiresAt = body.expiresAt && !Number.isNaN(Date.parse(String(body.expiresAt)))
      ? new Date(String(body.expiresAt))
      : null;
    const rawPassword = typeof body.password === 'string' && body.password.trim().length >= 4 ? body.password.trim() : null;

    const [created] = await db
      .insert(smartLinks)
      .values({
        slug,
        ownerUserId: user.id,
        workspaceId: String(body.workspaceId || 'creator_hub').slice(0, 40),
        linkType,
        title,
        description,
        targetUrl: targetCheck.url,
        mobileTargetUrl,
        desktopTargetUrl,
        requiresPasswordHash: rawPassword ? hashLinkPassword(rawPassword) : null,
        maxClicks,
        expiresAt,
      })
      .returning();

    await recordAuditLog({
      actorUserId: user.id,
      action: 'SMART_LINK_CREATED',
      targetType: 'smart_link',
      targetId: slug,
      metadata: { linkType, kind: targetCheck.kind },
    });

    return NextResponse.json(
      { ok: true, link: { ...created, requiresPasswordHash: undefined, hasPassword: Boolean(created.requiresPasswordHash) } },
      { status: 201 }
    );
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ error: 'Run migration 0017_connect_growth_studio.sql first.', setupRequired: true }, { status: 503 });
    }
    const msg = err instanceof Error ? err.message : '';
    if (/unique|duplicate/i.test(msg)) {
      return NextResponse.json({ error: 'That short slug is already taken. Choose another.' }, { status: 409 });
    }
    logRouteError('Smart links POST failed', err);
    return NextResponse.json({ error: 'Failed to save Smart Link' }, { status: 500 });
  }
}
