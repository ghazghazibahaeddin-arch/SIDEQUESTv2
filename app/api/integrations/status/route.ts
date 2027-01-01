import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  blenderSessions,
  fivemHeartbeats,
  fivemServerKeys,
  integrations,
  obsConnections,
  youtubeConnections,
} from '@/src/db/schema.ts';
import { verifyBearerUser, recordAuditLog } from '@/src/lib/auth.ts';
import { decryptSecret, encryptSecret } from '@/src/lib/crypto-vault.ts';
import { getCentralIntegrationsHealth } from '@/src/lib/integrations-hub.ts';
import { resolveUserAccessScope } from '@/src/lib/rbac.ts';
import { ensureValidOAuthAccessToken } from '@/src/lib/integrations.ts';
import { getProviderCredentials, revokeOAuthProviderToken } from '@/src/lib/oauth.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { fetchMyYoutubeChannel, refreshYoutubeAccessToken, revokeGoogleToken } from '@/src/lib/youtube.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { and, desc, eq, inArray } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlGet = await checkEndpointRateLimit({
    operation: 'integrations_status_get',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 60,
    ipMaxRequests: 120,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rlGet.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: rateLimitHeaders(rlGet) });
  }
  try {
    const items = await getCentralIntegrationsHealth(user.id);
    return NextResponse.json({ ok: true, integrations: items });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Integrations status GET failed', err);
    return NextResponse.json({ error: 'Failed to inspect integration status' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlPost = await checkEndpointRateLimit({
    operation: 'integrations_status_post',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 30,
    ipMaxRequests: 60,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rlPost.allowed) {
    return NextResponse.json({ error: 'Too many integration test/disconnect requests.' }, { status: 429, headers: rateLimitHeaders(rlPost) });
  }

  try {
    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }
    const key = String(body.key || '');
    const action = String(body.action || 'test');
    const confirmDisconnectAll = body.confirmDisconnectAll === true;

    const isOwnerDiagnosticHb = (hb: { metadata?: Record<string, unknown> | null }) => {
      const m = hb.metadata || {};
      return m.authSource === 'owner_diagnostic' || m.source === 'owner_diagnostic';
    };

    if (action === 'reverify_live') {
      const verifiedAt = new Date().toISOString();
      const results: Array<{ key: string; ok: boolean; message: string }> = [];
      const [oauthRows, ytRows, obsRows, accessScope] = await Promise.all([
        db.select().from(integrations).where(eq(integrations.userId, user.id)),
        db.select().from(youtubeConnections).where(eq(youtubeConnections.userId, user.id)),
        db.select().from(obsConnections).where(eq(obsConnections.userId, user.id)),
        resolveUserAccessScope(user.id),
      ]);

      for (const row of oauthRows) {
        if (row.status !== 'connected' || !row.accessToken) continue;
        if (row.provider === 'Discord OAuth2') {
          const tok = await ensureValidOAuthAccessToken(row, 'discord');
          if (!tok.accessToken) {
            results.push({ key: 'discord_oauth', ok: false, message: tok.error || 'Token invalid' });
            continue;
          }
          const r = await fetch('https://discord.com/api/users/@me', {
            headers: { Authorization: `Bearer ${tok.accessToken}` },
            signal: AbortSignal.timeout(6000),
          }).catch(() => null);
          if (r?.ok) {
            await db.update(integrations).set({ lastSyncAt: new Date(), lastError: null }).where(eq(integrations.id, row.id));
            results.push({ key: 'discord_oauth', ok: true, message: 'Reachability verified' });
          } else {
            const st = r ? `HTTP ${r.status}` : 'Network error';
            await db.update(integrations).set({ status: r?.status === 401 ? 'expired' : 'error', lastError: st }).where(eq(integrations.id, row.id));
            results.push({ key: 'discord_oauth', ok: false, message: st });
          }
        } else if (row.provider === 'GitHub OAuth') {
          let ghToken = '';
          try { ghToken = decryptSecret(row.accessToken); } catch { ghToken = ''; }
          if (!ghToken) {
            results.push({ key: 'github_oauth', ok: false, message: 'Token unreadable' });
            continue;
          }
          const r = await fetch('https://api.github.com/user', {
            headers: { Authorization: `Bearer ${ghToken}`, Accept: 'application/vnd.github+json', 'User-Agent': 'SIDEQUEST-NETWORK' },
            signal: AbortSignal.timeout(6000),
          }).catch(() => null);
          if (r?.ok) {
            await db.update(integrations).set({ lastSyncAt: new Date(), lastError: null }).where(eq(integrations.id, row.id));
            results.push({ key: 'github_oauth', ok: true, message: 'Reachability verified' });
          } else {
            const st = r ? `HTTP ${r.status}` : 'Network error';
            await db.update(integrations).set({ status: r?.status === 401 ? 'expired' : 'error', lastError: st }).where(eq(integrations.id, row.id));
            results.push({ key: 'github_oauth', ok: false, message: st });
          }
        } else if (row.provider === 'Twitch OAuth') {
          const creds = getProviderCredentials('twitch');
          const tok = await ensureValidOAuthAccessToken(row, 'twitch');
          if (!tok.accessToken || !creds.configured) {
            results.push({ key: 'twitch_oauth', ok: false, message: tok.error || 'Not configured' });
            continue;
          }
          const r = await fetch('https://api.twitch.tv/helix/users', {
            headers: { Authorization: `Bearer ${tok.accessToken}`, 'Client-Id': creds.clientId },
            signal: AbortSignal.timeout(6000),
          }).catch(() => null);
          if (r?.ok) {
            await db.update(integrations).set({ lastSyncAt: new Date(), lastError: null }).where(eq(integrations.id, row.id));
            results.push({ key: 'twitch_oauth', ok: true, message: 'Reachability verified' });
          } else {
            const st = r ? `HTTP ${r.status}` : 'Network error';
            await db.update(integrations).set({ status: r?.status === 401 ? 'expired' : 'error', lastError: st }).where(eq(integrations.id, row.id));
            results.push({ key: 'twitch_oauth', ok: false, message: st });
          }
        }
      }

      for (const yc of ytRows) {
        if (yc.status !== 'connected') continue;
        try {
          let accessToken = yc.encryptedAccessToken ? decryptSecret(yc.encryptedAccessToken) : '';
          const exp = Boolean(yc.tokenExpiresAt) && new Date(yc.tokenExpiresAt!).getTime() - Date.now() < 60_000;
          if (!accessToken || exp) {
            const ref = await refreshYoutubeAccessToken(yc.encryptedRefreshToken);
            if (!ref.ok || !ref.accessToken) throw new Error('Token expired');
            accessToken = ref.accessToken;
            await db.update(youtubeConnections).set({ encryptedAccessToken: encryptSecret(accessToken), tokenExpiresAt: new Date(Date.now() + (ref.expiresInSec || 3600) * 1000) }).where(eq(youtubeConnections.id, yc.id));
          }
          await fetchMyYoutubeChannel(accessToken);
          await db.update(youtubeConnections).set({ lastSyncAt: new Date(), lastError: null, updatedAt: new Date() }).where(eq(youtubeConnections.id, yc.id));
          results.push({ key: `youtube_oauth:${yc.id}`, ok: true, message: 'Channel verified' });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'YouTube verification failed';
          await db.update(youtubeConnections).set({ status: /401|expired|revoked/i.test(msg) ? 'expired' : 'error', lastError: msg.slice(0, 200), updatedAt: new Date() }).where(eq(youtubeConnections.id, yc.id));
          results.push({ key: `youtube_oauth:${yc.id}`, ok: false, message: msg.slice(0, 120) });
        }
      }

      const activeObs = obsRows.filter((o) => o.status !== 'disconnected');
      for (const oc of activeObs) {
        const fresh = Boolean(oc.obsConnected && oc.lastHeartbeatAt && Date.now() - new Date(oc.lastHeartbeatAt).getTime() < 300_000);
        results.push({ key: `obs_bridge:${oc.id}`, ok: fresh, message: fresh ? `${oc.deviceName} online` : `${oc.deviceName} stale` });
      }

      const srvIds = Array.from(accessScope.ownedServerIds);
      if (srvIds.length > 0) {
        const hbs = await db.select().from(fivemHeartbeats).where(inArray(fivemHeartbeats.serverId, srvIds)).orderBy(desc(fivemHeartbeats.receivedAt)).limit(100);
        const liveReal = hbs.find((hb) => !isOwnerDiagnosticHb(hb) && Date.now() - new Date(hb.receivedAt).getTime() < 300_000);
        results.push({ key: 'fivem_resource', ok: Boolean(liveReal), message: liveReal ? 'Live FXServer heartbeat verified' : 'No fresh FXServer heartbeat' });
      }

      const updated = await getCentralIntegrationsHealth(user.id);
      return NextResponse.json({
        ok: true,
        verifiedAt,
        checks: results,
        message: `Live re-verification completed (${results.filter((r) => r.ok).length}/${results.length} passed).`,
        integrations: updated,
      });
    }

    if (action === 'disconnect') {
      const connectionId = Number.isInteger(Number(body.connectionId)) && Number(body.connectionId) > 0
        ? Number(body.connectionId)
        : null;
      if (key === 'discord_oauth' || key === 'discord_webhook' || key === 'github_oauth' || key === 'twitch_oauth') {
        const providerNameMap: Record<string, string> = {
          discord_oauth: 'Discord OAuth2',
          discord_webhook: 'Discord Webhook',
          github_oauth: 'GitHub OAuth',
          twitch_oauth: 'Twitch OAuth',
        };
        const oauthKeyMap: Record<string, 'discord' | 'github' | 'twitch' | undefined> = {
          discord_oauth: 'discord',
          github_oauth: 'github',
          twitch_oauth: 'twitch',
        };
        if (key === 'discord_webhook' && !connectionId && !confirmDisconnectAll) {
          const activeHooks = await db
            .select({ id: integrations.id })
            .from(integrations)
            .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'Discord Webhook')));
          const activeCount = activeHooks.length;
          if (activeCount > 1) {
            return NextResponse.json(
              {
                error: 'Specify connectionId to disconnect one webhook, or set confirmDisconnectAll: true to disconnect all webhooks.',
                code: 'CONFIRM_DISCONNECT_ALL_REQUIRED',
                count: activeCount,
              },
              { status: 400 }
            );
          }
        }
        const matchWhere = connectionId
          ? and(
              eq(integrations.id, connectionId),
              eq(integrations.userId, user.id),
              eq(integrations.provider, providerNameMap[key])
            )
          : and(eq(integrations.userId, user.id), eq(integrations.provider, providerNameMap[key]));
        const oauthProvider = oauthKeyMap[key];
        if (oauthProvider) {
          const existingRows = await db.select().from(integrations).where(matchWhere);
          for (const row of existingRows) {
            await revokeOAuthProviderToken(oauthProvider, row.accessToken, true);
            if (row.refreshToken) {
              await revokeOAuthProviderToken(oauthProvider, row.refreshToken, true);
            }
          }
        }
        await db
          .update(integrations)
          .set({
            status: 'disconnected',
            accessToken: null,
            refreshToken: null,
            lastError: null,
          })
          .where(matchWhere);
      } else if (key === 'fivem_resource') {
        const entityServerId = Number.isInteger(Number(body.entityId || body.serverId)) && Number(body.entityId || body.serverId) > 0
          ? Number(body.entityId || body.serverId)
          : null;
        if (entityServerId) {
          const accessScope = await resolveUserAccessScope(user.id);
          if (!accessScope.ownedServerIds.has(entityServerId)) {
            return NextResponse.json({ error: 'Server not found or unauthorized.' }, { status: 404 });
          }
          await db
            .update(fivemServerKeys)
            .set({ status: 'revoked', revokedAt: new Date() })
            .where(and(eq(fivemServerKeys.serverId, entityServerId), eq(fivemServerKeys.status, 'active')));
        } else {
          await db
            .update(fivemServerKeys)
            .set({ status: 'revoked', revokedAt: new Date() })
            .where(
              connectionId
                ? and(eq(fivemServerKeys.id, connectionId), eq(fivemServerKeys.createdByUserId, user.id))
                : and(eq(fivemServerKeys.createdByUserId, user.id), eq(fivemServerKeys.status, 'active'))
            );
          if (!connectionId) {
            await db
              .update(integrations)
              .set({ status: 'disconnected', lastError: null })
              .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'FiveM Server Resource')));
          }
        }
      } else if (key === 'obs_bridge') {
        if (!connectionId && !confirmDisconnectAll) {
          const activeObs = await db
            .select({ id: obsConnections.id, status: obsConnections.status })
            .from(obsConnections)
            .where(eq(obsConnections.userId, user.id));
          const activeCount = activeObs.filter((r) => r.status !== 'disconnected').length;
          if (activeCount > 1) {
            return NextResponse.json(
              {
                error: 'Specify connectionId to revoke one OBS device, or pass confirmDisconnectAll: true to revoke all devices.',
                code: 'CONFIRM_DISCONNECT_ALL_REQUIRED',
                count: activeCount,
              },
              { status: 400 }
            );
          }
        }
        await db
          .update(obsConnections)
          .set({
            status: 'disconnected',
            obsConnected: false,
            isStreaming: false,
            isRecording: false,
            tokenRevokedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(
            connectionId
              ? and(eq(obsConnections.id, connectionId), eq(obsConnections.userId, user.id))
              : eq(obsConnections.userId, user.id)
          );
        if (!connectionId) {
          await db
            .update(integrations)
            .set({ status: 'disconnected', lastError: null })
            .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'OBS Studio Bridge')));
        }
      } else if (key === 'blender_connect') {
        await db
          .update(blenderSessions)
          .set({ status: 'revoked' })
          .where(
            connectionId
              ? and(eq(blenderSessions.id, connectionId), eq(blenderSessions.userId, user.id))
              : and(eq(blenderSessions.userId, user.id), eq(blenderSessions.status, 'active'))
          );
      } else if (key === 'youtube_oauth') {
        if (!connectionId && !confirmDisconnectAll) {
          const activeYt = await db
            .select({ id: youtubeConnections.id, status: youtubeConnections.status })
            .from(youtubeConnections)
            .where(eq(youtubeConnections.userId, user.id));
          const activeCount = activeYt.filter((r) => r.status !== 'disconnected').length;
          if (activeCount > 1) {
            return NextResponse.json(
              {
                error: 'Specify connectionId to disconnect one YouTube channel, or pass confirmDisconnectAll: true to disconnect all channels.',
                code: 'CONFIRM_DISCONNECT_ALL_REQUIRED',
                count: activeCount,
              },
              { status: 400 }
            );
          }
        }
        const ytWhere = connectionId
          ? and(eq(youtubeConnections.id, connectionId), eq(youtubeConnections.userId, user.id))
          : eq(youtubeConnections.userId, user.id);
        const rows = await db.select().from(youtubeConnections).where(ytWhere);
        if (connectionId && rows.length === 0) {
          return NextResponse.json({ error: 'YouTube connection not found.' }, { status: 404 });
        }
        for (const r of rows) {
          await revokeGoogleToken(r.encryptedRefreshToken || r.encryptedAccessToken);
        }
        await db
          .update(youtubeConnections)
          .set({
            status: 'disconnected',
            encryptedAccessToken: '',
            encryptedRefreshToken: null,
            lastError: null,
            updatedAt: new Date(),
          })
          .where(ytWhere);
        if (!connectionId) {
          await db
            .update(integrations)
            .set({ status: 'disconnected', accessToken: null, refreshToken: null, lastError: null })
            .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'YouTube OAuth')));
        }
      } else {
        return NextResponse.json({ error: 'Unknown integration key' }, { status: 400 });
      }

      await recordAuditLog({
        actorUserId: user.id,
        action: `INTEGRATION_DISCONNECTED`,
        targetType: 'integration',
        targetId: key,
      });
      const updated = await getCentralIntegrationsHealth(user.id);
      return NextResponse.json({ ok: true, disconnected: key, integrations: updated });
    }

    // Live connection test
    let testOk = false;
    let message = '';

    if (key === 'discord_oauth') {
      const [row] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'Discord OAuth2')))
        .limit(1);
      if (!row || !row.accessToken) {
        return NextResponse.json({ ok: false, error: 'Discord OAuth2 is not connected.' }, { status: 400 });
      }
      const tokenRes = await ensureValidOAuthAccessToken(row, 'discord');
      if (!tokenRes.accessToken) {
        return NextResponse.json({ ok: false, error: tokenRes.error || 'Discord token invalid.' }, { status: 400 });
      }
      const res = await fetch('https://discord.com/api/users/@me', {
        headers: { Authorization: `Bearer ${tokenRes.accessToken}` },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const me = (await res.json().catch(() => ({}))) as { username?: string };
        const username = me.username ? String(me.username) : row.providerUsername;
        await db
          .update(integrations)
          .set({ status: 'connected', lastSyncAt: new Date(), lastError: null, providerUsername: username })
          .where(eq(integrations.id, row.id));
        testOk = Boolean(username);
        message = me.username
          ? `Verified live Discord user @${me.username}`
          : 'Discord returned an empty user profile response.';
      } else {
        await db
          .update(integrations)
          .set({
            status: res.status === 401 ? 'expired' : 'error',
            lastError: `Discord API HTTP ${res.status}`,
          })
          .where(eq(integrations.id, row.id));
        message = `Discord returned HTTP ${res.status}`;
      }
    } else if (key === 'github_oauth') {
      const [row] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'GitHub OAuth')))
        .limit(1);
      if (!row || !row.accessToken) {
        return NextResponse.json({ ok: false, error: 'GitHub OAuth is not connected.' }, { status: 400 });
      }
      let ghToken = '';
      try {
        ghToken = decryptSecret(row.accessToken);
      } catch {
        ghToken = '';
      }
      if (!ghToken) {
        await db
          .update(integrations)
          .set({ status: 'expired', lastError: 'GitHub token expired. Please reconnect.' })
          .where(eq(integrations.id, row.id));
        return NextResponse.json({ ok: false, error: 'GitHub token expired. Please reconnect.' }, { status: 400 });
      }
      const res = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${ghToken}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'SIDEQUEST-NETWORK',
        },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const me = (await res.json().catch(() => ({}))) as { login?: string };
        const login = me.login ? String(me.login) : row.providerUsername;
        await db
          .update(integrations)
          .set({ status: 'connected', lastSyncAt: new Date(), lastError: null, providerUsername: login })
          .where(eq(integrations.id, row.id));
        testOk = Boolean(login);
        message = me.login
          ? `Verified live GitHub account @${me.login}`
          : 'GitHub returned an empty user profile response.';
      } else {
        await db
          .update(integrations)
          .set({
            status: res.status === 401 ? 'expired' : 'error',
            lastError: `GitHub API HTTP ${res.status}`,
          })
          .where(eq(integrations.id, row.id));
        message = `GitHub returned HTTP ${res.status}`;
      }
    } else if (key === 'twitch_oauth') {
      const [row] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'Twitch OAuth')))
        .limit(1);
      const creds = getProviderCredentials('twitch');
      if (!row || row.status === 'disconnected' || !row.accessToken || !creds.configured) {
        return NextResponse.json({ ok: false, error: 'Twitch is not connected right now.' }, { status: 400 });
      }
      const tokenRes = await ensureValidOAuthAccessToken(row, 'twitch');
      if (!tokenRes.accessToken) {
        return NextResponse.json({ ok: false, error: tokenRes.error || 'Twitch token invalid.' }, { status: 400 });
      }
      const res = await fetch('https://api.twitch.tv/helix/users', {
        headers: { Authorization: `Bearer ${tokenRes.accessToken}`, 'Client-Id': creds.clientId },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const json = (await res.json().catch(() => ({}))) as { data?: { login?: string }[] };
        const login = json?.data?.[0]?.login || row.providerUsername;
        await db
          .update(integrations)
          .set({ status: 'connected', lastSyncAt: new Date(), lastError: null })
          .where(eq(integrations.id, row.id));
        testOk = Boolean(login);
        message = login
          ? `Verified Twitch Helix channel @${login}`
          : 'Twitch returned an empty Helix channel response.';
      } else {
        await db
          .update(integrations)
          .set({
            status: res.status === 401 ? 'expired' : 'error',
            lastError: `Twitch Helix HTTP ${res.status}`,
          })
          .where(eq(integrations.id, row.id));
        message = `Twitch Helix returned HTTP ${res.status}`;
      }
    } else if (key === 'youtube_oauth') {
      const requestedConnectionId =
        Number.isInteger(Number(body.connectionId)) && Number(body.connectionId) > 0
          ? Number(body.connectionId)
          : null;
      const [conn] = await db
        .select()
        .from(youtubeConnections)
        .where(
          requestedConnectionId
            ? and(eq(youtubeConnections.id, requestedConnectionId), eq(youtubeConnections.userId, user.id))
            : eq(youtubeConnections.userId, user.id)
        )
        .orderBy(desc(youtubeConnections.updatedAt))
        .limit(1);
      if (requestedConnectionId && (!conn || conn.status === 'disconnected')) {
        return NextResponse.json({ ok: false, error: 'Requested YouTube channel connection was not found.' }, { status: 404 });
      }
      if (!conn || conn.status === 'disconnected') {
        return NextResponse.json({ ok: false, error: 'YouTube is not connected.' }, { status: 400 });
      }
      let accessToken = '';
      try {
        accessToken = conn.encryptedAccessToken ? decryptSecret(conn.encryptedAccessToken) : '';
      } catch {
        accessToken = '';
      }
      const expired = Boolean(conn.tokenExpiresAt) && new Date(conn.tokenExpiresAt!).getTime() - Date.now() < 60_000;
      if (!accessToken || expired) {
        const refreshed = await refreshYoutubeAccessToken(conn.encryptedRefreshToken);
        if (!refreshed.ok || !refreshed.accessToken) {
          await db
            .update(youtubeConnections)
            .set({ status: 'expired', lastError: 'YouTube authorization expired. Please reconnect.', updatedAt: new Date() })
            .where(eq(youtubeConnections.id, conn.id));
          return NextResponse.json({ ok: false, error: 'YouTube authorization expired. Please reconnect.' }, { status: 400 });
        }
        accessToken = refreshed.accessToken;
        // Persist refreshed token & expiry so subsequent checks don't re-refresh unnecessarily
        await db
          .update(youtubeConnections)
          .set({
            encryptedAccessToken: encryptSecret(accessToken),
            tokenExpiresAt: new Date(Date.now() + (refreshed.expiresInSec || 3600) * 1000),
            status: 'connected',
            lastError: null,
            updatedAt: new Date(),
          })
          .where(eq(youtubeConnections.id, conn.id));
      }
      try {
        const ch = await fetchMyYoutubeChannel(accessToken);
        await db
          .update(youtubeConnections)
          .set({
            channelTitle: ch.channelTitle,
            subscriberCount: ch.subscriberCount,
            videoCount: ch.videoCount,
            uploadsPlaylistId: ch.uploadsPlaylistId,
            status: 'connected',
            lastSyncAt: new Date(),
            lastError: null,
            updatedAt: new Date(),
          })
          .where(eq(youtubeConnections.id, conn.id));
        testOk = true;
        message = `Verified live YouTube channel: ${ch.channelTitle} (${ch.videoCount} videos)`;
      } catch (ytErr) {
        const msg = ytErr instanceof Error ? ytErr.message : 'YouTube Data API error';
        const isExpiredErr = /401|invalid|expired|revoked/i.test(msg);
        await db
          .update(youtubeConnections)
          .set({
            status: isExpiredErr ? 'expired' : 'error',
            lastError: msg.slice(0, 200),
            updatedAt: new Date(),
          })
          .where(eq(youtubeConnections.id, conn.id));
        message = msg;
      }
    } else if (key === 'fivem_resource') {
      const accessScope = await resolveUserAccessScope(user.id);
      const managedServerIds = Array.from(accessScope.ownedServerIds);
      if (managedServerIds.length === 0) {
        return NextResponse.json({ ok: false, error: 'Create or join a FiveM server organization in Server Hub first.' }, { status: 400 });
      }
      const requestedServerId =
        Number.isInteger(Number(body.serverId || body.entityId)) && Number(body.serverId || body.entityId) > 0
          ? Number(body.serverId || body.entityId)
          : null;
      if (requestedServerId && !managedServerIds.includes(requestedServerId)) {
        return NextResponse.json({ ok: false, error: 'Server not found or unauthorized.' }, { status: 404 });
      }
      const targetIds = requestedServerId ? [requestedServerId] : managedServerIds;
      const hbs = await db
        .select()
        .from(fivemHeartbeats)
        .where(inArray(fivemHeartbeats.serverId, targetIds))
        .orderBy(desc(fivemHeartbeats.receivedAt))
        .limit(50);
      const hb = hbs.find((row) => !isOwnerDiagnosticHb(row)) || null;
      if (hb) {
        const ageSec = Math.round((Date.now() - new Date(hb.receivedAt).getTime()) / 1000);
        testOk = ageSec < 300;
        message = testOk
          ? `Live FXServer heartbeat received ${ageSec}s ago (${hb.playerCount}/${hb.maxPlayers} players, v${hb.resourceVersion}).`
          : `Last real FXServer heartbeat was ${ageSec}s ago (>5m). Ensure 'ensure sidequest' is running in server.cfg.`;
      } else {
        message = 'No real FXServer heartbeat received yet (owner diagnostics excluded). Install sidequest-fivem.zip and run ensure sidequest.';
      }
    } else if (key === 'obs_bridge') {
      const requestedConnectionId =
        Number.isInteger(Number(body.connectionId)) && Number(body.connectionId) > 0
          ? Number(body.connectionId)
          : null;
      const [conn] = await db
        .select()
        .from(obsConnections)
        .where(
          requestedConnectionId
            ? and(eq(obsConnections.id, requestedConnectionId), eq(obsConnections.userId, user.id))
            : eq(obsConnections.userId, user.id)
        )
        .orderBy(desc(obsConnections.updatedAt))
        .limit(1);
      if (requestedConnectionId && !conn) {
        return NextResponse.json({ ok: false, error: 'Requested OBS Bridge device not found.' }, { status: 404 });
      }
      if (!conn) {
        return NextResponse.json({ ok: false, error: 'Pair SIDEQUEST OBS Bridge first.' }, { status: 400 });
      }
      const fresh = conn.lastHeartbeatAt && Date.now() - new Date(conn.lastHeartbeatAt).getTime() < 180_000;
      testOk = Boolean(conn.status !== 'disconnected' && conn.obsConnected && fresh);
      message = testOk
        ? `Bridge "${conn.deviceName}" online & connected to OBS (${conn.currentScene || 'Active Scene'}).`
        : conn.lastError || 'Desktop bridge has not reported a recent OBS WebSocket v5 heartbeat.';
    } else if (key === 'blender_connect') {
      const sessions = await db
        .select()
        .from(blenderSessions)
        .where(and(eq(blenderSessions.userId, user.id), eq(blenderSessions.status, 'active')));
      const valid = sessions.find((s) => new Date(s.expiresAt).getTime() > Date.now());
      testOk = Boolean(valid);
      message = valid
        ? `Active Blender ${valid.blenderVersion} session (${valid.machineLabel}).`
        : 'No active Blender PKCE session. Sign in from Blender → Sidebar → SIDEQUEST.';
    } else {
      return NextResponse.json({ error: 'Use /api/integrations/discord/webhook to test Discord Webhook.' }, { status: 400 });
    }

    const updated = await getCentralIntegrationsHealth(user.id);
    return NextResponse.json({ ok: testOk, message, integrations: updated }, { status: testOk ? 200 : 400 });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Integrations status POST failed', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Integration check failed' }, { status: 500 });
  }
}
