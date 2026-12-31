import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { getSupabasePublicConfig } from './src/lib/supabase/config';

const CSRF_EXEMPT_PREFIXES = [
  '/api/billing/webhook/',
  '/api/integrations/github/webhook',
  '/api/integrations/twitch/eventsub',
];

function isCrossOriginMutation(request: NextRequest): boolean {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  const pathname = request.nextUrl.pathname;
  if (!pathname.startsWith('/api/')) return false;
  if (CSRF_EXEMPT_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return false;
  // Signed Blender upload grant strictly ignores session cookies on the route handler.
  if (
    pathname === '/api/integrations/blender/upload' &&
    Boolean(request.nextUrl.searchParams.get('token')?.trim())
  ) {
    return false;
  }
  // Exempt explicit non-cookie Bearer/API-key callers; route auth refuses cookie fallback when present.
  const authHeader = request.headers.get('authorization') || '';
  if (
    authHeader.startsWith('Bearer sq_') ||
    request.headers.get('x-sidequest-key') ||
    request.headers.get('x-sidequest-license-token')
  ) {
    return false;
  }
  const hasCookie = Boolean(request.headers.get('cookie'));
  if (!hasCookie) return false;
  const origin = request.headers.get('origin');
  if (!origin) return false;
  const expectedHost = (
    request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    request.headers.get('host') ||
    ''
  ).toLowerCase();
  if (!expectedHost) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    return originHost !== expectedHost;
  } catch {
    return true;
  }
}

export async function middleware(request: NextRequest) {
  if (isCrossOriginMutation(request)) {
    return NextResponse.json(
      { error: 'Cross-origin state-changing request rejected (CSRF guard).' },
      { status: 403 }
    );
  }

  const { url, publishableKey, configured } = getSupabasePublicConfig();
  let response = NextResponse.next({ request });

  if (!configured) {
    return response;
  }

  // Skip Supabase Auth roundtrips on anonymous requests (e.g., health probes and initial pre-warming).
  const hasSupabaseCookie = request.cookies.getAll().some((c) => c.name.startsWith('sb-'));
  if (!hasSupabaseCookie) {
    return response;
  }

  const proto =
    request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() ||
    request.nextUrl.protocol.replace(':', '').toLowerCase();
  const isHttps = proto === 'https';

  try {
    const supabase = createServerClient(url, publishableKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            const isPkceVerifier = name.includes('code-verifier');
            response.cookies.set(name, value, {
              ...options,
              sameSite: isHttps ? 'none' : (options?.sameSite ?? 'lax'),
              secure: isHttps,
              ...(isHttps && !isPkceVerifier ? { partitioned: true } : {}),
            });
          }
        },
      },
    });

    // Refresh expired Supabase session cookies transparently when present
    await supabase.auth.getUser();
  } catch {
    // Fail safely without breaking navigation when Supabase auth service is unreachable
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
