import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/src/db/index.ts';
import { communities, integrations, notifications, users } from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { ensureValidOAuthAccessToken } from '@/src/lib/integrations.ts';
import { buildDiscordBotInviteUrl, canManageDiscordGuild } from '@/src/lib/integration-utils.ts';
import { canModerateCommunity } from '@/src/lib/rbac.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { readCleanSecretEnv } from '@/src/lib/secrets.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';
import { and, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

function getDiscordBotEnv() {
  const botToken = readCleanSecretEnv('DISCORD_BOT_TOKEN');
  const botClientId = readCleanSecretEnv('DISCORD_BOT_CLIENT_ID') || readCleanSecretEnv('DISCORD_CLIENT_ID');
  return {
    botToken,
    botClientId,
    botConfigured: Boolean(botToken),
    clientIdConfigured: Boolean(botClientId),
  };
}

async function verifyLiveDiscordGuildManager(userId: number, guildId: string): Promise<{
  allowed: boolean;
  reason?: string;
}> {
  const [discordInt] = await db
    .select()
    .from(integrations)
    .where(and(eq(integrations.userId, userId), eq(integrations.provider, 'Discord OAuth2')))
    .limit(1);

  if (!discordInt || discordInt.status !== 'connected' || !discordInt.accessToken) {
    return { allowed: false, reason: 'Connect Discord OAuth2 first to verify guild management permissions.' };
  }

  let tokenRes = await ensureValidOAuthAccessToken(discordInt, 'discord');
  if (!tokenRes.accessToken) {
    return { allowed: false, reason: tokenRes.error || 'Discord OAuth2 token expired. Reconnect Discord.' };
  }

  let guildsRes = await fetch('https://discord.com/api/users/@me/guilds', {
    headers: { Authorization: `Bearer ${tokenRes.accessToken}` },
    signal: AbortSignal.timeout(8000),
  });
  if (guildsRes.status === 401) {
    tokenRes = await ensureValidOAuthAccessToken(discordInt, 'discord', true);
    if (tokenRes.accessToken) {
      guildsRes = await fetch('https://discord.com/api/users/@me/guilds', {
        headers: { Authorization: `Bearer ${tokenRes.accessToken}` },
        signal: AbortSignal.timeout(8000),
      });
    }
  }
  if (!guildsRes.ok) {
    return { allowed: false, reason: `Discord API returned HTTP ${guildsRes.status}. Reconnect Discord OAuth2.` };
  }

  const rawGuilds = (await guildsRes.json().catch(() => [])) as {
    id: string;
    owner?: boolean;
    permissions?: string;
  }[];
  const match = Array.isArray(rawGuilds) ? rawGuilds.find((g) => String(g.id) === guildId) : null;
  if (!match || !canManageDiscordGuild(match)) {
    return {
      allowed: false,
      reason:
        'Unauthorized: Discord OAuth login alone does not allow Bot control. You need Owner, Administrator (0x8), or Manage Guild (0x20) on that Discord server.',
    };
  }
  return { allowed: true };
}

export async function GET(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rl = await checkEndpointRateLimit({
    operation: 'discord_bot_get',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 60,
    ipMaxRequests: 120,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: rateLimitHeaders(rl) });
  }

  const communityId = parsePositiveInt(req.nextUrl.searchParams.get('communityId'));
  if (!communityId) {
    return NextResponse.json({ error: 'Valid communityId query parameter is required.' }, { status: 400 });
  }
  const perm = await canModerateCommunity(user.id, communityId);
  if (!perm.exists || !perm.community || !perm.isModerator) {
    return NextResponse.json({ error: 'Community not found or unauthorized' }, { status: 403 });
  }

  const env = getDiscordBotEnv();
  const cfg = perm.community.discordConfig || {};
  const inviteUrl = env.botClientId
    ? buildDiscordBotInviteUrl({ clientId: env.botClientId, guildId: cfg.guildId || undefined })
    : null;

  let nextCfg = { ...cfg };
  if (env.botToken && cfg.botConsentGranted && cfg.guildId && /^\d{10,30}$/.test(cfg.guildId)) {
    try {
      const guildRes = await fetch(
        `https://discord.com/api/v10/guilds/${encodeURIComponent(cfg.guildId)}?with_counts=true`,
        { headers: { Authorization: `Bot ${env.botToken}` }, signal: AbortSignal.timeout(8000) }
      );
      if (guildRes.ok) {
        const gJson = (await guildRes.json().catch(() => ({}))) as Record<string, unknown>;
        nextCfg = {
          ...nextCfg,
          botPresent: true,
          guildName: String(gJson.name || nextCfg.guildName || ''),
          memberCount:
            typeof gJson.approximate_member_count === 'number'
              ? gJson.approximate_member_count
              : nextCfg.memberCount ?? null,
        };
      } else if (guildRes.status === 403 || guildRes.status === 404) {
        nextCfg = { ...nextCfg, botPresent: false };
      }
    } catch {
      // Preserve last known state if transient network failure occurs
    }
  }

  return NextResponse.json({
    ok: true,
    botConfigured: env.botConfigured,
    clientIdConfigured: env.clientIdConfigured,
    missingEnvVars: env.botConfigured ? [] : ['DISCORD_BOT_TOKEN'],
    inviteUrl,
    discordConfig: nextCfg,
  });
}

export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rl = await checkEndpointRateLimit({
    operation: 'discord_bot_post',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 25,
    ipMaxRequests: 50,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: rateLimitHeaders(rl) });
  }

  try {
    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }
    const action = String(body.action || '').trim();
    const communityId = parsePositiveInt(body.communityId);
    if (!communityId) {
      return NextResponse.json({ error: 'Valid communityId is required.' }, { status: 400 });
    }

    const perm = await canModerateCommunity(user.id, communityId);
    if (!perm.exists || !perm.community || !perm.isModerator) {
      return NextResponse.json({ error: 'Community not found or unauthorized' }, { status: 403 });
    }
    const comm = perm.community;
    const cfg = comm.discordConfig || {};
    const env = getDiscordBotEnv();

    if (action === 'grant_consent' || action === 'revoke_consent') {
      if (action === 'grant_consent') {
        if (!cfg.guildId) {
          return NextResponse.json(
            { error: 'Bind a manageable Discord Guild to this community before granting Bot consent.' },
            { status: 400 }
          );
        }
        const livePerm = await verifyLiveDiscordGuildManager(user.id, cfg.guildId);
        if (!livePerm.allowed) {
          return NextResponse.json({ error: livePerm.reason || 'Unauthorized guild access' }, { status: 403 });
        }
      }

      const nextCfg = {
        ...cfg,
        botConsentGranted: action === 'grant_consent',
        botConsentByUserId: action === 'grant_consent' ? user.id : null,
        botConsentAt: action === 'grant_consent' ? new Date().toISOString() : null,
        ...(action === 'revoke_consent' ? { botPresent: false } : {}),
      };

      const [updatedComm] = await db
        .update(communities)
        .set({ discordConfig: nextCfg })
        .where(eq(communities.id, communityId))
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: action === 'grant_consent' ? 'DISCORD_BOT_CONSENT_GRANTED' : 'DISCORD_BOT_CONSENT_REVOKED',
        targetType: 'community',
        targetId: String(communityId),
        metadata: { guildId: cfg.guildId || null },
      });

      return NextResponse.json({
        ok: true,
        community: updatedComm,
        discordConfig: updatedComm.discordConfig,
        inviteUrl: env.botClientId
          ? buildDiscordBotInviteUrl({ clientId: env.botClientId, guildId: cfg.guildId || undefined })
          : null,
      });
    }

    if (action === 'sync_guild') {
      if (!cfg.guildId || !/^\d{10,30}$/.test(cfg.guildId) || !cfg.botConsentGranted) {
        return NextResponse.json(
          { error: 'Bind a valid Discord Guild and grant explicit Owner/Admin Bot consent first.' },
          { status: 400 }
        );
      }
      if (!env.botToken) {
        return NextResponse.json(
          { error: 'DISCORD_BOT_TOKEN is not configured on this server. Add it in Secrets to sync Discord Bot data.' },
          { status: 400 }
        );
      }

      const livePerm = await verifyLiveDiscordGuildManager(user.id, cfg.guildId);
      if (!livePerm.allowed) {
        return NextResponse.json({ error: livePerm.reason || 'Unauthorized guild access' }, { status: 403 });
      }

      const authHeader = { Authorization: `Bot ${env.botToken}` };
      const [gRes, chRes, rolesRes] = await Promise.all([
        fetch(`https://discord.com/api/v10/guilds/${encodeURIComponent(cfg.guildId)}?with_counts=true`, { headers: authHeader, signal: AbortSignal.timeout(8000) }),
        fetch(`https://discord.com/api/v10/guilds/${encodeURIComponent(cfg.guildId)}/channels`, { headers: authHeader, signal: AbortSignal.timeout(8000) }),
        fetch(`https://discord.com/api/v10/guilds/${encodeURIComponent(cfg.guildId)}/roles`, { headers: authHeader, signal: AbortSignal.timeout(8000) }),
      ]);

      if (!gRes.ok) {
        const msg =
          gRes.status === 403 || gRes.status === 404
            ? 'Bot is not present in this Discord server yet. Use the Bot Invite URL first.'
            : `Discord Bot API returned HTTP ${gRes.status}.`;
        await db
          .update(communities)
          .set({ discordConfig: { ...cfg, botPresent: false } })
          .where(eq(communities.id, communityId));
        return NextResponse.json({ error: msg }, { status: 400 });
      }

      const gJson = (await gRes.json().catch(() => ({}))) as Record<string, unknown>;
      const rawChannels = chRes.ok ? ((await chRes.json().catch(() => [])) as Record<string, unknown>[]) : [];
      const rawRoles = rolesRes.ok ? ((await rolesRes.json().catch(() => [])) as Record<string, unknown>[]) : [];

      const textChannels = (Array.isArray(rawChannels) ? rawChannels : [])
        .filter((c) => c.type === 0 || c.type === 5)
        .slice(0, 40)
        .map((c) => ({ id: String(c.id), name: String(c.name || 'channel') }));

      const roles = (Array.isArray(rawRoles) ? rawRoles : [])
        .filter((r) => String(r.name || '') !== '@everyone')
        .slice(0, 40)
        .map((r) => ({ id: String(r.id), name: String(r.name || 'role') }));

      const nextCfg = {
        ...cfg,
        botPresent: true,
        guildName: String(gJson.name || cfg.guildName || ''),
        channels: textChannels,
        roles,
        memberCount:
          typeof gJson.approximate_member_count === 'number'
            ? gJson.approximate_member_count
            : cfg.memberCount ?? null,
        lastBotSyncAt: new Date().toISOString(),
      };

      const [updatedComm] = await db
        .update(communities)
        .set({ discordConfig: nextCfg })
        .where(eq(communities.id, communityId))
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'DISCORD_BOT_SYNCED',
        targetType: 'community',
        targetId: String(communityId),
        metadata: {
          guildId: cfg.guildId,
          channelCount: textChannels.length,
          roleCount: roles.length,
        },
      });

      return NextResponse.json({
        ok: true,
        community: updatedComm,
        discordConfig: updatedComm.discordConfig,
      });
    }

    if (action === 'post_announcement') {
      if (!cfg.guildId || !cfg.botConsentGranted) {
        return NextResponse.json(
          { error: 'Bind a Discord Guild and grant explicit Bot consent first.' },
          { status: 400 }
        );
      }
      if (!env.botToken) {
        return NextResponse.json(
          { error: 'DISCORD_BOT_TOKEN is not configured in server secrets.' },
          { status: 400 }
        );
      }

      const channelId = String(body.channelId || cfg.announcementChannelId || '').trim();
      const message = String(body.message || '').trim().slice(0, 1500);
      if (!/^\d{10,30}$/.test(channelId) || message.length < 3) {
        return NextResponse.json(
          { error: 'Select a synced Discord channel and enter an announcement message (min 3 characters).' },
          { status: 400 }
        );
      }

      const syncedChannel = (cfg.channels || []).find((ch) => ch.id === channelId);
      if ((cfg.channels || []).length > 0 && !syncedChannel) {
        return NextResponse.json(
          { error: 'Selected channel is not part of the synced Discord guild.' },
          { status: 403 }
        );
      }

      const livePerm = await verifyLiveDiscordGuildManager(user.id, cfg.guildId);
      if (!livePerm.allowed) {
        return NextResponse.json({ error: livePerm.reason || 'Unauthorized guild access' }, { status: 403 });
      }

      const postRes = await fetch(`https://discord.com/api/v10/channels/${encodeURIComponent(channelId)}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bot ${env.botToken}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          content: `[SIDEQUEST · ${comm.name}] ${message}`,
          allowed_mentions: { parse: [] },
        }),
      });
      const postJson = (await postRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (!postRes.ok) {
        return NextResponse.json(
          { error: String(postJson.message || `Discord Bot failed to post (${postRes.status})`) },
          { status: 400 }
        );
      }

      const nextCfg = {
        ...cfg,
        botPresent: true,
        announcementChannelId: channelId,
        announcementChannelName: syncedChannel?.name || cfg.announcementChannelName || null,
      };
      const [updatedComm] = await db
        .update(communities)
        .set({ discordConfig: nextCfg })
        .where(eq(communities.id, communityId))
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'DISCORD_BOT_ANNOUNCEMENT_SENT',
        targetType: 'community',
        targetId: String(communityId),
        metadata: { guildId: cfg.guildId, channelId, messageId: postJson.id || null },
      });

      const [ownerRow] = await db.select().from(users).where(eq(users.id, comm.ownerId)).limit(1);
      if (ownerRow && ownerRow.id !== user.id) {
        await db.insert(notifications).values({
          userId: ownerRow.id,
          type: 'discord_bot',
          title: `Discord Bot Announcement Posted in ${comm.name}`,
          body: `${user.displayName} sent an announcement to #${syncedChannel?.name || channelId}.`,
          linkPath: '/',
        });
      }

      return NextResponse.json({
        ok: true,
        messageId: postJson.id || null,
        community: updatedComm,
        discordConfig: updatedComm.discordConfig,
      });
    }

    return NextResponse.json({ error: 'Unsupported Discord Bot action' }, { status: 400 });
  } catch (err) {
    console.error('Discord bot POST error:', err);
    return NextResponse.json({ error: 'Failed to process Discord Bot action' }, { status: 500 });
  }
}
