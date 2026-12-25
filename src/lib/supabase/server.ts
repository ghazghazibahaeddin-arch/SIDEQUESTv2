import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { createClient, type SupabaseClient, type User as SupabaseUser } from '@supabase/supabase-js';
import { getSupabasePublicConfig, isCleanSupabaseKey } from './config.ts';

export class SupabaseConfigurationError extends Error {
  public readonly missingEnvVars: string[];
  public readonly statusCode = 503;

  constructor(missingEnvVars: string[], message?: string) {
    super(
      message ||
        `Supabase is not configured. Missing environment variables: ${missingEnvVars.join(', ')}`
    );
    this.name = 'SupabaseConfigurationError';
    this.missingEnvVars = missingEnvVars;
  }
}

export function getSupabaseServerConfig() {
  const pub = getSupabasePublicConfig();
  const secretKey = isCleanSupabaseKey(process.env.SUPABASE_SECRET_KEY);
  const missingEnvVars = [
    ...pub.missingEnvVars,
    ...(!secretKey ? ['SUPABASE_SECRET_KEY'] : []),
  ];
  return {
    ...pub,
    secretKey,
    adminConfigured: Boolean(pub.url && secretKey),
    missingEnvVars,
  };
}

export async function createSupabaseServerClient(): Promise<SupabaseClient | null> {
  const { url, publishableKey, configured } = getSupabasePublicConfig();
  if (!configured) {
    return null;
  }

  const { cookies, headers } = await import('next/headers');
  const cookieStore = await cookies();
  let isHttps = false;
  try {
    const hdrs = await headers();
    const proto = hdrs.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() || '';
    const forwardedHost = (hdrs.get('x-forwarded-host') || hdrs.get('host') || '').toLowerCase();
    isHttps =
      proto === 'https' ||
      (Boolean(forwardedHost) &&
        !forwardedHost.startsWith('localhost') &&
        !forwardedHost.startsWith('127.0.0.1') &&
        !forwardedHost.startsWith('0.0.0.0'));
  } catch {
    isHttps = process.env.NODE_ENV === 'production';
  }
  return createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            const isPkceVerifier = name.includes('code-verifier');
            cookieStore.set(name, value, {
              ...options,
              sameSite: isHttps ? 'none' : (options?.sameSite ?? 'lax'),
              secure: isHttps,
              ...(isHttps && !isPkceVerifier ? { partitioned: true } : {}),
            });
          }
        } catch {
          // Called inside a Server Component render where cookie mutation isn't permitted;
          // middleware.ts refreshes session cookies on requests cleanly.
        }
      },
    },
  });
}

export function createSupabaseAdminClient(): SupabaseClient | null {
  const { url, secretKey, adminConfigured } = getSupabaseServerConfig();
  if (!adminConfigured) {
    return null;
  }
  return createClient(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export async function verifySupabaseAccessToken(jwt: string): Promise<SupabaseUser | null> {
  const cleanJwt = (jwt || '').trim();
  if (!cleanJwt || cleanJwt.length < 20) return null;

  const admin = createSupabaseAdminClient();
  if (admin) {
    try {
      const { data, error } = await admin.auth.getUser(cleanJwt);
      if (!error && data?.user) return data.user;
    } catch {
      return null;
    }
  }

  const { url, publishableKey, configured } = getSupabasePublicConfig();
  if (!configured) return null;

  try {
    const verifier = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data, error } = await verifier.auth.getUser(cleanJwt);
    if (!error && data?.user) return data.user;
  } catch {
    return null;
  }
  return null;
}
