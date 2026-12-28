import { NextRequest, NextResponse } from 'next/server';
import { db, isDatabaseConfigured } from '@/src/db/index.ts';
import { integrations, youtubeConnections } from '@/src/db/schema.ts';
import { recordAuditLog } from '@/src/lib/auth.ts';
import { encryptSecret } from '@/src/lib/crypto-vault.ts';
import {
  buildOAuthNonceCookieOptions,
  consumeOAuthNonceOnceDb,
  OAUTH_NONCE_COOKIE_NAME,
  renderOAuthCallbackHtml,
  verifyOAuthNonceMatch,
} from '@/src/lib/oauth.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import {
  decodeYoutubeState,
  fetchMyYoutubeChannel,
  getYoutubeCredentials,
  YOUTUBE_READONLY_SCOPE,
} from '@/src/lib/youtube.ts';
import {
  getIntegrationEncryptionSecret,
  getSecretConfigurationStatus,
  isStrictRuntime,
  SecretConfigurationError,
} from '@/src/lib/secrets.ts';
import { and, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

function htmlResp(payload: { ok: boolean; error?: string; targetOrigin?: string }) {
  return new NextResponse(
    renderOAuthCallbackHtml({
      ok: payload.ok,
      provider: 'youtube',
      mode: 'connect',
      error: payload.error,
      targetOrigin: payload.targetOrigin,
    }),
    {
      status: payload.ok ? 200 : 400,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    }
  );
}

export async function GET(req: NextRequest) {
  const errorParam = req.nextUrl.searchParams.get('error');
  const code = req.nextUrl.searchParams.get('code');
  const rawState = req.nextUrl.searchParams.get('state') || '';

  const isCallbackHttps =
    req.nextUrl.protocol === 'https:' ||
    (req.headers.get('x-forwarded-proto') || '').split(',')[0].trim() === 'https';
  const clearNonceCookie = (resp: NextResponse) => {
    resp.cookies.set(OAUTH_NONCE_COOKIE_NAME, '', buildOAuthNonceCookieOptions(isCallbackHttps, 0));
    return resp;
  };

  if (errorParam) {
    return clearNonceCookie(htmlResp({ ok: false, error: `Google OAuth denied: ${errorParam}` }));
  }
  if (!code || !rawState) {
    return clearNonceCookie(
      htmlResp({ ok: false, error: 'Missing Google OAuth authorization code or state.' })
    );
  }

  if (isStrictRuntime() && !getSecretConfigurationStatus().sessionSecretConfigured) {
    return clearNonceCookie(
      htmlResp({
        ok: false,
        error: 'Server is missing SESSION_SECRET (>= 32 characters). Configure SESSION_SECRET in environment secrets.',
      })
    );
  }

  const state = decodeYoutubeState(rawState);
  if (!state || !state.userId) {
    return clearNonceCookie(
      htmlResp({ ok: false, error: 'Invalid or expired YouTube OAuth state token.' })
    );
  }

  const cookieNonce = req.cookies.get(OAUTH_NONCE_COOKIE_NAME)?.value;
  if (!cookieNonce || !verifyOAuthNonceMatch(state.nonce, cookieNonce)) {
    return clearNonceCookie(
      htmlResp({
        ok: false,
        error: 'YouTube OAuth browser session verification failed (missing or mismatched state nonce cookie). Please retry.',
        targetOrigin: state.origin,
      })
    );
  }
  if (!(await consumeOAuthNonceOnceDb(state.nonce))) {
    return clearNonceCookie(
      htmlResp({
        ok: false,
        error: 'This YouTube OAuth authorization response has already been used or expired. Please retry.',
        targetOrigin: state.origin,
      })
    );
  }

  const creds = getYoutubeCredentials();
  if (!creds.oauthConfigured) {
    return clearNonceCookie(
      htmlResp({
        ok: false,
        error: 'YouTube OAuth server credentials are not configured.',
        targetOrigin: state.origin,
      })
    );
  }

  try {
    if (!isDatabaseConfigured()) {
      return clearNonceCookie(
        htmlResp({
          ok: false,
          error: 'Supabase PostgreSQL (DATABASE_URL) is not configured in environment Secrets.',
          targetOrigin: state.origin,
        })
      );
    }
    getIntegrationEncryptionSecret();
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        code,
        redirect_uri: state.redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    const tokenJson = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenJson.access_token) {
      throw new Error(tokenJson.error_description || tokenJson.error || 'Google token exchange failed');
    }

    const accessToken = String(tokenJson.access_token);
    const refreshToken = tokenJson.refresh_token ? String(tokenJson.refresh_token) : null;
    const expiresInSec = typeof tokenJson.expires_in === 'number' ? tokenJson.expires_in : 3600;
    const tokenExpiresAt = new Date(Date.now() + expiresInSec * 1000);
    const grantedScopes = String(tokenJson.scope || YOUTUBE_READONLY_SCOPE)
      .split(/\s+/)
      .filter(Boolean);

    const channel = await fetchMyYoutubeChannel(accessToken);

    const existing = await db
      .select()
      .from(youtubeConnections)
      .where(and(eq(youtubeConnections.userId, state.userId), eq(youtubeConnections.channelId, channel.channelId)))
      .limit(1);

    const encryptedAccessToken = encryptSecret(accessToken);
    const encryptedRefreshToken = refreshToken ? encryptSecret(refreshToken) : null;

    if (existing.length > 0) {
      await db
        .update(youtubeConnections)
        .set({
          channelTitle: channel.channelTitle,
          channelCustomUrl: channel.channelCustomUrl,
          thumbnailUrl: channel.thumbnailUrl,
          subscriberCount: channel.subscriberCount,
          videoCount: channel.videoCount,
          uploadsPlaylistId: channel.uploadsPlaylistId,
          encryptedAccessToken,
          encryptedRefreshToken: encryptedRefreshToken || existing[0].encryptedRefreshToken,
          tokenExpiresAt,
          grantedScopes,
          status: 'connected',
          lastSyncAt: new Date(),
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(youtubeConnections.id, existing[0].id));
    } else {
      await db.insert(youtubeConnections).values({
        userId: state.userId,
        channelId: channel.channelId,
        channelTitle: channel.channelTitle,
        channelCustomUrl: channel.channelCustomUrl,
        thumbnailUrl: channel.thumbnailUrl,
        subscriberCount: channel.subscriberCount,
        videoCount: channel.videoCount,
        uploadsPlaylistId: channel.uploadsPlaylistId,
        encryptedAccessToken,
        encryptedRefreshToken,
        tokenExpiresAt,
        grantedScopes,
        status: 'connected',
        lastSyncAt: new Date(),
      });
    }

    const existingInt = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.userId, state.userId), eq(integrations.provider, 'YouTube OAuth')))
      .limit(1);

    if (existingInt.length > 0) {
      await db
        .update(integrations)
        .set({
          status: 'connected',
          providerAccountId: channel.channelId,
          providerUsername: channel.channelTitle,
          scopes: grantedScopes,
          config: { channelId: channel.channelId, videoCount: String(channel.videoCount) },
          lastSyncAt: new Date(),
          lastError: null,
        })
        .where(eq(integrations.id, existingInt[0].id));
    } else {
      await db.insert(integrations).values({
        userId: state.userId,
        provider: 'YouTube OAuth',
        status: 'connected',
        providerAccountId: channel.channelId,
        providerUsername: channel.channelTitle,
        scopes: grantedScopes,
        config: { channelId: channel.channelId, videoCount: String(channel.videoCount) },
        lastSyncAt: new Date(),
        dataDisclosure:
          'Least-privilege youtube.readonly scope. Reads your YouTube channel metadata and uploads; refresh tokens are AES-256-GCM encrypted.',
      });
    }

    await recordAuditLog({
      actorUserId: state.userId,
      action: 'YOUTUBE_OAUTH_CONNECTED',
      targetType: 'integration',
      targetId: channel.channelId,
      metadata: { channelTitle: channel.channelTitle },
    });

    return clearNonceCookie(htmlResp({ ok: true, targetOrigin: state.origin }));
  } catch (err) {
    logRouteError('YouTube callback GET failed', err);
    return clearNonceCookie(
      htmlResp({
        ok: false,
        error:
          err instanceof SecretConfigurationError
            ? `${err.message} Configure ${err.secretName} in environment secrets.`
            : err instanceof Error
            ? err.message
            : 'YouTube OAuth exchange failed',
        targetOrigin: state.origin,
      })
    );
  }
}
