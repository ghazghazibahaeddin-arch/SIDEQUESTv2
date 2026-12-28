import { NextRequest, NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { validateSafeRedirectUrl } from '@/src/lib/smart-links.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/security/index.ts';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const rl = await checkEndpointRateLimit({
    operation: 'smart_links_qr',
    ip: extractClientIp(req),
    maxRequests: 60,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded.' },
      { status: rl.backend === 'unavailable' ? 503 : 429, headers: rateLimitHeaders(rl) }
    );
  }

  const raw = req.nextUrl.searchParams.get('url') || '';
  const check = validateSafeRedirectUrl(raw);
  if (!check.ok || !check.url) {
    return NextResponse.json(
      { error: check.reason || 'QR generation blocked: only safe allowlisted URLs without tokens are allowed.' },
      { status: 400 }
    );
  }
  const fullUrl = check.kind === 'internal'
    ? new URL(check.url, req.nextUrl.origin).toString()
    : check.url;

  try {
    const svg = await QRCode.toString(fullUrl, {
      type: 'svg',
      width: 280,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0B0F17', light: '#FFFFFF' },
    });
    return new NextResponse(svg, {
      status: 200,
      headers: {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  } catch {
    return NextResponse.json({ error: 'Failed to generate QR code SVG.' }, { status: 500 });
  }
}
