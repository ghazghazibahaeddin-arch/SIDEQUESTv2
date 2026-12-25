import { NextRequest, NextResponse } from 'next/server';
import { renderOAuthCallbackHtml, resolveRequestOrigin } from '@/src/lib/oauth.ts';

export const dynamic = 'force-dynamic';

/**
 * Google Sign-In has been intentionally removed.
 * Users sign in with Email/Password, GitHub, Discord, or Twitch.
 * (YouTube channel linking uses its own separate `/auth/youtube` OAuth flow.)
 */
export async function GET(req: NextRequest) {
  const origin = resolveRequestOrigin(req);
  const message = 'Google Sign-In has been removed. Please sign in with Email, GitHub, Discord, or Twitch.';
  if (req.nextUrl.searchParams.get('popup') === '1') {
    return new NextResponse(
      renderOAuthCallbackHtml({
        ok: false,
        provider: 'google',
        mode: 'signin',
        error: message,
        targetOrigin: origin,
      }),
      { status: 410, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
  return NextResponse.json({ ok: false, error: message }, { status: 410 });
}
