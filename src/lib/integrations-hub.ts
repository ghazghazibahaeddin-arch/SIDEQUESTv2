import { db } from '../db/index.ts';
import {
  blenderSessions,
  fivemHeartbeats,
  fivemServerKeys,
  integrations,
  obsConnections,
  obsPairingSessions,
  organizationMembers,
  organizations,
  servers,
  youtubeConnections,
} from '../db/schema.ts';
import { getProviderCredentials } from './oauth.ts';
import { getYoutubeCredentials } from './youtube.ts';
import type {
  CentralIntegrationHealthItem,
  IntegrationDetailedState,
  IntegrationStatusState,
} from '../types/platform.ts';
import { desc, eq, inArray, or } from 'drizzle-orm';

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
  const { row, configured, missingEnvVars, label } = params;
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
      return {
        state: 'connected',
        detailedState: 'Connected and Verified',
        statusReason: row.lastSyncAt
          ? `Verified live sync @ ${row.lastSyncAt.toISOString()}.`
          : `${label} OAuth handshake completed.`,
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
      statusReason: `${label} is temporarily unavailable.`,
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
  ] = await Promise.all([
    db.select().from(integrations).where(eq(integrations.userId, userId)),
    orgIds.length > 0
      ? db.select().from(servers).where(or(eq(servers.ownerId, userId), inArray(servers.organizationId, orgIds)))
      : db.select().from(servers).where(eq(servers.ownerId, userId)),
    db.select().from(obsConnections).where(eq(obsConnections.userId, userId)).orderBy(desc(obsConnections.updatedAt)),
    db.select().from(obsPairingSessions).where(eq(obsPairingSessions.userId, userId)).orderBy(desc(obsPairingSessions.createdAt)),
    db.select().from(blenderSessions).where(eq(blenderSessions.userId, userId)).orderBy(desc(blenderSessions.createdAt)),
    db.select().from(youtubeConnections).where(eq(youtubeConnections.userId, userId)).orderBy(desc(youtubeConnections.updatedAt)),
  ]);

  const byProvider = new Map(userInts.map((i) => [i.provider, i]));
  const discordCreds = getProviderCredentials('discord');
  const githubCreds = getProviderCredentials('github');
  const twitchCreds = getProviderCredentials('twitch');
  const ytCreds = getYoutubeCredentials();

  // FiveM server keys + heartbeats (strictly honest telemetry freshness check < 300s)
  const serverIds = userServers.map((s) => s.id);
  const fivemKeyRows =
    serverIds.length > 0
      ? await db.select().from(fivemServerKeys).where(inArray(fivemServerKeys.serverId, serverIds))
      : [];
  const activeFivemKeys = fivemKeyRows.filter((k) => k.status === 'active');
  const revokedFivemKeys = fivemKeyRows.filter((k) => k.status === 'revoked');
  let latestHeartbeat: typeof fivemHeartbeats.$inferSelect | null = null;
  if (serverIds.length > 0) {
    const hbs = await db
      .select()
      .from(fivemHeartbeats)
      .where(inArray(fivemHeartbeats.serverId, serverIds))
      .orderBy(desc(fivemHeartbeats.receivedAt))
      .limit(1);
    latestHeartbeat = hbs[0] || null;
  }
  const fivemInt = byProvider.get('FiveM Server Resource');
  const hbAgeSec = latestHeartbeat
    ? Math.round((Date.now() - new Date(latestHeartbeat.receivedAt).getTime()) / 1000)
    : null;
  const hbFresh = Boolean(latestHeartbeat && hbAgeSec !== null && hbAgeSec < 300);

  let fivemState: IntegrationStatusState = 'not_configured';
  let fivemDetailed: IntegrationDetailedState = 'Not Configured';
  let fivemReason = 'Register a FiveM server and install the sidequest resource.';

  if (latestHeartbeat?.errorMessage || latestHeartbeat?.status === 'error') {
    fivemState = 'error';
    fivemDetailed = 'Connection Failed';
    fivemReason = latestHeartbeat.errorMessage || 'FXServer reported an error on its last heartbeat.';
  } else if (hbFresh && (activeFivemKeys.length > 0 || serverIds.length > 0)) {
    fivemState = 'connected';
    fivemDetailed = 'Connected and Verified';
    fivemReason = `Live FXServer heartbeat received ${hbAgeSec}s ago.`;
  } else if (latestHeartbeat && !hbFresh) {
    if (activeFivemKeys.length === 0 && revokedFivemKeys.length > 0) {
      fivemState = 'disconnected';
      fivemDetailed = 'Revoked';
      fivemReason = 'Server API key was revoked; rotate a key and update server.cfg.';
    } else {
      fivemState = 'pending';
      fivemDetailed = 'Temporarily Unavailable';
      fivemReason = `Last FXServer heartbeat was ${hbAgeSec}s ago (>5m). Verify the resource is running.`;
    }
  } else if (activeFivemKeys.length > 0 || userServers.length > 0) {
    fivemState = 'pending';
    fivemDetailed = 'Awaiting Authorization';
    fivemReason = 'Server key issued; awaiting first FXServer heartbeat from sidequest resource.';
  } else if (revokedFivemKeys.length > 0 || fivemInt?.status === 'disconnected') {
    fivemState = 'disconnected';
    fivemDetailed = 'Revoked';
    fivemReason = 'FiveM server keys were revoked.';
  }

  // OBS Bridge
  const latestObs = userObsConns[0] || null;
  const activePairing = userObsPairings.find(
    (p) => p.status === 'pending' && new Date(p.expiresAt).getTime() > Date.now()
  );
  const obsFresh = Boolean(
    latestObs?.lastHeartbeatAt &&
      Date.now() - new Date(latestObs.lastHeartbeatAt).getTime() < 5 * 60 * 1000
  );
  let obsState: IntegrationStatusState = 'not_configured';
  let obsDetailed: IntegrationDetailedState = 'Not Configured';
  let obsReason = 'Pair SIDEQUEST OBS Bridge to stream scene state cleanly.';
  if (latestObs) {
    if (latestObs.status === 'disconnected') {
      obsState = 'disconnected';
      obsDetailed = 'Revoked';
      obsReason = 'OBS Bridge device connection was revoked.';
    } else if (latestObs.lastError) {
      obsState = 'error';
      obsDetailed = 'Connection Failed';
      obsReason = latestObs.lastError;
    } else if (latestObs.obsConnected && obsFresh) {
      obsState = 'connected';
      obsDetailed = 'Connected and Verified';
      obsReason = 'Live OBS WebSocket v5 heartbeat active.';
    } else if (latestObs.status === 'connected' && !obsFresh) {
      obsState = 'pending';
      obsDetailed = 'Temporarily Unavailable';
      obsReason = 'Bridge paired, awaiting live desktop heartbeat (>5m since last update).';
    } else {
      obsState = 'pending';
      obsDetailed = 'Awaiting Authorization';
      obsReason = 'Waiting for OBS Bridge handshake.';
    }
  } else if (activePairing) {
    obsState = 'pending';
    obsDetailed = 'Awaiting Authorization';
    obsReason = 'Pairing code issued; enter it in the desktop OBS Bridge app.';
  }

  // Blender extension
  const activeBlender = userBlenderSessions.find(
    (s) => s.status === 'active' && new Date(s.expiresAt).getTime() > Date.now()
  );
  const expiredBlender = userBlenderSessions.find(
    (s) => s.status === 'active' && new Date(s.expiresAt).getTime() <= Date.now()
  );
  const revokedBlender = userBlenderSessions.find((s) => s.status === 'revoked');
  let blenderState: IntegrationStatusState = 'not_configured';
  let blenderDetailed: IntegrationDetailedState = 'Not Configured';
  let blenderReason = 'Install SIDEQUEST CONNECT in Blender 4.2+ and sign in with PKCE.';
  if (activeBlender) {
    blenderState = 'connected';
    blenderDetailed = 'Connected and Verified';
    blenderReason = `Active PKCE session for Blender ${activeBlender.blenderVersion}.`;
  } else if (revokedBlender) {
    blenderState = 'disconnected';
    blenderDetailed = 'Revoked';
    blenderReason = 'Blender session was revoked.';
  } else if (expiredBlender) {
    blenderState = 'disconnected';
    blenderDetailed = 'Expired';
    blenderReason = 'Blender PKCE session expired; re-authorize inside Blender.';
  }

  // YouTube OAuth
  const ytConn = userYoutubeConns[0] || null;
  let ytState: IntegrationStatusState = 'not_configured';
  let ytDetailed: IntegrationDetailedState = 'Not Configured';
  let ytReason = 'Connect your channel with least-privilege youtube.readonly access.';
  if (ytConn) {
    ytState = normalizeDbStatus(ytConn.status, ytConn.lastError);
    if (ytConn.status === 'error' || (ytConn.lastError && ytConn.status !== 'connected')) {
      ytDetailed = 'Connection Failed';
      ytReason = ytConn.lastError || 'YouTube Data API check failed.';
    } else if (ytConn.status === 'disconnected') {
      ytDetailed = 'Revoked';
      ytReason = 'YouTube OAuth connection revoked by user.';
    } else if (
      ytConn.status === 'expired' ||
      (ytConn.tokenExpiresAt && new Date(ytConn.tokenExpiresAt).getTime() <= Date.now() && !ytConn.encryptedRefreshToken)
    ) {
      ytState = 'disconnected';
      ytDetailed = 'Expired';
      ytReason = 'YouTube OAuth token expired without a refresh token.';
    } else if (ytConn.status === 'connected') {
      ytDetailed = 'Connected and Verified';
      ytReason = ytConn.channelTitle
        ? `Connected to ${ytConn.channelTitle}.`
        : 'YouTube Data API v3 verified.';
    }
  } else if (!ytCreds.oauthConfigured) {
    ytState = 'not_configured';
    ytDetailed = 'Configuration Incomplete';
    ytReason = 'YouTube connection is temporarily unavailable.';
  }

  const dOauth = byProvider.get('Discord OAuth2');
  const dHook = byProvider.get('Discord Webhook');
  const ghOauth = byProvider.get('GitHub OAuth');
  const twOauth = byProvider.get('Twitch OAuth');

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
  const hookHealth = resolveOAuthDetailedHealth({
    row: dHook,
    configured: true,
    missingEnvVars: [],
    label: 'Discord Webhook',
  });

  return [
    {
      key: 'discord_oauth',
      name: 'Discord OAuth2',
      category: 'Identity & Automation',
      scopeLevel: 'account',
      scopeDisclosure: 'Account-level connection shared across all workspace modes you view.',
      state: discordHealth.state,
      detailedState: discordHealth.detailedState,
      statusReason: discordHealth.statusReason,
      connectedAccount: dOauth?.providerUsername || null,
      lastSuccessfulAt: dOauth?.lastSyncAt ? dOauth.lastSyncAt.toISOString() : null,
      errorDetails: dOauth?.lastError || null,
      scopes: dOauth?.scopes?.length ? dOauth.scopes : discordCreds.configured ? ['identify', 'email', 'guilds'] : [],
      privacyNote: 'Reads Discord identity and guild membership only. Never posts without an explicit Webhook.',
      canTest: Boolean(dOauth && dOauth.status === 'connected'),
      canDisconnect: Boolean(dOauth && dOauth.status !== 'disconnected'),
      canRotateCredentials: false,
      envConfigured: discordCreds.configured,
      missingEnvVars: discordCreds.missingEnvVars,
    },
    {
      key: 'discord_webhook',
      name: 'Discord Automation Webhook',
      category: 'Identity & Automation',
      scopeLevel: 'hybrid',
      scopeDisclosure: 'Stored on your account with optional server target configuration.',
      state: hookHealth.state,
      detailedState: hookHealth.detailedState,
      statusReason: hookHealth.statusReason,
      connectedAccount: dHook?.config?.target || null,
      lastSuccessfulAt: dHook?.lastSyncAt ? dHook.lastSyncAt.toISOString() : null,
      errorDetails: dHook?.lastError || null,
      scopes: dHook?.scopes || ['webhook.incoming'],
      privacyNote: 'Webhook URL is encrypted at rest and dispatches only events you toggle on.',
      canTest: Boolean(dHook && dHook.status === 'connected'),
      canDisconnect: Boolean(dHook && dHook.status !== 'disconnected'),
      canRotateCredentials: true,
      envConfigured: true,
      missingEnvVars: [],
    },
    {
      key: 'github_oauth',
      name: 'GitHub OAuth & Releases',
      category: 'Identity & Automation',
      scopeLevel: 'account',
      scopeDisclosure: 'Account-level connection shared across all workspace modes you view.',
      state: githubHealth.state,
      detailedState: githubHealth.detailedState,
      statusReason: githubHealth.statusReason,
      connectedAccount: ghOauth?.providerUsername || null,
      lastSuccessfulAt: ghOauth?.lastSyncAt ? ghOauth.lastSyncAt.toISOString() : null,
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
      key: 'twitch_oauth',
      name: 'Twitch Creator OAuth2',
      category: 'Creator',
      scopeLevel: 'account',
      scopeDisclosure: 'Account-level connection shared across all workspace modes you view.',
      state: twitchHealth.state,
      detailedState: twitchHealth.detailedState,
      statusReason: twitchHealth.statusReason,
      connectedAccount: twOauth?.providerUsername || null,
      lastSuccessfulAt: twOauth?.lastSyncAt ? twOauth.lastSyncAt.toISOString() : null,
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
      key: 'fivem_resource',
      name: 'FiveM Server Resource (sidequest)',
      category: 'FiveM',
      scopeLevel: 'entity',
      scopeDisclosure: 'Entity-scoped across FiveM servers you own or belong to via an organization.',
      state: fivemState,
      detailedState: fivemDetailed,
      statusReason: fivemReason,
      connectedAccount: userServers[0]?.name ? `${userServers[0].name} (#${userServers[0].id})` : null,
      lastSuccessfulAt: latestHeartbeat?.receivedAt
        ? latestHeartbeat.receivedAt.toISOString()
        : fivemInt?.lastSyncAt
        ? fivemInt.lastSyncAt.toISOString()
        : null,
      errorDetails: latestHeartbeat?.errorMessage || fivemInt?.lastError || null,
      scopes: ['ingame_reports', 'diagnostics_heartbeat'],
      privacyNote: 'API keys are SHA-256 hashed in DB, strictly server-side in Lua, and never exposed to FiveM clients.',
      canTest: userServers.length > 0,
      canDisconnect: activeFivemKeys.length > 0,
      canRotateCredentials: userServers.length > 0,
      envConfigured: true,
      missingEnvVars: [],
    },
    {
      key: 'obs_bridge',
      name: 'OBS Studio Desktop Bridge',
      category: 'Creator',
      scopeLevel: 'account',
      scopeDisclosure: 'Account-level desktop pairing shared across all workspace modes you view.',
      state: obsState,
      detailedState: obsDetailed,
      statusReason: obsReason,
      connectedAccount: latestObs ? `${latestObs.deviceName}${latestObs.currentScene ? ` · ${latestObs.currentScene}` : ''}` : null,
      lastSuccessfulAt: latestObs?.lastHeartbeatAt ? latestObs.lastHeartbeatAt.toISOString() : null,
      errorDetails: latestObs?.lastError || null,
      scopes: ['obs:scene_read', 'obs:overlay_read', 'obs:telemetry_read'],
      privacyNote: 'OBS WebSocket port 4455 stays strictly localhost-only. Your OBS password never leaves your PC.',
      canTest: Boolean(latestObs),
      canDisconnect: Boolean(latestObs && latestObs.status !== 'disconnected'),
      canRotateCredentials: Boolean(latestObs),
      envConfigured: true,
      missingEnvVars: [],
    },
    {
      key: 'blender_connect',
      name: 'SIDEQUEST CONNECT (Blender 4.2+)',
      category: '3D Studio',
      scopeLevel: 'account',
      scopeDisclosure: 'Account-level PKCE session shared across all workspace modes you view.',
      state: blenderState,
      detailedState: blenderDetailed,
      statusReason: blenderReason,
      connectedAccount: activeBlender ? `${activeBlender.machineLabel} (Blender ${activeBlender.blenderVersion})` : null,
      lastSuccessfulAt: activeBlender?.lastSeenAt
        ? activeBlender.lastSeenAt.toISOString()
        : activeBlender?.createdAt
        ? activeBlender.createdAt.toISOString()
        : null,
      errorDetails: null,
      scopes: (activeBlender?.scopes as string[]) || ['projects:read', 'assets:write', 'qa:write'],
      privacyNote: 'Uses PKCE (S256) browser sign-in. Uploads are private until you explicitly approve publishing.',
      canTest: Boolean(activeBlender),
      canDisconnect: Boolean(activeBlender),
      canRotateCredentials: false,
      envConfigured: true,
      missingEnvVars: [],
    },
    {
      key: 'youtube_oauth',
      name: 'YouTube Data API (Google OAuth)',
      category: 'Creator',
      scopeLevel: 'account',
      scopeDisclosure: 'Account-level channel connection shared across all workspace modes you view.',
      state: ytState,
      detailedState: ytDetailed,
      statusReason: ytReason,
      connectedAccount: ytConn?.channelTitle ? `${ytConn.channelTitle} (${ytConn.channelId})` : null,
      lastSuccessfulAt: ytConn?.lastSyncAt ? ytConn.lastSyncAt.toISOString() : null,
      errorDetails: ytConn?.lastError || null,
      scopes: (ytConn?.grantedScopes as string[]) || [],
      privacyNote: 'Least-privilege youtube.readonly scope. Refresh tokens encrypted with AES-256-GCM; captions only from uploaded SRT/VTT.',
      canTest: Boolean(ytConn && ytConn.status === 'connected'),
      canDisconnect: Boolean(ytConn && ytConn.status !== 'disconnected'),
      canRotateCredentials: false,
      envConfigured: ytCreds.oauthConfigured,
      missingEnvVars: ytCreds.missingEnvVars,
    },
  ];
}
