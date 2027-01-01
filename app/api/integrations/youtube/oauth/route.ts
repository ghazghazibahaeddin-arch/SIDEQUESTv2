import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { db, isDatabaseConfigured } from '@/src/db/index.ts';
import { integrations, youtubeConnections } from '@/src/db/schema.ts';
import { verifyBearerUser, recordAuditLog } from '@/src/lib/auth.ts';
import { isModeratorRole } from '@/src/lib/rbac.ts';
import {
  buildOAuthNonceCookieOptions,
  OAUTH_NONCE_COOKIE_NAME,
} from '@/src/lib/oauth.ts';
import {
  buildYoutubeAuthorizeUrl,
  encodeYoutubeState,
  getYoutubeCredentials,
  resolveYoutubeRedirectUri,
  revokeGoogleToken,
  YOUTUBE_READONLY_AUTHORIZED_OPS,
  YOUTUBE_READONLY_EXCLUDED_OPS,
  YOUTUBE_READONLY_SCOPE,
} from '@/src/lib/youtube.ts';
import {
  getIntegrationEncryptionSecret,
  getSecretConfigurationStatus,
  getSessionSigningSecret,
  SecretConfigurationError,
} from '@/src/lib/secrets.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { and, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const rlGet = await checkEndpointRateLimit({
    operation: 'youtube_oauth_get',
    ip: extractClientIp(req),
    maxRequests: 60,
    ipMaxRequests: 60,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rlGet.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: rateLimitHeaders(rlGet) });
  }
  const creds = getYoutubeCredentials();
  const { origin, redirectUri } = resolveYoutubeRedirectUri(req);
  const action = req.nextUrl.searchParams.get('action') || '';

  const secretStatus = getSecretConfigurationStatus();
  const missingSecrets = [
    ...(!secretStatus.sessionSecretConfigured ? ['SESSION_SECRET'] : []),
    ...(!secretStatus.integrationEncryptionKeyConfigured ? ['INTEGRATION_ENCRYPTION_KEY'] : []),
  ];

  const caller = await verifyBearerUser(req);
  const isAdminCaller = Boolean(caller && isModeratorRole(caller.roles));

  if (action !== 'authorize') {
    if (!caller) {
      return NextResponse.json({
        ok: true,
        oauthConfigured: creds.oauthConfigured,
        scopes: [YOUTUBE_READONLY_SCOPE],
      });
    }
    return NextResponse.json({
      ok: true,
      oauthConfigured: creds.oauthConfigured,
      apiKeyConfigured: creds.apiKeyConfigured,
      secretsConfigured: missingSecrets.length === 0,
      ...(isAdminCaller
        ? {
            strictSecretsRequired: secretStatus.strict,
            missingSecrets,
            missingEnvVars: creds.missingEnvVars,
          }
        : {}),
      redirectUri,
      callbackUrls: creds.callbackUrls,
      scopes: [YOUTUBE_READONLY_SCOPE],
      authorizedOperations: YOUTUBE_READONLY_AUTHORIZED_OPS,
      excludedOperations: YOUTUBE_READONLY_EXCLUDED_OPS,
      defaultTranscriptMethod: 'creator_uploaded_srt_vtt',
    });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        ok: false,
        oauthConfigured: false,
        missingEnvVars: ['DATABASE_URL'],
        callbackUrls: creds.callbackUrls,
        error: 'Supabase PostgreSQL (DATABASE_URL) is not configured in environment Secrets.',
      },
      { status: 503 }
    );
  }

  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Sign in first before connecting YouTube.' }, { status: 401 });
  }

  if (!creds.oauthConfigured) {
    return NextResponse.json(
      {
        ok: false,
        oauthConfigured: false,
        ...(isAdminCaller
          ? {
              missingEnvVars: creds.missingEnvVars,
              callbackUrls: creds.callbackUrls,
              error: `YouTube OAuth requires ${creds.missingEnvVars.join(' & ')} in environment secrets.`,
            }
          : {
              error: 'YouTube connection is temporarily unavailable.',
            }),
      },
      { status: 400 }
    );
  }

  const missingSecretNames: string[] = [];
  let firstSecretErr: SecretConfigurationError | null = null;
  for (const checkFn of [getSessionSigningSecret, getIntegrationEncryptionSecret]) {
    try {
      checkFn();
    } catch (err) {
      if (err instanceof SecretConfigurationError) {
        if (!firstSecretErr) firstSecretErr = err;
        if (!missingSecretNames.includes(err.secretName)) {
          missingSecretNames.push(err.secretName);
        }
      } else {
        throw err;
      }
    }
  }
  if (missingSecretNames.length > 0) {
    console.error('YouTube OAuth state signing unavailable:', firstSecretErr?.message || missingSecretNames.join(', '));
    return NextResponse.json(
      {
        ok: false,
        oauthConfigured: false,
        ...(isAdminCaller
          ? {
              missingEnvVars: missingSecretNames,
              callbackUrls: creds.callbackUrls,
              error: `${firstSecretErr?.message || 'YouTube OAuth signing/encryption secrets are not configured.'} Configure ${missingSecretNames.join(' & ')} in environment secrets.`,
            }
          : {
              error: 'YouTube connection is temporarily unavailable.',
            }),
      },
      { status: 503 }
    );
  }

  const nonce = crypto.randomBytes(32).toString('hex');
  let state: string;
  try {
    state = encodeYoutubeState({
      userId: user.id,
      origin,
      redirectUri,
      exp: Date.now() + 10 * 60 * 1000,
      nonce,
    });
  } catch (err) {
    console.error('YouTube OAuth state signing unavailable:', err);
    if (err instanceof SecretConfigurationError) {
      return NextResponse.json(
        {
          ok: false,
          oauthConfigured: false,
          missingEnvVars: [err.secretName],
          callbackUrls: creds.callbackUrls,
          error: `${err.message} Configure ${err.secretName} in environment secrets.`,
        },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { ok: false, error: 'YouTube OAuth signing secret is not configured on this environment.' },
      { status: 503 }
    );
  }

  const url = buildYoutubeAuthorizeUrl({
    clientId: creds.clientId,
    redirectUri,
    state,
  });

  const response = NextResponse.json({
    ok: true,
    oauthConfigured: true,
    redirectUri,
    callbackUrls: creds.callbackUrls,
    url,
  });
  response.cookies.set(
    OAUTH_NONCE_COOKIE_NAME,
    nonce,
    buildOAuthNonceCookieOptions(origin.startsWith('https://'), 600)
  );
  return response;
}

export async function DELETE(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlDel = await checkEndpointRateLimit({
    operation: 'youtube_oauth_delete',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 20,
    ipMaxRequests: 40,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rlDel.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: rateLimitHeaders(rlDel) });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  const connectionIdParam = req.nextUrl.searchParams.get('connectionId');
  const confirmAll = req.nextUrl.searchParams.get('confirmAll') === 'true';
  const connectionId =
    connectionIdParam && /^\d+$/.test(connectionIdParam) ? Number(connectionIdParam) : null;
  if (connectionIdParam && (!connectionId || connectionId <= 0)) {
    return NextResponse.json({ error: 'Invalid connectionId parameter.' }, { status: 400 });
  }

  const allUserRows = await db
    .select()
    .from(youtubeConnections)
    .where(eq(youtubeConnections.userId, user.id));
  const activeRows = allUserRows.filter((r) => r.status !== 'disconnected');

  if (!connectionId && activeRows.length > 1 && !confirmAll) {
    return NextResponse.json(
      {
        error: 'Multiple YouTube channels are connected. Pass ?connectionId=<id> to disconnect one channel, or ?confirmAll=true to disconnect all.',
        code: 'CONFIRM_DISCONNECT_ALL_REQUIRED',
        activeCount: activeRows.length,
      },
      { status: 400 }
    );
  }

  const targetRows = connectionId
    ? allUserRows.filter((r) => r.id === connectionId)
    : allUserRows;

  if (connectionId && targetRows.length === 0) {
    return NextResponse.json({ error: 'YouTube connection not found.' }, { status: 404 });
  }

  for (const r of targetRows) {
    await revokeGoogleToken(r.encryptedRefreshToken || r.encryptedAccessToken);
  }

  const targetWhere = connectionId
    ? and(eq(youtubeConnections.id, connectionId), eq(youtubeConnections.userId, user.id))
    : eq(youtubeConnections.userId, user.id);

  await db
    .update(youtubeConnections)
    .set({
      status: 'disconnected',
      encryptedAccessToken: '',
      encryptedRefreshToken: null,
      lastError: null,
      updatedAt: new Date(),
    })
    .where(targetWhere);

  const remainingActive = activeRows.filter((r) => !targetRows.some((t) => t.id === r.id));
  if (remainingActive.length === 0) {
    await db
      .update(integrations)
      .set({ status: 'disconnected', accessToken: null, refreshToken: null, lastError: null })
      .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'YouTube OAuth')));
  }

  await recordAuditLog({
    actorUserId: user.id,
    action: 'YOUTUBE_DISCONNECTED',
    targetType: 'integration',
    targetId: connectionId ? `youtube:${connectionId}` : 'youtube:all',
  });

  return NextResponse.json({
    ok: true,
    disconnected: true,
    disconnectedConnectionId: connectionId,
    remainingActiveChannels: remainingActive.length,
  });
}
