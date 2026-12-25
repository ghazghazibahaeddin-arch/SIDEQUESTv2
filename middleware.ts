import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { getSupabasePublicConfig } from './src/lib/supabase/config';

export async function middleware(request: NextRequest) {
  const { url, publishableKey, configured } = getSupabasePublicConfig();
  let response = NextResponse.next({ request });

  if (!configured) {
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
