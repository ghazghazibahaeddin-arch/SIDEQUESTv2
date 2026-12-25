import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/src/db/index.ts';
import { communities, integrations, servers } from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { ensureValidOAuthAccessToken } from '@/src/lib/integrations.ts';
import { buildDiscordBotInviteUrl, canManageDiscordGuild } from '@/src/lib/integration-utils.ts';
import { canManageServerRow, canModerateCommunity } from '@/src/lib/rbac.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { readCleanSecretEnv } from '@/src/lib/secrets.ts';
import { parseJsonBody, parsePositiveInt, sanitizeHttpUrl } from '@/src/lib/validation.ts';
import { and, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlGet = await checkEndpointRateLimit({
    operation: 'discord_sync_get',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 40,
    ipMaxRequests: 80,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rlGet.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: rateLimitHeaders(rlGet) });
  }

  try {
    const [discordInt] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'Discord OAuth2')))
      .limit(1);

    if (!discordInt || discordInt.status !== 'connected' || !discordInt.accessToken) {
      return NextResponse.json(
        { error: 'Connect Discord OAuth2 first to sync your Discord servers.' },
        { status: 400 }
      );
    }

    let tokenResult = await ensureValidOAuthAccessToken(discordInt, 'discord');
    if (!tokenResult.accessToken) {
      return NextResponse.json(
        { error: tokenResult.error || 'Discord access token invalid. Reconnect Discord OAuth2.' },
        { status: 400 }
      );
    }

    let res = await fetch('https://discord.com/api/users/@me/guilds', {
      headers: { Authorization: `Bearer ${tokenResult.accessToken}` },
      signal: AbortSignal.timeout(8000),
    });

    if (res.status === 401) {
      tokenResult = await ensureValidOAuthAccessToken(discordInt, 'discord', true);
      if (tokenResult.accessToken) {
        res = await fetch('https://discord.com/api/users/@me/guilds', {
          headers: { Authorization: `Bearer ${tokenResult.accessToken}` },
          signal: AbortSignal.timeout(8000),
        });
      }
    }

    if (!res.ok) {
      const txt = await res.text();
      await db
        .update(integrations)
        .set({
          status: res.status === 401 ? 'expired' : 'error',
          lastError: `Discord API ${res.status}: ${txt.slice(0, 120)}`,
        })
        .where(eq(integrations.id, discordInt.id));
      return NextResponse.json(
        { error: `Discord API returned ${res.status}. Reconnect Discord OAuth2.` },
        { status: 400 }
      );
    }

    const rawGuilds = (await res.json().catch(() => null)) as
      | {
          id: string;
          name: string;
          owner: boolean;
          permissions: string;
        }[]
      | null;
    if (!Array.isArray(rawGuilds)) {
      return NextResponse.json(
        { error: 'Discord API returned an unexpected response while reading your servers.' },
        { status: 502 }
      );
    }

    const guilds = rawGuilds.map((g) => ({
      id: g.id,
      name: g.name,
      owner: Boolean(g.owner),
      permissions: String(g.permissions || '0'),
      canManageGuild: canManageDiscordGuild(g),
    }));

    const manageableCount = guilds.filter((g) => g.canManageGuild).length;

    await db
      .update(integrations)
      .set({
        lastSyncAt: new Date(),
        lastError: null,
        config: {
          ...discordInt.config,
          guildCount: String(guilds.length),
          manageableGuildCount: String(manageableCount),
          target: guilds[0]?.name || discordInt.providerUsername || '',
        },
      })
      .where(eq(integrations.id, discordInt.id));

    return NextResponse.json({
      ok: true,
      tokenRefreshed: tokenResult.refreshed,
      username: discordInt.providerUsername,
      guilds,
      boundGuildId: discordInt.config?.boundGuildId || null,
      boundGuildName: discordInt.config?.boundGuildName || null,
    });
  } catch (err) {
    console.error('Discord guilds sync error:', err);
    return NextResponse.json({ error: 'Failed to fetch Discord guilds' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlPost = await checkEndpointRateLimit({
    operation: 'discord_sync_post',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 25,
    ipMaxRequests: 50,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rlPost.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: rateLimitHeaders(rlPost) });
  }

  try {
    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }
    const action = String(body.action || '');
    const guildId = String(body.guildId || '').trim();
    const guildName = String(body.guildName || '').trim();
    const discordInviteUrl = body.discordInviteUrl ? sanitizeHttpUrl(body.discordInviteUrl, 300) : null;
    if (body.discordInviteUrl && String(body.discordInviteUrl).trim() && !discordInviteUrl) {
      return NextResponse.json({ error: 'Discord invite URL must start with http:// or https://' }, { status: 400 });
    }

    if (!guildId || !/^\d{10,30}$/.test(guildId) || !guildName) {
      return NextResponse.json({ error: 'Valid Discord guildId (snowflake) and guildName are required' }, { status: 400 });
    }

    const [discordInt] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'Discord OAuth2')))
      .limit(1);

    if (!discordInt || discordInt.status !== 'connected' || !discordInt.accessToken) {
      return NextResponse.json({ error: 'Connect Discord OAuth2 before binding a guild.' }, { status: 400 });
    }

    // Never treat OAuth login alone as permission to manage a Discord server.
    // Re-verify live Discord Owner / Administrator (0x8) / Manage Guild (0x20) permission.
    let tokenResult = await ensureValidOAuthAccessToken(discordInt, 'discord');
    if (!tokenResult.accessToken) {
      return NextResponse.json(
        { error: tokenResult.error || 'Discord access token invalid. Reconnect Discord OAuth2.' },
        { status: 400 }
      );
    }

    let guildsRes = await fetch('https://discord.com/api/users/@me/guilds', {
      headers: { Authorization: `Bearer ${tokenResult.accessToken}` },
      signal: AbortSignal.timeout(8000),
    });
    if (guildsRes.status === 401) {
      tokenResult = await ensureValidOAuthAccessToken(discordInt, 'discord', true);
      if (tokenResult.accessToken) {
        guildsRes = await fetch('https://discord.com/api/users/@me/guilds', {
          headers: { Authorization: `Bearer ${tokenResult.accessToken}` },
          signal: AbortSignal.timeout(8000),
        });
      }
    }
    if (!guildsRes.ok) {
      await db
        .update(integrations)
        .set({
          status: guildsRes.status === 401 ? 'expired' : 'error',
          lastError: `Discord guilds lookup HTTP ${guildsRes.status}`,
        })
        .where(eq(integrations.id, discordInt.id));
      return NextResponse.json(
        { error: `Discord API returned ${guildsRes.status}. Reconnect Discord OAuth2.` },
        { status: 400 }
      );
    }

    const liveGuilds = (await guildsRes.json().catch(() => [])) as {
      id: string;
      name: string;
      owner?: boolean;
      permissions?: string;
    }[];
    const matchedGuild = Array.isArray(liveGuilds)
      ? liveGuilds.find((g) => String(g.id) === guildId)
      : null;

    if (!matchedGuild || !canManageDiscordGuild(matchedGuild)) {
      return NextResponse.json(
        {
          error:
            'Unauthorized: OAuth login alone does not grant Discord server management permissions. You must be the Discord server Owner or hold Administrator / Manage Server permissions.',
        },
        { status: 403 }
      );
    }

    const verifiedGuildName = String(matchedGuild.name || guildName).slice(0, 120);
    const botClientId = readCleanSecretEnv('DISCORD_BOT_CLIENT_ID') || readCleanSecretEnv('DISCORD_CLIENT_ID');
    const botInviteUrl = botClientId ? buildDiscordBotInviteUrl({ clientId: botClientId, guildId }) : null;

    if (action === 'bind_server') {
      const serverId = parsePositiveInt(body.serverId);
      if (!serverId) {
        return NextResponse.json({ error: 'Valid serverId required' }, { status: 400 });
      }
      const [srv] = await db.select().from(servers).where(eq(servers.id, serverId)).limit(1);
      if (!srv || !(await canManageServerRow(user.id, srv))) {
        return NextResponse.json({ error: 'Server not found or unauthorized' }, { status: 403 });
      }

      const [updatedSrv] = await db
        .update(servers)
        .set({
          discordUrl: discordInviteUrl || srv.discordUrl || `https://discord.com/channels/${guildId}`,
        })
        .where(eq(servers.id, serverId))
        .returning();

      let prevBoundServers: Record<string, { guildId: string; guildName: string }> = {};
      try {
        if (discordInt.config?.boundServersJson) {
          prevBoundServers = JSON.parse(discordInt.config.boundServersJson);
        }
      } catch {
        prevBoundServers = {};
      }
      prevBoundServers[String(serverId)] = { guildId, guildName: verifiedGuildName };

      await db
        .update(integrations)
        .set({
          serverId,
          config: {
            ...discordInt.config,
            boundGuildId: guildId,
            boundGuildName: verifiedGuildName,
            boundServerId: String(serverId),
            boundServersJson: JSON.stringify(prevBoundServers),
          },
          lastSyncAt: new Date(),
        })
        .where(eq(integrations.id, discordInt.id));

      await recordAuditLog({
        actorUserId: user.id,
        action: 'DISCORD_GUILD_BOUND_SERVER',
        targetType: 'server',
        targetId: String(serverId),
        metadata: { guildId, guildName: verifiedGuildName },
      });

      return NextResponse.json({
        ok: true,
        server: { ...updatedSrv, ingestKey: undefined },
        botInviteUrl,
      });
    }

    if (action === 'bind_community') {
      const communityId = parsePositiveInt(body.communityId);
      if (!communityId) {
        return NextResponse.json({ error: 'Valid communityId required' }, { status: 400 });
      }
      const perm = await canModerateCommunity(user.id, communityId);
      if (!perm.exists || !perm.community || !perm.isModerator) {
        return NextResponse.json({ error: 'Community not found or unauthorized' }, { status: 403 });
      }
      const comm = perm.community;

      const resolvedInvite =
        discordInviteUrl ||
        comm.onboardingConfig.applicationUrl ||
        `https://discord.com/channels/${guildId}`;

      const nextOnboarding = {
        ...comm.onboardingConfig,
        applicationUrl: resolvedInvite,
      };

      const nextDiscordConfig = {
        ...(comm.discordConfig || {}),
        guildId,
        guildName: verifiedGuildName,
        inviteUrl: discordInviteUrl || comm.discordConfig?.inviteUrl || resolvedInvite,
      };

      const [updatedComm] = await db
        .update(communities)
        .set({
          onboardingConfig: nextOnboarding,
          discordConfig: nextDiscordConfig,
        })
        .where(eq(communities.id, communityId))
        .returning();

      let prevBoundCommunities: Record<string, { guildId: string; guildName: string }> = {};
      try {
        if (discordInt.config?.boundCommunitiesJson) {
          prevBoundCommunities = JSON.parse(discordInt.config.boundCommunitiesJson);
        }
      } catch {
        prevBoundCommunities = {};
      }
      prevBoundCommunities[String(communityId)] = { guildId, guildName: verifiedGuildName };

      await db
        .update(integrations)
        .set({
          config: {
            ...discordInt.config,
            boundGuildId: guildId,
            boundGuildName: verifiedGuildName,
            boundCommunityId: String(communityId),
            boundCommunitiesJson: JSON.stringify(prevBoundCommunities),
          },
          lastSyncAt: new Date(),
        })
        .where(eq(integrations.id, discordInt.id));

      await recordAuditLog({
        actorUserId: user.id,
        action: 'DISCORD_GUILD_BOUND_COMMUNITY',
        targetType: 'community',
        targetId: String(communityId),
        metadata: { guildId, guildName: verifiedGuildName },
      });

      return NextResponse.json({
        ok: true,
        community: updatedComm,
        botInviteUrl,
      });
    }

    return NextResponse.json({ error: 'Unsupported Discord binding action' }, { status: 400 });
  } catch (err) {
    console.error('Discord sync POST error:', err);
    return NextResponse.json({ error: 'Failed to bind Discord guild' }, { status: 500 });
  }
}
