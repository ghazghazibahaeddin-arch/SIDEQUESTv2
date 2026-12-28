import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';
import { decryptSecret } from './crypto-vault.ts';
import { getSessionSigningSecret, readCleanSecretEnv, SecretConfigurationError, stripWrappingQuotes } from './secrets.ts';

export type OAuthProviderId = 'discord' | 'github' | 'twitch';

export const OAUTH_NONCE_COOKIE_NAME = 'sq_oauth_nonce';
export const SESSION_COOKIE_NAME = 'sq_session';

const MAX_CONSUMED_NONCES = 5000;
const NONCE_TTL_MS = 15 * 60 * 1000;

const oauthGlobalStore = globalThis as typeof globalThis & {
  __sqConsumedOAuthNonces?: Map<string, number>;
};

const consumedOAuthNonces = (oauthGlobalStore.__sqConsumedOAuthNonces ??= new Map());

export function hashOAuthNonce(nonce: string): string {
  return crypto.createHash('sha256').update(nonce, 'utf8').digest('hex');
}

export function verifyOAuthNonceMatch(stateNonce: string | undefined, cookieNonce: string | undefined): boolean {
  if (!stateNonce || !cookieNonce) return false;
  const expected = Buffer.from(hashOAuthNonce(stateNonce), 'utf8');
  const actual = Buffer.from(hashOAuthNonce(cookieNonce), 'utf8');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

/**
 * Single-use replay protection for signed OAuth state nonces across Next.js route handlers.
 * Returns true on first consumption, false if empty or already consumed within TTL.
 */
export function consumeOAuthNonceOnce(nonce: string | undefined): boolean {
  const clean = (nonce || '').trim();
  if (!clean) return false;
  const now = Date.now();
  for (const [k, exp] of consumedOAuthNonces.entries()) {
    if (exp <= now) consumedOAuthNonces.delete(k);
  }
  while (consumedOAuthNonces.size >= MAX_CONSUMED_NONCES) {
    const oldest = consumedOAuthNonces.keys().next().value;
    if (!oldest) break;
    consumedOAuthNonces.delete(oldest);
  }
  const key = hashOAuthNonce(clean);
  if (consumedOAuthNonces.has(key)) return false;
  consumedOAuthNonces.set(key, now + NONCE_TTL_MS);
  return true;
}

/**
 * Distributed single-use replay protection backed by public.oauth_nonces when migrated.
 * Falls back to consumeOAuthNonceOnce ONLY if migration 0020 has not yet been applied (42P01)
 * or DATABASE_URL is not configured in local CLI tests. Fails closed on unexpected DB errors.
 */
export async function consumeOAuthNonceOnceDb(nonce: string | undefined): Promise<boolean> {
  const clean = (nonce || '').trim();
  if (!clean) return false;
  const key = hashOAuthNonce(clean);
  try {
    const [{ sql }, { db, isDatabaseConfigured }] = await Promise.all([
      import('drizzle-orm'),
      import('../db/index.ts'),
    ]);
    if (!isDatabaseConfigured()) {
      return consumeOAuthNonceOnce(clean);
    }
    const expiresAt = new Date(Date.now() + NONCE_TTL_MS);
    const res = await db.execute(sql`
      INSERT INTO public.oauth_nonces (nonce_hash, expires_at)
      VALUES (${key}, ${expiresAt})
      ON CONFLICT (nonce_hash) DO NOTHING
      RETURNING nonce_hash
    `);
    // Opportunistic cleanup of expired rows (best-effort)
    void db.execute(sql`DELETE FROM public.oauth_nonces WHERE expires_at < NOW()`).catch(() => {});
    return Boolean(res.rows?.[0]);
  } catch (err) {
    const code =
      (err as { code?: string; cause?: { code?: string } } | null)?.code ||
      (err as { cause?: { code?: string } } | null)?.cause?.code ||
      '';
    if (code === '42P01') {
      return consumeOAuthNonceOnce(clean);
    }
    console.error('OAuth nonce DB consumption failed closed:', code || 'unknown_error');
    return false;
  }
}

export function buildOAuthNonceCookieOptions(isHttps: boolean, maxAge = 600) {
  return {
    httpOnly: true,
    sameSite: (isHttps ? 'none' : 'lax') as 'none' | 'lax',
    secure: isHttps,
    // Intentionally omit Partitioned so top-level OAuth provider redirects read the same jar
    path: '/auth',
    maxAge,
  };
}

export function buildSessionCookieOptions(isHttps: boolean, maxAge = 7 * 24 * 60 * 60) {
  return {
    httpOnly: true,
    sameSite: (isHttps ? 'none' : 'lax') as 'none' | 'lax',
    secure: isHttps,
    ...(isHttps ? { partitioned: true } : {}),
    path: '/',
    maxAge,
  };
}

export function isRequestHttps(req: Pick<NextRequest, 'headers' | 'nextUrl'>): boolean {
  const protoHeader = (req.headers.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  if (protoHeader === 'https') return true;
  if (protoHeader === 'http') return false;
  const origin = resolveRequestOrigin(req);
  return origin.startsWith('https://');
}

export const DEV_APP_URL = 'https://ais-dev-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app';
export const SHARED_APP_URL = 'https://ais-pre-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app';
export const PRODUCTION_APP_URL = 'https://networkofgta.ai.studio';

export interface OAuthStatePayload {
  provider: OAuthProviderId;
  mode: 'signin' | 'connect';
  userId?: number;
  origin: string;
  roles?: string[];
  activeWorkspace?: string;
  displayName?: string;
  handle?: string;
  frameworks?: string[];
  languages?: string[];
  starterWorkspaceName?: string;
  locale?: 'en' | 'ar';
  exp: number;
  nonce: string;
}

export interface SessionCookiePayload {
  uid: string;
  userId: number;
  provider: OAuthProviderId | 'email';
  exp: number;
  jti?: string;
}

const PROVIDER_META: Record<
  OAuthProviderId,
  {
    label: string;
    authUrl: string;
    tokenUrl: string;
    scopes: string[];
    clientIdEnv: string;
    clientSecretEnv: string;
    dataDisclosure: string;
  }
> = {
  discord: {
    label: 'Discord OAuth2',
    authUrl: 'https://discord.com/api/oauth2/authorize',
    tokenUrl: 'https://discord.com/api/oauth2/token',
    scopes: ['identify', 'email', 'guilds'],
    clientIdEnv: 'DISCORD_CLIENT_ID',
    clientSecretEnv: 'DISCORD_CLIENT_SECRET',
    dataDisclosure:
      'Reads your Discord identity, email, and server guild list. Never stores Discord passwords or posts without explicit webhook setup.',
  },
  github: {
    label: 'GitHub OAuth',
    authUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scopes: ['read:user', 'user:email', 'public_repo'],
    clientIdEnv: 'GITHUB_CLIENT_ID',
    clientSecretEnv: 'GITHUB_CLIENT_SECRET',
    dataDisclosure:
      'Reads your GitHub profile and syncs repository releases/issues for resources you link. Never alters code without your action.',
  },
  twitch: {
    label: 'Twitch OAuth',
    authUrl: 'https://id.twitch.tv/oauth2/authorize',
    tokenUrl: 'https://id.twitch.tv/oauth2/token',
    scopes: ['user:read:email'],
    clientIdEnv: 'TWITCH_CLIENT_ID',
    clientSecretEnv: 'TWITCH_CLIENT_SECRET',
    dataDisclosure:
      'Verifies your Twitch creator identity, live stream telemetry, and clips for Creator Hub campaigns & Clip Studio.',
  },
};

export function getProviderMeta(provider: string) {
  if (provider === 'discord' || provider === 'github' || provider === 'twitch') {
    return PROVIDER_META[provider];
  }
  return null;
}

export function getProviderCredentials(provider: OAuthProviderId) {
  const meta = PROVIDER_META[provider];
  const clientId = readCleanSecretEnv(meta.clientIdEnv);
  const clientSecret = readCleanSecretEnv(meta.clientSecretEnv);
  return {
    clientId,
    clientSecret,
    configured: Boolean(clientId && clientSecret),
    missingEnvVars: [
      ...(!clientId ? [meta.clientIdEnv] : []),
      ...(!clientSecret ? [meta.clientSecretEnv] : []),
    ],
  };
}

export function getOAuthRedirectUri(origin: string, provider: OAuthProviderId): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}/auth/${provider}/callback`;
}

export function getProviderCallbackUrls(provider: OAuthProviderId) {
  return {
    development: getOAuthRedirectUri(DEV_APP_URL, provider),
    shared: getOAuthRedirectUri(SHARED_APP_URL, provider),
    production: getOAuthRedirectUri(PRODUCTION_APP_URL, provider),
  };
}

export function getProviderHealthStatus(provider: OAuthProviderId, activeOrigin?: string) {
  const meta = PROVIDER_META[provider];
  const creds = getProviderCredentials(provider);
  const callbackUrls = getProviderCallbackUrls(provider);
  return {
    provider,
    label: meta.label,
    configured: creds.configured,
    missingEnvVars: creds.missingEnvVars,
    scopes: meta.scopes,
    dataDisclosure: meta.dataDisclosure,
    redirectUri: activeOrigin ? getOAuthRedirectUri(activeOrigin, provider) : callbackUrls.development,
    callbackUrls,
  };
}

const CANONICAL_ALLOWED_ORIGINS = new Set<string>([
  PRODUCTION_APP_URL,
  DEV_APP_URL,
  SHARED_APP_URL,
]);

function normalizeCanonicalOrigin(
  rawUrl: string | null | undefined,
  envAppUrl = process.env.APP_URL
): string | null {
  const raw = (rawUrl || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const hostLower = parsed.hostname.toLowerCase();
    if (hostLower === 'networkofgta.ai.studio' || hostLower === 'www.networkofgta.ai.studio') {
      return PRODUCTION_APP_URL;
    }
    if (CANONICAL_ALLOWED_ORIGINS.has(parsed.origin)) {
      return parsed.origin;
    }
    if (
      parsed.protocol === 'http:' &&
      (hostLower === 'localhost' || hostLower === '127.0.0.1')
    ) {
      return parsed.origin;
    }
    for (const configuredEnv of [envAppUrl, process.env.NEXT_PUBLIC_APP_URL]) {
      const cleaned = stripWrappingQuotes(configuredEnv);
      if (cleaned && !/^(my_|placeholder|changeme|example|your[_-])/i.test(cleaned) && /^https?:\/\//i.test(cleaned)) {
        try {
          if (new URL(cleaned).origin === parsed.origin) {
            return parsed.origin;
          }
        } catch {}
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolves the canonical public HTTPS origin behind Cloud Run / reverse proxies,
 * ignoring unset or placeholder "MY_APP_URL" values.
 */
export function resolveRequestOrigin(
  req:
    | Pick<NextRequest, 'headers' | 'nextUrl'>
    | { headers: Headers; nextUrl?: { origin?: string; searchParams?: URLSearchParams } },
  envAppUrl = process.env.APP_URL
): string {
  const clientOriginHint = normalizeCanonicalOrigin(
    req.nextUrl?.searchParams?.get('clientOrigin'),
    envAppUrl
  );
  if (clientOriginHint) {
    return clientOriginHint;
  }

  const originHint = normalizeCanonicalOrigin(req.headers.get('origin'));
  if (originHint === PRODUCTION_APP_URL) {
    return PRODUCTION_APP_URL;
  }

  const refererHint = normalizeCanonicalOrigin(req.headers.get('referer'));
  if (refererHint === PRODUCTION_APP_URL) {
    return PRODUCTION_APP_URL;
  }

  const forwardedHost = (req.headers.get('x-forwarded-host') || '').split(',')[0].trim();
  const hostHeader = (req.headers.get('host') || '').split(',')[0].trim();
  const candidateHeaders = [forwardedHost, hostHeader].filter(Boolean);
  for (const candidateHostHeader of candidateHeaders) {
    if (
      candidateHostHeader.includes('/') ||
      candidateHostHeader.includes('@') ||
      candidateHostHeader.includes('\\')
    ) {
      continue;
    }
    const hostLower = candidateHostHeader.toLowerCase();
    const isLocalHost =
      hostLower.startsWith('localhost') ||
      hostLower.startsWith('127.0.0.1') ||
      hostLower.startsWith('0.0.0.0') ||
      hostLower.startsWith('[::1]');
    try {
      const protocol = isLocalHost ? 'http:' : 'https:';
      const candidate = new URL(`${protocol}//${candidateHostHeader}`);
      if (candidate.username || candidate.password) continue;
      const verified = normalizeCanonicalOrigin(candidate.origin, envAppUrl);
      if (verified) {
        return verified;
      }
    } catch {
      // Ignore malformed host headers
    }
  }

  for (const rawEnv of [envAppUrl, process.env.NEXT_PUBLIC_APP_URL]) {
    const cleanedEnv = stripWrappingQuotes(rawEnv).replace(/\/+$/, '');
    if (
      cleanedEnv &&
      !/^(my_|placeholder|changeme|example|your[_-])/i.test(cleanedEnv) &&
      /^https?:\/\//i.test(cleanedEnv)
    ) {
      try {
        const parsedEnv = new URL(cleanedEnv);
        const envHost = parsedEnv.hostname.toLowerCase();
        if (envHost === 'networkofgta.ai.studio' || envHost === 'www.networkofgta.ai.studio') {
          return PRODUCTION_APP_URL;
        }
        return parsedEnv.origin;
      } catch {
        // Ignore malformed URL env vars
      }
    }
  }

  const nextUrlVerified = normalizeCanonicalOrigin(req.nextUrl?.origin, envAppUrl);
  return (nextUrlVerified || DEV_APP_URL).replace(/\/+$/, '');
}

function signString(data: string): string {
  return crypto.createHmac('sha256', getSessionSigningSecret()).update(data).digest('base64url');
}

export function encodeSignedState(payload: OAuthStatePayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = signString(body);
  return `${body}.${sig}`;
}

export function decodeSignedState(token: string): OAuthStatePayload | null {
  try {
    if (typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    if (!body || !sig) return null;
    const expected = signString(body);
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const payload = parsed as OAuthStatePayload;
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch (err) {
    if (err instanceof SecretConfigurationError) {
      console.error('OAuth state verification failed due to missing SESSION_SECRET configuration.');
    }
    return null;
  }
}

export function encodeSessionCookie(payload: SessionCookiePayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = signString(`session:${body}`);
  return `${body}.${sig}`;
}

export function decodeSessionCookie(token: string): SessionCookiePayload | null {
  try {
    if (typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    if (!body || !sig) return null;
    const expected = signString(`session:${body}`);
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const payload = parsed as SessionCookiePayload;
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch (err) {
    if (err instanceof SecretConfigurationError) {
      console.error('Session cookie verification failed due to missing SESSION_SECRET configuration.');
    }
    return null;
  }
}

export function buildOAuthAuthorizeUrl(params: {
  provider: OAuthProviderId;
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const meta = PROVIDER_META[params.provider];
  const url = new URL(meta.authUrl);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', meta.scopes.join(' '));
  url.searchParams.set('state', params.state);
  if (params.provider === 'discord') {
    url.searchParams.set('prompt', 'consent');
  }
  return url.toString();
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderOAuthCallbackHtml(payload: {
  ok: boolean;
  provider: string;
  mode: string;
  sessionToken?: string;
  accessToken?: string;
  refreshToken?: string;
  error?: string;
  targetOrigin?: string;
}): string {
  const { targetOrigin, ...wirePayload } = payload;
  let safeTargetOrigin: string | null = null;
  if (targetOrigin) {
    try {
      const parsed = new URL(targetOrigin);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        safeTargetOrigin = parsed.origin;
      }
    } catch {
      safeTargetOrigin = null;
    }
  }
  const safeJson = JSON.stringify(wirePayload).replace(/</g, '\\u003c');
  const targetOriginExpr = safeTargetOrigin ? JSON.stringify(safeTargetOrigin) : 'window.location.origin';
  const messageText = wirePayload.ok
    ? 'Returning to SIDEQUEST NETWORK...'
    : escapeHtml(wirePayload.error || 'OAuth authorization failed.');
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><title>SIDEQUEST OAuth Callback</title></head>
<body style="font-family:system-ui,sans-serif;background:#0B0F17;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
  <div style="text-align:center;max-width:440px;padding:24px;">
    <h2 style="margin:0 0 8px 0;">${wirePayload.ok ? 'Authentication Complete' : 'OAuth Error'}</h2>
    <p style="font-size:13px;color:#94a3b8;margin-bottom:16px;">${messageText}</p>
    <a id="sq-return-link" href="/" style="display:none;padding:8px 16px;border-radius:8px;background:#2563eb;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;">Return to SIDEQUEST NETWORK</a>
    <script>
      var msg = { type: 'OAUTH_AUTH_RESULT', payload: ${safeJson} };
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          var bc = new BroadcastChannel('sidequest_oauth_result');
          bc.postMessage(msg);
          bc.close();
        }
      } catch (e) {}
      try {
        if (window.opener) {
          var targetOrigin = ${targetOriginExpr};
          window.opener.postMessage(msg, targetOrigin);
        }
      } catch (e) {}
      setTimeout(function() { window.close(); }, ${wirePayload.ok ? '350' : '2500'});
      setTimeout(function() {
        var el = document.getElementById('sq-return-link');
        if (el) el.style.display = 'inline-block';
      }, ${wirePayload.ok ? '900' : '2800'});
    </script>
  </div>
</body>
</html>`;
}

export async function revokeOAuthProviderToken(
  provider: OAuthProviderId,
  encryptedOrPlainToken: string | null | undefined,
  isEncrypted = true
): Promise<{ ok: boolean; skipped?: boolean; status?: number; error?: string }> {
  const raw = String(encryptedOrPlainToken || '').trim();
  if (!raw) return { ok: true, skipped: true };

  let plainToken = raw;
  if (isEncrypted) {
    try {
      plainToken = decryptSecret(raw);
    } catch {
      plainToken = '';
    }
  }
  if (!plainToken) return { ok: true, skipped: true };

  const creds = getProviderCredentials(provider);
  if (!creds.configured) {
    return { ok: false, error: `${provider} credentials not configured for provider revocation.` };
  }

  try {
    if (provider === 'discord') {
      const res = await fetch('https://discord.com/api/oauth2/token/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: AbortSignal.timeout(6000),
        body: new URLSearchParams({
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          token: plainToken,
        }),
      });
      return { ok: res.ok, status: res.status };
    }

    if (provider === 'twitch') {
      const res = await fetch('https://id.twitch.tv/oauth2/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: AbortSignal.timeout(6000),
        body: new URLSearchParams({
          client_id: creds.clientId,
          token: plainToken,
        }),
      });
      return { ok: res.ok, status: res.status };
    }

    if (provider === 'github') {
      const basic = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString('base64');
      const res = await fetch(`https://api.github.com/applications/${creds.clientId}/grant`, {
        method: 'DELETE',
        headers: {
          Authorization: `Basic ${basic}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'User-Agent': 'SIDEQUEST-NETWORK',
        },
        signal: AbortSignal.timeout(6000),
        body: JSON.stringify({ access_token: plainToken }),
      });
      return { ok: res.ok || res.status === 204 || res.status === 404, status: res.status };
    }

    return { ok: true, skipped: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error revoking provider token',
    };
  }
}

