import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  communities,
  communityMembers,
  fivemServerKeys,
  integrations,
  organizationMembers,
  organizations,
  servers,
  users,
} from '@/src/db/schema.ts';
import { getOrCreateUserFromToken, recordAuditLog } from '@/src/lib/auth.ts';
import {
  buildOAuthNonceCookieOptions,
  buildSessionCookieOptions,
  consumeOAuthNonceOnceDb,
  decodeSignedState,
  encodeSessionCookie,
  getOAuthRedirectUri,
  getProviderCredentials,
  getProviderMeta,
  OAUTH_NONCE_COOKIE_NAME,
  renderOAuthCallbackHtml,
  SESSION_COOKIE_NAME,
  verifyOAuthNonceMatch,
  type OAuthProviderId,
} from '@/src/lib/oauth.ts';
import { encryptSecret, generatePrefixedSecret } from '@/src/lib/crypto-vault.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { canManageDiscordGuild } from '@/src/lib/integration-utils.ts';
import {
  getIntegrationEncryptionSecret,
  getSecretConfigurationStatus,
  isStrictRuntime,
  SecretConfigurationError,
} from '@/src/lib/secrets.ts';
import { and, eq, ne } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

function popupResultHtml(payload: {
  ok: boolean;
  provider: string;
  mode: string;
  sessionToken?: string;
  error?: string;
  targetOrigin?: string;
}) {
  return new NextResponse(renderOAuthCallbackHtml(payload), {
    status: payload.ok ? 200 : 400,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

async function exchangeCodeForProfile(params: {
  provider: OAuthProviderId;
  code: string;
  redirectUri: string;
}): Promise<{
  providerAccountId: string;
  username: string;
  displayName: string;
  email: string;
  accessToken: string;
  refreshToken: string | null;
  expiresInSec: number | null;
  extraConfig: Record<string, string>;
}> {
  const meta = getProviderMeta(params.provider)!;
  const creds = getProviderCredentials(params.provider);
  if (!creds.configured) {
    throw new Error(`${meta.label} credentials are not configured.`);
  }

  let accessToken = '';
  let refreshToken: string | null = null;
  let expiresInSec: number | null = null;

  if (params.provider === 'discord') {
    const tokenRes = await fetch(meta.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        grant_type: 'authorization_code',
        code: params.code,
        redirect_uri: params.redirectUri,
      }),
    });
    const tokenJson = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenJson.access_token) {
      throw new Error(tokenJson.error_description || tokenJson.error || 'Discord token exchange failed');
    }
    accessToken = String(tokenJson.access_token);
    refreshToken = tokenJson.refresh_token ? String(tokenJson.refresh_token) : null;
    expiresInSec = typeof tokenJson.expires_in === 'number' ? tokenJson.expires_in : null;

    const meRes = await fetch('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10000),
    });
    const me = await meRes.json().catch(() => ({}));
    if (!meRes.ok || !me.id) {
      throw new Error('Failed to fetch Discord user profile');
    }
    const guildsRes = await fetch('https://discord.com/api/users/@me/guilds', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10000),
    });
    const guilds = guildsRes.ok ? await guildsRes.json().catch(() => []) : [];
    const guildList = Array.isArray(guilds)
      ? (guilds as { name?: string; owner?: boolean; permissions?: string }[])
      : [];
    const manageableCount = guildList.filter((g) => canManageDiscordGuild(g)).length;
    return {
      providerAccountId: String(me.id),
      username: String(me.username),
      displayName: String(me.global_name || me.username),
      email: me.email ? String(me.email) : `discord_${me.id}@oauth.sidequest.local`,
      accessToken,
      refreshToken,
      expiresInSec,
      extraConfig: {
        guildCount: String(guildList.length),
        manageableGuildCount: String(manageableCount),
        target: guildList[0]?.name ? String(guildList[0].name) : String(me.username),
      },
    };
  }

  if (params.provider === 'github') {
    const tokenRes = await fetch(meta.tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        code: params.code,
        redirect_uri: params.redirectUri,
      }),
    });
    const tokenJson = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenJson.access_token) {
      throw new Error(tokenJson.error_description || tokenJson.error || 'GitHub token exchange failed');
    }
    accessToken = String(tokenJson.access_token);
    refreshToken = tokenJson.refresh_token ? String(tokenJson.refresh_token) : null;
    expiresInSec = typeof tokenJson.expires_in === 'number' ? tokenJson.expires_in : null;

    const meRes = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'SIDEQUEST-NETWORK',
      },
      signal: AbortSignal.timeout(10000),
    });
    const me = await meRes.json().catch(() => ({}));
    if (!meRes.ok || !me.id) {
      throw new Error('Failed to fetch GitHub user profile');
    }

    let email = me.email ? String(me.email) : '';
    if (!email) {
      const emailsRes = await fetch('https://api.github.com/user/emails', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'SIDEQUEST-NETWORK',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (emailsRes.ok) {
        const list = (await emailsRes.json().catch(() => [])) as { email: string; primary: boolean }[];
        email = list.find((e) => e.primary)?.email || list[0]?.email || '';
      }
    }

    return {
      providerAccountId: String(me.id),
      username: String(me.login),
      displayName: String(me.name || me.login),
      email: email || `github_${me.id}@oauth.sidequest.local`,
      accessToken,
      refreshToken,
      expiresInSec,
      extraConfig: {
        target: String(me.login),
        publicRepos: String(me.public_repos ?? 0),
      },
    };
  }

  // Twitch OAuth2
  const tokenRes = await fetch(meta.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      code: params.code,
      grant_type: 'authorization_code',
      redirect_uri: params.redirectUri,
    }),
  });
  const tokenJson = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(tokenJson.message || tokenJson.error_description || 'Twitch token exchange failed');
  }
  accessToken = String(tokenJson.access_token);
  refreshToken = tokenJson.refresh_token ? String(tokenJson.refresh_token) : null;
  expiresInSec = typeof tokenJson.expires_in === 'number' ? tokenJson.expires_in : null;

  const meRes = await fetch('https://api.twitch.tv/helix/users', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Client-Id': creds.clientId,
    },
    signal: AbortSignal.timeout(10000),
  });
  const meJson = await meRes.json().catch(() => ({}));
  const me = meJson?.data?.[0];
  if (!meRes.ok || !me?.id) {
    throw new Error('Failed to fetch Twitch user profile');
  }

  return {
    providerAccountId: String(me.id),
    username: String(me.login),
    displayName: String(me.display_name || me.login),
    email: me.email ? String(me.email) : `twitch_${me.id}@oauth.sidequest.local`,
    accessToken,
    refreshToken,
    expiresInSec,
    extraConfig: {
      target: String(me.login),
      broadcasterType: String(me.broadcaster_type || 'creator'),
    },
  };
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  const { provider: rawProvider } = await context.params;
  const meta = getProviderMeta(rawProvider);
  if (!meta) {
    return popupResultHtml({
      ok: false,
      provider: rawProvider,
      mode: 'signin',
      error: 'Unsupported OAuth provider.',
    });
  }
  const provider = rawProvider as OAuthProviderId;

  const errorParam = req.nextUrl.searchParams.get('error');
  const errorDesc = req.nextUrl.searchParams.get('error_description');
  const code = req.nextUrl.searchParams.get('code');
  const rawState = req.nextUrl.searchParams.get('state') || '';

  const isCallbackHttps = req.nextUrl.protocol === 'https:' || (req.headers.get('x-forwarded-proto') || '').split(',')[0].trim() === 'https';
  const clearNonceCookie = (resp: NextResponse) => {
    resp.cookies.set(OAUTH_NONCE_COOKIE_NAME, '', buildOAuthNonceCookieOptions(isCallbackHttps, 0));
    return resp;
  };

  if (errorParam) {
    return clearNonceCookie(
      popupResultHtml({
        ok: false,
        provider,
        mode: 'signin',
        error: `Authorization declined: ${errorDesc || errorParam}`,
      })
    );
  }
  if (!code || !rawState) {
    return clearNonceCookie(
      popupResultHtml({
        ok: false,
        provider,
        mode: 'signin',
        error: 'Missing OAuth code or state.',
      })
    );
  }

  if (isStrictRuntime() && !getSecretConfigurationStatus().sessionSecretConfigured) {
    return clearNonceCookie(
      popupResultHtml({
        ok: false,
        provider,
        mode: 'signin',
        error: 'Server is missing SESSION_SECRET (>= 32 characters). Configure SESSION_SECRET in environment secrets.',
      })
    );
  }

  const state = decodeSignedState(rawState);
  if (!state || state.provider !== provider) {
    return clearNonceCookie(
      popupResultHtml({
        ok: false,
        provider,
        mode: 'signin',
        error: 'Invalid or expired OAuth state signature.',
      })
    );
  }

  const cookieNonce = req.cookies.get(OAUTH_NONCE_COOKIE_NAME)?.value;
  if (!cookieNonce || !verifyOAuthNonceMatch(state.nonce, cookieNonce)) {
    return clearNonceCookie(
      popupResultHtml({
        ok: false,
        provider,
        mode: state.mode,
        error: 'OAuth browser session verification failed (missing or mismatched state nonce cookie). Please retry.',
        targetOrigin: state.origin,
      })
    );
  }
  if (!(await consumeOAuthNonceOnceDb(state.nonce))) {
    return clearNonceCookie(
      popupResultHtml({
        ok: false,
        provider,
        mode: state.mode,
        error: 'This OAuth authorization response has already been used or expired. Please retry.',
        targetOrigin: state.origin,
      })
    );
  }

  try {
    if (!isDatabaseConfigured()) {
      return clearNonceCookie(
        popupResultHtml({
          ok: false,
          provider,
          mode: state.mode,
          error: 'Supabase PostgreSQL (DATABASE_URL) is not configured in environment Secrets.',
          targetOrigin: state.origin,
        })
      );
    }
    getIntegrationEncryptionSecret();
    const redirectUri = getOAuthRedirectUri(state.origin, provider);
    const profile = await exchangeCodeForProfile({ provider, code, redirectUri });

    let targetUserId = state.userId;
    let uid = '';

    if (state.mode === 'connect' && !targetUserId) {
      return clearNonceCookie(
        popupResultHtml({
          ok: false,
          provider,
          mode: 'connect',
          error: 'OAuth connect state is missing the authenticated user binding. Please retry linking.',
          targetOrigin: state.origin,
        })
      );
    }

    if (state.mode === 'signin' || !targetUserId) {
      uid = `${provider}:${profile.providerAccountId}`;
      const dbUser = await getOrCreateUserFromToken(
        uid,
        profile.email,
        state.displayName || profile.displayName
      );
      targetUserId = dbUser.id;

      if (
        state.roles?.length ||
        state.activeWorkspace ||
        state.handle ||
        state.frameworks?.length ||
        state.languages?.length ||
        state.locale
      ) {
        const candidateHandle = state.handle
          ? state.handle.toLowerCase().replace(/[^a-z0-9_]+/g, '').slice(0, 24)
          : undefined;

        let verifiedHandleUpdate: { handle: string; playerPassSlug: string } | undefined;
        if (candidateHandle && candidateHandle.length >= 3) {
          const taken = await db
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.handle, candidateHandle), ne(users.id, dbUser.id)))
            .limit(1);
          if (taken.length === 0) {
            verifiedHandleUpdate = {
              handle: candidateHandle,
              playerPassSlug: `pass-${candidateHandle}`,
            };
          }
        }

        const nextRoles = state.roles?.length
          ? state.roles.filter((r) => r !== 'SIDEQUEST Administrator' && r !== 'SIDEQUEST Moderator')
          : dbUser.roles;
        const allowedWorkspaces = new Set([
          'player',
          'server_os',
          'developer_workbench',
          'creator_hub',
          'community_os',
          'asset_studio',
          'managed_ops',
        ]);
        const safeWorkspace =
          state.activeWorkspace && allowedWorkspaces.has(state.activeWorkspace)
            ? state.activeWorkspace
            : dbUser.activeWorkspace;

        await db
          .update(users)
          .set({
            roles: nextRoles,
            activeWorkspace: safeWorkspace,
            displayName: state.displayName || dbUser.displayName,
            ...(state.frameworks?.length ? { frameworks: state.frameworks.slice(0, 10) } : {}),
            ...(state.languages?.length ? { languages: state.languages.slice(0, 8) } : {}),
            ...(state.locale ? { locale: state.locale } : {}),
            ...(verifiedHandleUpdate || {}),
            updatedAt: new Date(),
          })
          .where(eq(users.id, dbUser.id));

        const starterName = state.starterWorkspaceName?.trim();
        if (starterName) {
          const slugBase = starterName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30) || 'workspace';
          const suffix = Date.now().toString().slice(-4);
          if (nextRoles.includes('Server Owner')) {
            const existingOwned = await db
              .select({ id: servers.id })
              .from(servers)
              .where(eq(servers.ownerId, dbUser.id))
              .limit(1);
            if (existingOwned.length === 0) {
              const [org] = await db
                .insert(organizations)
                .values({
                  name: `${starterName} Network`,
                  slug: `${slugBase}-net-${suffix}`,
                  type: 'server_network',
                  ownerId: dbUser.id,
                  description: 'Registered via Server Owner OAuth onboarding.',
                })
                .returning();
              await db.insert(organizationMembers).values({
                organizationId: org.id,
                userId: dbUser.id,
                role: 'Server Owner',
                permissions: ['manage_servers', 'manage_issues', 'manage_team'],
              });
              const generated = generatePrefixedSecret('sq_srv', 24);
              const [createdSrv] = await db
                .insert(servers)
                .values({
                  organizationId: org.id,
                  ownerId: dbUser.id,
                  name: starterName.slice(0, 80),
                  slug: `${slugBase}-${suffix}`,
                  framework: state.frameworks?.[0] || 'Qbox',
                  language: state.languages?.[0] || 'English',
                  ingestKey: `${generated.keyPrefix}...`,
                })
                .returning();
              await db.insert(fivemServerKeys).values({
                serverId: createdSrv.id,
                keyPrefix: generated.keyPrefix,
                keyHash: generated.keyHash,
                label: 'Primary Server Key',
                status: 'active',
                createdByUserId: dbUser.id,
              });
            }
          } else if (nextRoles.includes('Community Owner')) {
            const existingComm = await db
              .select({ id: communities.id })
              .from(communities)
              .where(eq(communities.ownerId, dbUser.id))
              .limit(1);
            if (existingComm.length === 0) {
              const [comm] = await db
                .insert(communities)
                .values({
                  name: starterName.slice(0, 80),
                  slug: `${slugBase}-${suffix}`,
                  ownerId: dbUser.id,
                  language: state.languages?.[0] || 'English',
                  category: 'FiveM',
                  memberCount: 1,
                })
                .returning();
              await db.insert(communityMembers).values({
                communityId: comm.id,
                userId: dbUser.id,
                role: 'owner',
                status: 'active',
              });
            }
          }
        }
      }
    }

    const existingInt = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.userId, targetUserId!), eq(integrations.provider, meta.label)))
      .limit(1);

    const expiresAt = profile.expiresInSec
      ? new Date(Date.now() + profile.expiresInSec * 1000)
      : null;

    const encryptedAccess = encryptSecret(profile.accessToken);
    const encryptedRefresh = profile.refreshToken ? encryptSecret(profile.refreshToken) : null;

    if (existingInt.length > 0) {
      await db
        .update(integrations)
        .set({
          status: 'connected',
          providerAccountId: profile.providerAccountId,
          providerUsername: profile.username,
          accessToken: encryptedAccess,
          refreshToken: encryptedRefresh || existingInt[0].refreshToken,
          tokenExpiresAt: expiresAt,
          scopes: meta.scopes,
          config: { ...existingInt[0].config, ...profile.extraConfig },
          lastSyncAt: new Date(),
          lastError: null,
        })
        .where(eq(integrations.id, existingInt[0].id));
    } else {
      await db.insert(integrations).values({
        userId: targetUserId!,
        provider: meta.label,
        status: 'connected',
        providerAccountId: profile.providerAccountId,
        providerUsername: profile.username,
        accessToken: encryptedAccess,
        refreshToken: encryptedRefresh,
        tokenExpiresAt: expiresAt,
        scopes: meta.scopes,
        config: profile.extraConfig,
        lastSyncAt: new Date(),
        dataDisclosure: meta.dataDisclosure,
      });
    }

    await recordAuditLog({
      actorUserId: targetUserId!,
      action: state.mode === 'signin' ? 'OAUTH_SIGNIN' : 'OAUTH_CONNECTED',
      targetType: 'integration',
      targetId: provider,
      metadata: { username: profile.username },
    });

    const sessionToken =
      state.mode === 'signin'
        ? encodeSessionCookie({
            uid: uid || `${provider}:${profile.providerAccountId}`,
            userId: targetUserId!,
            provider,
            exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
            jti: crypto.randomBytes(16).toString('hex'),
          })
        : undefined;

    const response = popupResultHtml({
      ok: true,
      provider,
      mode: state.mode,
      sessionToken,
      targetOrigin: state.origin,
    });

    if (sessionToken) {
      const isHttps = state.origin.startsWith('https://');
      response.cookies.set(
        SESSION_COOKIE_NAME,
        sessionToken,
        buildSessionCookieOptions(isHttps, 7 * 24 * 60 * 60)
      );
    }
    return clearNonceCookie(response);
  } catch (err) {
    logRouteError(`OAuth ${provider} callback failed`, err);
    return clearNonceCookie(
      popupResultHtml({
        ok: false,
        provider,
        mode: state.mode,
        error:
          err instanceof SecretConfigurationError
            ? `${err.message} Configure ${err.secretName} in environment secrets.`
            : err instanceof Error
            ? err.message
            : 'OAuth exchange failed',
        targetOrigin: state.origin,
      })
    );
  }
}
