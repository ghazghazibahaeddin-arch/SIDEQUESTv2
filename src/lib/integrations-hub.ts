import { classifyDatabaseSetupError, db } from '../db/index.ts';
import {
  blenderSessions,
  communities,
  discordChannelMappings,
  fivemHeartbeats,
  fivemServerKeys,
  integrations,
  obsConnections,
  obsPairingSessions,
  organizationMembers,
  organizations,
  servers,
  twitchEventSubEvents,
  youtubeConnections,
} from '../db/schema.ts';
import { getGitHubAppConfig } from './github.ts';
import { getProviderCredentials } from './oauth.ts';
import { readCleanSecretEnv } from './secrets.ts';
import { getYoutubeCredentials } from './youtube.ts';
import type {
  CentralIntegrationHealthItem,
  IntegrationDetailedState,
  IntegrationEntityHealthItem,
  IntegrationStatusState,
} from '../types/platform.ts';
import { desc, eq, inArray, or } from 'drizzle-orm';

function isOwnerDiagnosticHeartbeat(hb: { metadata?: Record<string, unknown> | null }): boolean {
  const meta = hb.metadata || {};
  return meta.authSource === 'owner_diagnostic' || meta.source === 'owner_diagnostic';
}

function normalizeDbStatus(status?: string | null, hasError?: string | null): IntegrationStatusState {
  if (hasError && status === 'error') return 'error';
  if (status === 'connected' || status === 'active') return 'connected';
  if (status === 'pending' || status === 'configured_pending_auth') return 'pending';
  if (status === 'disconnected' || status === 'revoked' || status === 'expired') return 'disconnected';
  if (status === 'error') return 'error';
  return 'not_configured';
}

function resolveOAuthDetailedHealth(params: {
  row: typeof integrations.$inferSelect | undefined;
  configured: boolean;
  missingEnvVars: string[];
  label: string;
}): { state: IntegrationStatusState; detailedState: IntegrationDetailedState; statusReason: string } {
  const { row, configured, label } = params;
  if (row) {
    if (row.status === 'error' || (row.lastError && row.status !== 'connected')) {
      return {
        state: 'error',
        detailedState: 'Connection Failed',
        statusReason: row.lastError || `${label} verification failed.`,
      };
    }
    if (row.status === 'disconnected' || row.status === 'revoked') {
      return {
        state: 'disconnected',
        detailedState: 'Revoked',
        statusReason: `${label} authorization was disconnected or revoked by the user.`,
      };
    }
    if (row.status === 'expired') {
      return {
        state: 'disconnected',
        detailedState: 'Expired',
        statusReason: `${label} token expired. Re-authorize to resume live sync.`,
      };
    }
    if (
      row.status === 'connected' &&
      row.tokenExpiresAt &&
      new Date(row.tokenExpiresAt).getTime() <= Date.now() &&
      !row.refreshToken
    ) {
      return {
        state: 'disconnected',
        detailedState: 'Expired',
        statusReason: `${label} access token expired without a refresh token. Reconnect OAuth.`,
      };
    }
    if (row.status === 'connected') {
      if (row.lastSyncAt) {
        return {
          state: 'connected',
          detailedState: 'Connected and Verified',
          statusReason: `Last live check/sync succeeded at ${row.lastSyncAt.toISOString()}.`,
        };
      }
      return {
        state: 'pending',
        detailedState: 'Authorized',
        statusReason: `${label} OAuth authorized, not yet live-verified. Click Test Live to verify reachability.`,
      };
    }
    if (row.status === 'configured_pending_auth' || row.status === 'pending') {
      return {
        state: 'pending',
        detailedState: configured ? 'Awaiting Authorization' : 'Configuration Incomplete',
        statusReason: configured
          ? `Ready to finish connecting — complete ${label} sign-in to verify.`
          : `${label} is temporarily unavailable.`,
      };
    }
  }

  if (!configured) {
    return {
      state: 'not_configured',
      detailedState: 'Configuration Incomplete',
      statusReason: `${label} is not configured on this server.`,
    };
  }
  return {
    state: 'not_configured',
    detailedState: 'Not Configured',
    statusReason: `Ready to connect via ${label}.`,
  };
}

export async function getCentralIntegrationsHealth(userId: number): Promise<CentralIntegrationHealthItem[]> {
  const [ownedOrgs, memberOrgs] = await Promise.all([
    db.select({ id: organizations.id }).from(organizations).where(eq(organizations.ownerId, userId)),
    db.select({ organizationId: organizationMembers.organizationId }).from(organizationMembers).where(eq(organizationMembers.userId, userId)),
  ]);
  const orgIds = Array.from(new Set([...ownedOrgs.map((o) => o.id), ...memberOrgs.map((m) => m.organizationId)]));

  const [
    userInts,
    userServers,
    userObsConns,
    userObsPairings,
    userBlenderSessions,
    userYoutubeConns,
    userCommunities,
  ] = await Promise.all([
    db.select().from(integrations).where(eq(integrations.userId, userId)).orderBy(desc(integrations.id)),
    orgIds.length > 0
      ? db.select().from(servers).where(or(eq(servers.ownerId, userId), inArray(servers.organizationId, orgIds)))
      : db.select().from(servers).where(eq(servers.ownerId, userId)),
    db.select().from(obsConnections).where(eq(obsConnections.userId, userId)).orderBy(desc(obsConnections.updatedAt)),
    db.select().from(obsPairingSessions).where(eq(obsPairingSessions.userId, userId)).orderBy(desc(obsPairingSessions.createdAt)),
    db.select().from(blenderSessions).where(eq(blenderSessions.userId, userId)).orderBy(desc(blenderSessions.createdAt)),
    db.select().from(youtubeConnections).where(eq(youtubeConnections.userId, userId)).orderBy(desc(youtubeConnections.updatedAt)),
    db.select().from(communities).where(eq(communities.ownerId, userId)),
  ]);

  // Group by provider without overwriting multiple rows (Item 68)
  const intsByProvider = new Map<string, (typeof integrations.$inferSelect)[]>();
  for (const row of userInts) {
    const list = intsByProvider.get(row.provider) || [];
    list.push(row);
    intsByProvider.set(row.provider, list);
  }

  const discordCreds = getProviderCredentials('discord');
  const githubCreds = getProviderCredentials('github');
  const githubApp = getGitHubAppConfig();
  const twitchCreds = getProviderCredentials('twitch');
  const ytCreds = getYoutubeCredentials();

  const discordBotTokenSet = Boolean(readCleanSecretEnv('DISCORD_BOT_TOKEN'));
  const discordPublicKeySet = Boolean(readCleanSecretEnv('DISCORD_PUBLIC_KEY'));
  const twitchEventsubSecretSet = Boolean(readCleanSecretEnv('TWITCH_EVENTSUB_SECRET'));
  const githubWebhookSecretSet = Boolean(readCleanSecretEnv('GITHUB_WEBHOOK_SECRET'));

  // Optional community channel mappings for Discord Bot card (Item 76)
  const communityIds = userCommunities.map((c) => c.id);
  let channelMappings: (typeof discordChannelMappings.$inferSelect)[] = [];
  if (communityIds.length > 0) {
    try {
      channelMappings = await db
        .select()
        .from(discordChannelMappings)
        .where(inArray(discordChannelMappings.communityId, communityIds));
    } catch (err) {
      if (classifyDatabaseSetupError(err) !== 'schema_missing') throw err;
    }
  }

  // Optional Twitch EventSub received events check (Item 66)
  let latestEventSub: { receivedAt: Date; subscriptionType: string } | null = null;
  let eventSubCount = 0;
  try {
    const esRows = await db
      .select({ receivedAt: twitchEventSubEvents.receivedAt, subscriptionType: twitchEventSubEvents.subscriptionType })
      .from(twitchEventSubEvents)
      .orderBy(desc(twitchEventSubEvents.receivedAt))
      .limit(50);
    eventSubCount = esRows.length;
    latestEventSub = esRows[0] || null;
  } catch (err) {
    if (classifyDatabaseSetupError(err) !== 'schema_missing') throw err;
  }

  // FiveM per-server keys + live FXServer heartbeats (EXCLUDE owner_diagnostic — Items 10, 69, 99)
  const serverIds = userServers.map((s) => s.id);
  const fivemKeyRows =
    serverIds.length > 0
      ? await db.select().from(fivemServerKeys).where(inArray(fivemServerKeys.serverId, serverIds))
      : [];
  const allServerHeartbeats =
    serverIds.length > 0
      ? await db
          .select()
          .from(fivemHeartbeats)
          .where(inArray(fivemHeartbeats.serverId, serverIds))
          .orderBy(desc(fivemHeartbeats.receivedAt))
          .limit(Math.min(200, Math.max(50, serverIds.length * 10)))
      : [];

  const activeFivemKeys = fivemKeyRows.filter((k) => k.status === 'active');
  const revokedFivemKeys = fivemKeyRows.filter((k) => k.status === 'revoked');

  const fivemEntities: IntegrationEntityHealthItem[] = userServers.map((srv) => {
    const srvKeys = fivemKeyRows.filter((k) => k.serverId === srv.id);
    const srvActiveKeys = srvKeys.filter((k) => k.status === 'active');
    const srvRevokedKeys = srvKeys.filter((k) => k.status === 'revoked');
    const realHb = allServerHeartbeats.find((hb) => hb.serverId === srv.id && !isOwnerDiagnosticHeartbeat(hb)) || null;
    const diagHb = allServerHeartbeats.find((hb) => hb.serverId === srv.id && isOwnerDiagnosticHeartbeat(hb)) || null;
    const ageSec = realHb ? Math.round((Date.now() - new Date(realHb.receivedAt).getTime()) / 1000) : null;
    const fresh = Boolean(realHb && ageSec !== null && ageSec < 300);

    let state: IntegrationStatusState = 'not_configured';
    let detailedState: IntegrationDetailedState = 'Not Configured';
    let statusReason = 'Issue a server API key and install the sidequest FXServer resource.';

    if (realHb?.errorMessage || realHb?.status === 'error') {
      state = 'error';
      detailedState = 'Connection Failed';
      statusReason = realHb.errorMessage || 'FXServer reported an error on its last heartbeat.';
    } else if (fresh && realHb) {
      state = 'connected';
      detailedState = 'Connected and Verified';
      statusReason = `Live FXServer heartbeat ${ageSec}s ago (${realHb.playerCount}/${realHb.maxPlayers} players, v${realHb.resourceVersion}).`;
    } else if (realHb && !fresh) {
      if (srvActiveKeys.length === 0 && srvRevokedKeys.length > 0) {
        state = 'disconnected';
        detailedState = 'Revoked';
        statusReason = 'All API keys for this server were revoked.';
      } else {
        state = 'pending';
        detailedState = 'Temporarily Unavailable';
        statusReason = `Last real FXServer heartbeat was ${ageSec}s ago (>5m).`;
      }
    } else if (srvActiveKeys.length > 0) {
      state = 'pending';
      detailedState = 'Awaiting Authorization';
      statusReason = diagHb
        ? 'API key issued. Only owner diagnostic pings exist — awaiting real FXServer heartbeat.'
        : 'API key issued; awaiting first real FXServer heartbeat.';
    } else if (srvRevokedKeys.length > 0) {
      state = 'disconnected';
      detailedState = 'Revoked';
      statusReason = 'API keys revoked; generate a new key for this server.';
    }

    return {
      connectionId: srvActiveKeys[0]?.id,
      entityType: 'server',
      entityId: srv.id,
      label: `${srv.name} (#${srv.id})`,
      state,
      detailedState,
      statusReason,
      lastSeenAt: realHb ? realHb.receivedAt.toISOString() : null,
      verifiedAt: fresh && realHb ? realHb.receivedAt.toISOString() : null,
      canTest: true,
      canDisconnect: srvActiveKeys.length > 0,
      permissions: ['ingame_reports', 'diagnostics_heartbeat'],
      metadata: {
        activeKeys: srvActiveKeys.length,
        hasDiagnosticOnly: Boolean(!realHb && diagHb),
      },
    };
  });

  const liveRealHb = allServerHeartbeats.find((hb) => !isOwnerDiagnosticHeartbeat(hb)) || null;
  const fivemInt = intsByProvider.get('FiveM Server Resource')?.[0];
  let fivemState: IntegrationStatusState = 'not_configured';
  let fivemDetailed: IntegrationDetailedState = 'Not Configured';
  let fivemReason = 'Register a FiveM server and install the sidequest resource.';

  if (fivemEntities.some((e) => e.state === 'connected')) {
    const connectedCount = fivemEntities.filter((e) => e.state === 'connected').length;
    fivemState = 'connected';
    fivemDetailed = 'Connected and Verified';
    fivemReason = `${connectedCount} of ${fivemEntities.length} server(s) sending live FXServer heartbeats (owner diagnostics excluded).`;
  } else if (fivemEntities.some((e) => e.state === 'error')) {
    fivemState = 'error';
    fivemDetailed = 'Connection Failed';
    fivemReason = fivemEntities.find((e) => e.state === 'error')!.statusReason;
  } else if (fivemEntities.length > 0) {
    if (activeFivemKeys.length === 0 && revokedFivemKeys.length > 0 && !liveRealHb) {
      fivemState = 'disconnected';
      fivemDetailed = 'Revoked';
      fivemReason = 'Server API keys were revoked; rotate a key and update server.cfg.';
    } else {
      fivemState = 'pending';
      fivemDetailed = liveRealHb ? 'Temporarily Unavailable' : 'Awaiting Authorization';
      fivemReason = liveRealHb
        ? 'No server has reported a fresh FXServer heartbeat in the last 5 minutes.'
        : 'Servers registered — awaiting first real FXServer heartbeat (owner diagnostics excluded).';
    }
  } else if (fivemInt?.status === 'disconnected') {
    fivemState = 'disconnected';
    fivemDetailed = 'Revoked';
    fivemReason = 'FiveM server keys were revoked.';
  }

  // OBS Bridge — expose ALL paired devices (Item 70)
  const activePairing = userObsPairings.find(
    (p) => p.status === 'pending' && new Date(p.expiresAt).getTime() > Date.now()
  );
  const obsEntities: IntegrationEntityHealthItem[] = userObsConns.map((conn) => {
    const fresh = Boolean(
      conn.lastHeartbeatAt && Date.now() - new Date(conn.lastHeartbeatAt).getTime() < 5 * 60 * 1000
    );
    let state: IntegrationStatusState = 'pending';
    let detailedState: IntegrationDetailedState = 'Awaiting Authorization';
    let statusReason = 'Waiting for OBS Bridge handshake.';

    if (conn.status === 'disconnected') {
      state = 'disconnected';
      detailedState = 'Revoked';
      statusReason = 'Device connection was revoked.';
    } else if (conn.lastError) {
      state = 'error';
      detailedState = 'Connection Failed';
      statusReason = conn.lastError;
    } else if (conn.obsConnected && fresh) {
      state = 'connected';
      detailedState = 'Connected and Verified';
      statusReason = `Live OBS WebSocket v5 heartbeat active${conn.currentScene ? ` · Scene: ${conn.currentScene}` : ''}.`;
    } else if (conn.status === 'connected' && !fresh) {
      state = 'pending';
      detailedState = 'Temporarily Unavailable';
      statusReason = 'Paired, but no heartbeat received in the last 5 minutes.';
    }

    return {
      connectionId: conn.id,
      entityType: 'device',
      entityId: conn.id,
      label: conn.deviceName,
      state,
      detailedState,
      statusReason,
      lastSeenAt: conn.lastHeartbeatAt ? conn.lastHeartbeatAt.toISOString() : null,
      verifiedAt: conn.obsConnected && fresh && conn.lastHeartbeatAt ? conn.lastHeartbeatAt.toISOString() : null,
      canTest: conn.status !== 'disconnected',
      canDisconnect: conn.status !== 'disconnected',
      permissions: ['obs:scene_read', 'obs:overlay_read', 'obs:telemetry_read'],
      metadata: {
        obsConnected: Boolean(conn.obsConnected),
        currentScene: conn.currentScene || null,
        isStreaming: Boolean(conn.isStreaming),
        isRecording: Boolean(conn.isRecording),
      },
    };
  });

  const latestObs = userObsConns[0] || null;
  let obsState: IntegrationStatusState = 'not_configured';
  let obsDetailed: IntegrationDetailedState = 'Not Configured';
  let obsReason = 'Pair SIDEQUEST OBS Bridge to stream scene state cleanly.';
  if (obsEntities.some((e) => e.state === 'connected')) {
    obsState = 'connected';
    obsDetailed = 'Connected and Verified';
    obsReason = `${obsEntities.filter((e) => e.state === 'connected').length} of ${obsEntities.length} OBS Bridge device(s) online.`;
  } else if (obsEntities.length > 0) {
    const firstActive = obsEntities.find((e) => e.state !== 'disconnected') || obsEntities[0];
    obsState = firstActive.state;
    obsDetailed = firstActive.detailedState || 'Awaiting Authorization';
    obsReason = firstActive.statusReason;
  } else if (activePairing) {
    obsState = 'pending';
    obsDetailed = 'Awaiting Authorization';
    obsReason = 'Pairing code issued; enter it in the desktop OBS Bridge app.';
  }

  // Blender extension — separate OAuth Authorized vs Extension Last Seen (Item 75)
  const activeBlenderSessions = userBlenderSessions.filter(
    (s) => s.status === 'active' && new Date(s.expiresAt).getTime() > Date.now()
  );
  const expiredBlender = userBlenderSessions.find(
    (s) => s.status === 'active' && new Date(s.expiresAt).getTime() <= Date.now()
  );
  const revokedBlender = userBlenderSessions.find((s) => s.status === 'revoked');
  const blenderEntities: IntegrationEntityHealthItem[] = userBlenderSessions
    .filter((s) => s.status === 'active')
    .slice(0, 10)
    .map((s) => {
      const expired = new Date(s.expiresAt).getTime() <= Date.now();
      const lastSeenMs = s.lastSeenAt ? new Date(s.lastSeenAt).getTime() : 0;
      const recentlySeen = lastSeenMs > 0 && Date.now() - lastSeenMs < 5 * 60 * 1000;
      return {
        connectionId: s.id,
        entityType: 'session',
        entityId: s.id,
        label: `${s.machineLabel} (Blender ${s.blenderVersion})`,
        state: expired ? 'disconnected' : recentlySeen ? 'connected' : 'pending',
        detailedState: expired ? 'Expired' : recentlySeen ? 'Connected and Verified' : 'Authorized',
        statusReason: expired
          ? 'PKCE session expired; re-authorize inside Blender.'
          : recentlySeen
            ? 'Extension heartbeat seen within last 5 minutes.'
            : s.lastSeenAt
              ? `OAuth authorized; extension last seen at ${s.lastSeenAt.toISOString()} (>5m).`
              : 'OAuth authorized; awaiting first extension ping.',
        lastSeenAt: s.lastSeenAt ? s.lastSeenAt.toISOString() : null,
        verifiedAt: recentlySeen && s.lastSeenAt ? s.lastSeenAt.toISOString() : null,
        canTest: !expired,
        canDisconnect: !expired,
        permissions: (s.scopes as string[]) || ['projects:read', 'assets:write', 'qa:write'],
      };
    });

  const onlineBlender = blenderEntities.find((e) => e.state === 'connected');
  const authOnlyBlender = activeBlenderSessions[0] || null;
  let blenderState: IntegrationStatusState = 'not_configured';
  let blenderDetailed: IntegrationDetailedState = 'Not Configured';
  let blenderReason = 'Install SIDEQUEST CONNECT in Blender 4.2+ and sign in with PKCE.';
  if (onlineBlender) {
    blenderState = 'connected';
    blenderDetailed = 'Connected and Verified';
    blenderReason = onlineBlender.statusReason;
  } else if (authOnlyBlender) {
    blenderState = 'pending';
    blenderDetailed = 'Authorized';
    blenderReason = authOnlyBlender.lastSeenAt
      ? `OAuth authorized for Blender ${authOnlyBlender.blenderVersion}, last seen ${authOnlyBlender.lastSeenAt.toISOString()} (>5m).`
      : `OAuth authorized for Blender ${authOnlyBlender.blenderVersion}; awaiting extension ping.`;
  } else if (revokedBlender) {
    blenderState = 'disconnected';
    blenderDetailed = 'Revoked';
    blenderReason = 'Blender session was revoked.';
  } else if (expiredBlender) {
    blenderState = 'disconnected';
    blenderDetailed = 'Expired';
    blenderReason = 'Blender PKCE session expired; re-authorize inside Blender.';
  }

  // YouTube OAuth — expose ALL connected channels (Items 71, 72, 73, 74)
  const ytEntities: IntegrationEntityHealthItem[] = userYoutubeConns.map((c) => {
    const expired = Boolean(
      c.status === 'expired' ||
        (c.tokenExpiresAt && new Date(c.tokenExpiresAt).getTime() <= Date.now() && !c.encryptedRefreshToken)
    );
    let state = normalizeDbStatus(c.status, c.lastError);
    let detailedState: IntegrationDetailedState = 'Not Configured';
    let statusReason = 'YouTube connection status pending.';
    if (c.status === 'error' || (c.lastError && c.status !== 'connected')) {
      state = 'error';
      detailedState = 'Connection Failed';
      statusReason = c.lastError || 'YouTube Data API check failed.';
    } else if (c.status === 'disconnected') {
      state = 'disconnected';
      detailedState = 'Revoked';
      statusReason = 'Channel connection revoked by user.';
    } else if (expired) {
      state = 'disconnected';
      detailedState = 'Expired';
      statusReason = 'Token expired without a refresh token. Reconnect channel.';
    } else if (c.status === 'connected') {
      if (c.lastSyncAt) {
        state = 'connected';
        detailedState = 'Connected and Verified';
        statusReason = `Last channel sync succeeded at ${c.lastSyncAt.toISOString()}.`;
      } else {
        state = 'pending';
        detailedState = 'Authorized';
        statusReason = 'OAuth authorized; click Test Live to verify YouTube Data API access.';
      }
    }
    return {
      connectionId: c.id,
      entityType: 'channel',
      entityId: c.channelId,
      label: c.channelTitle ? `${c.channelTitle} (${c.channelId})` : c.channelId,
      state,
      detailedState,
      statusReason,
      lastSeenAt: c.lastSyncAt ? c.lastSyncAt.toISOString() : null,
      verifiedAt: c.status === 'connected' && c.lastSyncAt ? c.lastSyncAt.toISOString() : null,
      canTest: c.status === 'connected' && !expired,
      canDisconnect: c.status !== 'disconnected',
      permissions: (c.grantedScopes as string[]) || ['youtube.readonly'],
    };
  });

  const activeYtConn = ytEntities.find((e) => e.state === 'connected') || ytEntities.find((e) => e.state !== 'disconnected') || ytEntities[0] || null;
  const ytConnRow = userYoutubeConns[0] || null;
  let ytState: IntegrationStatusState = 'not_configured';
  let ytDetailed: IntegrationDetailedState = 'Not Configured';
  let ytReason = 'Connect your channel with least-privilege youtube.readonly access.';
  if (activeYtConn) {
    ytState = activeYtConn.state;
    ytDetailed = activeYtConn.detailedState || 'Not Configured';
    ytReason = `${userYoutubeConns.filter((c) => c.status !== 'disconnected').length} active channel(s). ${activeYtConn.statusReason}`;
  } else if (!ytCreds.oauthConfigured) {
    ytState = 'not_configured';
    ytDetailed = 'Configuration Incomplete';
    ytReason = 'YouTube OAuth client credentials are not configured on this server.';
  }

  // Discord Webhooks — list ALL webhooks without overwrite (Item 68)
  const dHookRows = intsByProvider.get('Discord Webhook') || [];
  const dHookEntities: IntegrationEntityHealthItem[] = dHookRows.map((row) => {
    const h = resolveOAuthDetailedHealth({
      row,
      configured: true,
      missingEnvVars: [],
      label: 'Discord Webhook',
    });
    return {
      connectionId: row.id,
      entityType: 'webhook',
      entityId: row.id,
      label: row.config?.target || row.config?.serverName || `Webhook #${row.id}`,
      state: h.state,
      detailedState: h.detailedState,
      statusReason: h.statusReason,
      lastSeenAt: row.lastSyncAt ? row.lastSyncAt.toISOString() : null,
      verifiedAt: row.status === 'connected' && row.lastSyncAt ? row.lastSyncAt.toISOString() : null,
      canTest: row.status === 'connected',
      canDisconnect: row.status !== 'disconnected',
      testEndpoint: '/api/integrations/discord/webhook',
      permissions: row.scopes || ['webhook.incoming'],
      metadata: {
        serverId: row.config?.serverId || null,
      },
    };
  });
  const dHook = dHookRows.find((r) => r.status === 'connected') || dHookRows[0];
  const hookHealth = resolveOAuthDetailedHealth({
    row: dHook,
    configured: true,
    missingEnvVars: [],
    label: 'Discord Webhook',
  });

  const dOauth = (intsByProvider.get('Discord OAuth2') || [])[0];
  const ghOauth = (intsByProvider.get('GitHub OAuth') || [])[0];
  const twOauth = (intsByProvider.get('Twitch OAuth') || [])[0];

  const discordHealth = resolveOAuthDetailedHealth({
    row: dOauth,
    configured: discordCreds.configured,
    missingEnvVars: discordCreds.missingEnvVars,
    label: 'Discord OAuth2',
  });
  const githubHealth = resolveOAuthDetailedHealth({
    row: ghOauth,
    configured: githubCreds.configured,
    missingEnvVars: githubCreds.missingEnvVars,
    label: 'GitHub OAuth',
  });
  const twitchHealth = resolveOAuthDetailedHealth({
    row: twOauth,
    configured: twitchCreds.configured,
    missingEnvVars: twitchCreds.missingEnvVars,
    label: 'Twitch OAuth2',
  });

  // Separate Discord Bot status from Discord OAuth2 (Item 76)
  const linkedGuildCommunities = userCommunities.filter((c) => Boolean((c.discordConfig as Record<string, unknown> | null)?.guildId));
  const discordBotMissing: string[] = [];
  if (!discordBotTokenSet) discordBotMissing.push('DISCORD_BOT_TOKEN');
  if (!discordPublicKeySet) discordBotMissing.push('DISCORD_PUBLIC_KEY');
  const discordBotEntities: IntegrationEntityHealthItem[] = linkedGuildCommunities.map((c) => {
    const cfg = (c.discordConfig || {}) as Record<string, unknown>;
    const guildId = String(cfg.guildId || '');
    const mapsCount = channelMappings.filter((m) => m.communityId === c.id && m.enabled).length;
    return {
      entityType: 'guild',
      entityId: guildId,
      label: `${c.name} (Guild ${guildId})`,
      state: discordBotTokenSet && discordPublicKeySet ? 'pending' : 'not_configured',
      detailedState: discordBotTokenSet && discordPublicKeySet ? 'Secret Configured' : 'Configuration Incomplete',
      statusReason: `${mapsCount} channel mapping(s) configured. Verify live slash commands with /sq status in Discord.`,
      canTest: false,
      canDisconnect: false,
      permissions: ['applications.commands', 'bot'],
    };
  });

  // Separate GitHub App status from GitHub OAuth (Items 77, 93, 98)
  const ghAppMissing = [...githubApp.missingEnvVars];
  if (!githubWebhookSecretSet) ghAppMissing.push('GITHUB_WEBHOOK_SECRET');

  return [
    {
      key: 'discord_oauth',
      name: 'Discord OAuth2 (Sign-In Only)',
      category: 'Identity & Automation',
      scopeLevel: 'account',
      scopeDisclosure: 'Account-level identity login. Does NOT install the Discord Bot or grant guild moderation rights.',
      state: discordHealth.state,
      detailedState: discordHealth.detailedState,
      statusReason: discordHealth.statusReason,
      connectedAccount: dOauth?.providerUsername || null,
      lastSuccessfulAt: dOauth?.lastSyncAt ? dOauth.lastSyncAt.toISOString() : null,
      verifiedAt: dOauth?.status === 'connected' && dOauth.lastSyncAt ? dOauth.lastSyncAt.toISOString() : null,
      errorDetails: dOauth?.lastError || null,
      scopes: dOauth?.scopes?.length ? dOauth.scopes : discordCreds.configured ? ['identify', 'email', 'guilds'] : [],
      privacyNote: 'Reads Discord identity and guild membership only. Never posts without an explicit Webhook or Bot install.',
      canTest: Boolean(dOauth && dOauth.status === 'connected'),
      canDisconnect: Boolean(dOauth && dOauth.status !== 'disconnected'),
      canRotateCredentials: false,
      envConfigured: discordCreds.configured,
      missingEnvVars: discordCreds.missingEnvVars,
    },
    {
      key: 'discord_bot',
      name: 'Discord Bot & /sq Interactions',
      category: 'Identity & Automation',
      scopeLevel: 'entity',
      scopeDisclosure: 'Guild-level bot installation separate from Discord OAuth2 sign-in.',
      state:
        discordBotTokenSet && discordPublicKeySet
          ? 'pending'
          : 'not_configured',
      detailedState:
        discordBotTokenSet && discordPublicKeySet
          ? 'Secret Configured'
          : 'Configuration Incomplete',
      statusReason:
        discordBotTokenSet && discordPublicKeySet
          ? linkedGuildCommunities.length > 0
            ? `Bot credentials configured (${linkedGuildCommunities.length} community guild(s) linked). Test live via /sq status in Discord.`
            : 'Bot credentials configured on server. Link a community guild in Community OS to activate channel mappings.'
          : `Missing server secret(s): ${discordBotMissing.join(', ')}.`,
      connectedAccount: linkedGuildCommunities[0]?.name || null,
      lastSuccessfulAt: null,
      errorDetails: null,
      scopes: ['applications.commands', 'bot'],
      privacyNote: 'Verifies Ed25519 signatures with DISCORD_PUBLIC_KEY. Guild board commands require explicit linkedServerId.',
      canTest: false,
      canDisconnect: false,
      canRotateCredentials: false,
      envConfigured: discordBotTokenSet && discordPublicKeySet,
      missingEnvVars: discordBotMissing,
      entities: discordBotEntities,
    },
    {
      key: 'discord_webhook',
      name: 'Discord Automation Webhooks',
      category: 'Identity & Automation',
      scopeLevel: 'hybrid',
      scopeDisclosure: 'Supports multiple webhooks per account or target server. Each webhook is tested and disconnected individually.',
      state: dHookRows.length > 1 && dHookEntities.some((e) => e.state === 'connected') ? 'connected' : hookHealth.state,
      detailedState: hookHealth.detailedState,
      statusReason:
        dHookRows.length > 1
          ? `${dHookRows.length} webhook(s) configured (${dHookEntities.filter((e) => e.state === 'connected').length} active).`
          : hookHealth.statusReason,
      connectedAccount: dHook?.config?.target || null,
      lastSuccessfulAt: dHook?.lastSyncAt ? dHook.lastSyncAt.toISOString() : null,
      verifiedAt: dHook?.status === 'connected' && dHook.lastSyncAt ? dHook.lastSyncAt.toISOString() : null,
      errorDetails: dHook?.lastError || null,
      scopes: dHook?.scopes || ['webhook.incoming'],
      privacyNote: 'Webhook URLs are encrypted at rest and dispatch only events you toggle on.',
      canTest: Boolean(dHook && dHook.status === 'connected'),
      canDisconnect: dHookEntities.some((e) => e.canDisconnect),
      canRotateCredentials: true,
      testEndpoint: '/api/integrations/discord/webhook',
      envConfigured: true,
      missingEnvVars: [],
      entities: dHookEntities,
    },
    {
      key: 'github_oauth',
      name: 'GitHub OAuth (Identity & Public Repos)',
      category: 'Identity & Automation',
      scopeLevel: 'account',
      scopeDisclosure: 'Account-level OAuth login. Separate from GitHub App organization/repository installations.',
      state: githubHealth.state,
      detailedState: githubHealth.detailedState,
      statusReason: githubHealth.statusReason,
      connectedAccount: ghOauth?.providerUsername || null,
      lastSuccessfulAt: ghOauth?.lastSyncAt ? ghOauth.lastSyncAt.toISOString() : null,
      verifiedAt: ghOauth?.status === 'connected' && ghOauth.lastSyncAt ? ghOauth.lastSyncAt.toISOString() : null,
      errorDetails: ghOauth?.lastError || null,
      scopes: ghOauth?.scopes || ['read:user', 'user:email', 'public_repo'],
      privacyNote: 'Syncs linked repository metadata, releases, and escalated FIXLOOP issues only on your action.',
      canTest: Boolean(ghOauth && ghOauth.status === 'connected'),
      canDisconnect: Boolean(ghOauth && ghOauth.status !== 'disconnected'),
      canRotateCredentials: false,
      envConfigured: githubCreds.configured,
      missingEnvVars: githubCreds.missingEnvVars,
    },
    {
      key: 'github_app',
      name: 'GitHub App (Org & Repo Installations)',
      category: 'Identity & Automation',
      scopeLevel: 'entity',
      scopeDisclosure: 'Organization/repository installation tokens — strictly separate from GitHub OAuth sign-in.',
      state: githubApp.configured && githubWebhookSecretSet ? 'pending' : 'not_configured',
      detailedState: githubApp.configured ? 'Secret Configured' : 'Configuration Incomplete',
      statusReason: githubApp.configured
        ? `GitHub App configured (${githubApp.slug || `App #${githubApp.appId}`}). ${githubWebhookSecretSet ? 'Webhook HMAC secret set.' : 'Missing GITHUB_WEBHOOK_SECRET.'} Manage repo installations in Developer Workbench.`
        : `Missing GitHub App configuration: ${ghAppMissing.join(', ')}.`,
      connectedAccount: githubApp.slug || null,
      lastSuccessfulAt: null,
      errorDetails: githubApp.keyError || null,
      scopes: ['contents:read', 'metadata:read', 'issues:write'],
      privacyNote: 'Installation tokens are minted per repository installation and verified via HMAC-SHA256 webhooks.',
      canTest: false,
      canDisconnect: false,
      canRotateCredentials: false,
      envConfigured: githubApp.configured && githubWebhookSecretSet,
      missingEnvVars: ghAppMissing,
    },
    {
      key: 'twitch_oauth',
      name: 'Twitch Creator OAuth2',
      category: 'Creator',
      scopeLevel: 'account',
      scopeDisclosure: 'Account-level creator OAuth. Separate from EventSub webhook verification.',
      state: twitchHealth.state,
      detailedState: twitchHealth.detailedState,
      statusReason: twitchHealth.statusReason,
      connectedAccount: twOauth?.providerUsername || null,
      lastSuccessfulAt: twOauth?.lastSyncAt ? twOauth.lastSyncAt.toISOString() : null,
      verifiedAt: twOauth?.status === 'connected' && twOauth.lastSyncAt ? twOauth.lastSyncAt.toISOString() : null,
      errorDetails: twOauth?.lastError || null,
      scopes: twOauth?.scopes || ['user:read:email'],
      privacyNote: 'Reads Twitch creator profile, live stream telemetry, and clips with automatic token refresh.',
      canTest: Boolean(twOauth && twOauth.status === 'connected'),
      canDisconnect: Boolean(twOauth && twOauth.status !== 'disconnected'),
      canRotateCredentials: false,
      envConfigured: twitchCreds.configured,
      missingEnvVars: twitchCreds.missingEnvVars,
    },
    {
      key: 'twitch_eventsub',
      name: 'Twitch EventSub Webhooks',
      category: 'Creator',
      scopeLevel: 'account',
      scopeDisclosure: 'Signed webhook receiver — secret_configured does NOT mean live subscriptions are verified.',
      state: latestEventSub ? 'connected' : twitchEventsubSecretSet ? 'pending' : 'not_configured',
      detailedState: latestEventSub
        ? 'Connected and Verified'
        : twitchEventsubSecretSet
          ? 'Secret Configured'
          : 'Configuration Incomplete',
      statusReason: latestEventSub
        ? `Received ${eventSubCount} verified event(s); latest (${latestEventSub.subscriptionType}) at ${latestEventSub.receivedAt.toISOString()}.`
        : twitchEventsubSecretSet
          ? 'TWITCH_EVENTSUB_SECRET is set, but no signed EventSub delivery or subscription has been verified yet.'
          : 'TWITCH_EVENTSUB_SECRET is not configured on this server.',
      connectedAccount: latestEventSub ? `Latest: ${latestEventSub.subscriptionType}` : null,
      lastSuccessfulAt: latestEventSub ? latestEventSub.receivedAt.toISOString() : null,
      verifiedAt: latestEventSub ? latestEventSub.receivedAt.toISOString() : null,
      errorDetails: null,
      scopes: ['stream.online', 'stream.offline', 'channel.update'],
      privacyNote: 'Verifies HMAC-SHA256 signatures, 10-minute replay window, and message-id deduplication with atomic leases.',
      canTest: false,
      canDisconnect: false,
      canRotateCredentials: false,
      envConfigured: twitchEventsubSecretSet,
      missingEnvVars: twitchEventsubSecretSet ? [] : ['TWITCH_EVENTSUB_SECRET'],
    },
    {
      key: 'fivem_resource',
      name: 'FiveM Server Resource (sidequest)',
      category: 'FiveM',
      scopeLevel: 'entity',
      scopeDisclosure: 'Entity-scoped per FiveM server. Owner diagnostics never count as live FXServer heartbeats.',
      state: fivemState,
      detailedState: fivemDetailed,
      statusReason: fivemReason,
      connectedAccount: userServers[0]?.name ? `${userServers.length} server(s)` : null,
      lastSuccessfulAt: liveRealHb ? liveRealHb.receivedAt.toISOString() : null,
      lastSeenAt: liveRealHb ? liveRealHb.receivedAt.toISOString() : null,
      verifiedAt: fivemEntities.find((e) => e.verifiedAt)?.verifiedAt || null,
      errorDetails: liveRealHb?.errorMessage || fivemInt?.lastError || null,
      scopes: ['ingame_reports', 'diagnostics_heartbeat'],
      privacyNote: 'API keys are SHA-256 hashed in DB, strictly server-side in Lua, and never exposed to FiveM clients.',
      canTest: userServers.length > 0,
      canDisconnect: activeFivemKeys.length > 0,
      canRotateCredentials: userServers.length > 0,
      envConfigured: true,
      missingEnvVars: [],
      entities: fivemEntities,
    },
    {
      key: 'obs_bridge',
      name: 'OBS Studio Desktop Bridge',
      category: 'Creator',
      scopeLevel: 'account',
      scopeDisclosure: 'Supports multiple desktop pairings per account; test or revoke each device individually.',
      state: obsState,
      detailedState: obsDetailed,
      statusReason: obsReason,
      connectedAccount: latestObs ? `${userObsConns.length} device(s) paired` : null,
      lastSuccessfulAt: latestObs?.lastHeartbeatAt ? latestObs.lastHeartbeatAt.toISOString() : null,
      lastSeenAt: latestObs?.lastHeartbeatAt ? latestObs.lastHeartbeatAt.toISOString() : null,
      verifiedAt: obsEntities.find((e) => e.verifiedAt)?.verifiedAt || null,
      errorDetails: latestObs?.lastError || null,
      scopes: ['obs:scene_read', 'obs:overlay_read', 'obs:telemetry_read'],
      privacyNote: 'OBS WebSocket port 4455 stays strictly localhost-only. Your OBS password never leaves your PC.',
      canTest: Boolean(latestObs),
      canDisconnect: obsEntities.some((e) => e.canDisconnect),
      canRotateCredentials: Boolean(latestObs),
      envConfigured: true,
      missingEnvVars: [],
      entities: obsEntities,
    },
    {
      key: 'blender_connect',
      name: 'SIDEQUEST CONNECT (Blender 4.2+)',
      category: '3D Studio',
      scopeLevel: 'account',
      scopeDisclosure: 'Separates OAuth PKCE authorization from live Blender extension ping activity.',
      state: blenderState,
      detailedState: blenderDetailed,
      statusReason: blenderReason,
      connectedAccount: authOnlyBlender ? `${authOnlyBlender.machineLabel} (Blender ${authOnlyBlender.blenderVersion})` : null,
      lastSuccessfulAt: authOnlyBlender?.lastSeenAt ? authOnlyBlender.lastSeenAt.toISOString() : null,
      lastSeenAt: authOnlyBlender?.lastSeenAt ? authOnlyBlender.lastSeenAt.toISOString() : null,
      verifiedAt: onlineBlender?.verifiedAt || null,
      errorDetails: null,
      scopes: (authOnlyBlender?.scopes as string[]) || ['projects:read', 'assets:write', 'qa:write'],
      privacyNote: 'Uses PKCE (S256) browser sign-in. Uploads are private until you explicitly approve publishing.',
      canTest: Boolean(authOnlyBlender),
      canDisconnect: Boolean(authOnlyBlender),
      canRotateCredentials: false,
      envConfigured: true,
      missingEnvVars: [],
      entities: blenderEntities,
    },
    {
      key: 'youtube_oauth',
      name: 'YouTube Data API (Google OAuth)',
      category: 'Creator',
      scopeLevel: 'account',
      scopeDisclosure: 'Supports multiple YouTube channels; test or disconnect each channel individually.',
      state: ytState,
      detailedState: ytDetailed,
      statusReason: ytReason,
      connectedAccount: ytConnRow?.channelTitle
        ? `${userYoutubeConns.filter((c) => c.status !== 'disconnected').length} channel(s)`
        : null,
      lastSuccessfulAt: ytConnRow?.lastSyncAt ? ytConnRow.lastSyncAt.toISOString() : null,
      verifiedAt: ytEntities.find((e) => e.verifiedAt)?.verifiedAt || null,
      errorDetails: ytConnRow?.lastError || null,
      scopes: (ytConnRow?.grantedScopes as string[]) || [],
      privacyNote: 'Least-privilege youtube.readonly scope. Refresh tokens encrypted with AES-256-GCM; captions only from uploaded SRT/VTT.',
      canTest: ytEntities.some((e) => e.canTest),
      canDisconnect: ytEntities.some((e) => e.canDisconnect),
      canRotateCredentials: false,
      envConfigured: ytCreds.oauthConfigured,
      missingEnvVars: ytCreds.missingEnvVars,
      entities: ytEntities,
    },
  ];
}
