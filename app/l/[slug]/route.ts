import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { smartLinkEvents, smartLinks } from '@/src/db/schema.ts';
import {
  classifyDeviceClass,
  extractReferrerHost,
  validateSafeRedirectUrl,
  verifyLinkPassword,
} from '@/src/lib/smart-links.ts';
import { eq, sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  if (!isDatabaseConfigured()) {
    return NextResponse.redirect(new URL('/links', req.url), 302);
  }

  try {
    const [link] = await db
      .select()
      .from(smartLinks)
      .where(eq(smartLinks.slug, String(slug || '').toLowerCase()))
      .limit(1);

    if (!link) {
      return new NextResponse('Smart Link not found.', { status: 404 });
    }
    if (link.isRevoked) {
      return new NextResponse('This Smart Link has been revoked by its owner.', { status: 410 });
    }
    if (link.expiresAt && new Date(link.expiresAt).getTime() <= Date.now()) {
      return new NextResponse('This Smart Link has expired.', { status: 410 });
    }
    if (link.maxClicks && link.clickCount >= link.maxClicks) {
      return new NextResponse('This Smart Link has reached its maximum click limit.', { status: 410 });
    }

    if (link.requiresPasswordHash) {
      const provided = req.nextUrl.searchParams.get('pw') || '';
      if (!verifyLinkPassword(provided, link.requiresPasswordHash)) {
        return new NextResponse(
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Protected Smart Link</title></head><body style="font-family:system-ui;background:#0B0F17;color:#F8FAFC;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0"><form method="GET" style="background:#111827;border:1px solid #1E293B;padding:24px;border-radius:12px;max-width:360px;width:90%"><h1 style="font-size:16px;margin:0 0 8px">Protected Link</h1><p style="font-size:13px;color:#94A3B8;margin:0 0 12px">Enter the access password for this SIDEQUEST link.</p><input type="password" name="pw" required placeholder="Password" style="width:100%;box-sizing:border-box;padding:10px;border-radius:8px;border:1px solid #334155;background:#0B0F17;color:#fff;margin-bottom:12px"/><button type="submit" style="width:100%;padding:10px;border-radius:8px;border:0;background:#2563EB;color:#fff;font-weight:600;cursor:pointer">Continue</button></form></body></html>`,
          { status: 401, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
    }

    const deviceClass = classifyDeviceClass(req.headers.get('user-agent'));
    const chosenTarget =
      deviceClass === 'mobile' && link.mobileTargetUrl
        ? link.mobileTargetUrl
        : deviceClass === 'desktop' && link.desktopTargetUrl
        ? link.desktopTargetUrl
        : link.targetUrl;

    const safeCheck = validateSafeRedirectUrl(chosenTarget);
    if (!safeCheck.ok || !safeCheck.url) {
      return new NextResponse('Blocked unsafe redirect destination.', { status: 400 });
    }

    // Best-effort privacy-aware click counter (zero IP/cookie fingerprinting)
    if (deviceClass !== 'bot') {
      await Promise.all([
        db
          .update(smartLinks)
          .set({ clickCount: sql`${smartLinks.clickCount} + 1` })
          .where(eq(smartLinks.id, link.id)),
        db.insert(smartLinkEvents).values({
          smartLinkId: link.id,
          eventType: 'click',
          deviceClass,
          referrerHost: extractReferrerHost(req.headers.get('referer')),
          utmSource: req.nextUrl.searchParams.get('utm_source')?.slice(0, 60) || null,
          utmCampaign: req.nextUrl.searchParams.get('utm_campaign')?.slice(0, 60) || null,
        }),
      ]).catch(() => {});
    }

    const destination = safeCheck.kind === 'internal'
      ? new URL(safeCheck.url, req.url)
      : new URL(safeCheck.url);

    return NextResponse.redirect(destination, 307);
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.redirect(new URL('/links', req.url), 302);
    }
    return new NextResponse('Redirect lookup error.', { status: 500 });
  }
}
