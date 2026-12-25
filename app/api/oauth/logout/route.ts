import { NextRequest, NextResponse } from 'next/server';
import { revokeSessionFromRequest } from '@/src/lib/auth.ts';
import {
  buildSessionCookieOptions,
  isRequestHttps,
  SESSION_COOKIE_NAME,
} from '@/src/lib/oauth.ts';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  await revokeSessionFromRequest(req);
  const isHttps = isRequestHttps(req);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE_NAME, '', buildSessionCookieOptions(isHttps, 0));
  return res;
}
