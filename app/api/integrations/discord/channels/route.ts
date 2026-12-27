import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { discordChannelMappings } from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import {
  DISCORD_BOT_PERMISSION_DISCLOSURE,
  DISCORD_CHANNEL_PURPOSES,
  SIDEQUEST_DISCORD_COMMANDS,
} from '@/src/lib/discord-commands.ts';
import { canModerateCommunity } from '@/src/lib/rbac.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { and, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

const VALID_PURPOSES = new Set<string>(DISCORD_CHANNEL_PURPOSES.map((p) => p.key));

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlGet = await checkEndpointRateLimit({
    operation: 'discord_channels_get',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 60,
    ipMaxRequests: 120,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rlGet.allowed) {
    return NextResponse.json(
      { error: rlGet.backend === 'unavailable' ? 'Rate limiting service unavailable.' : 'Rate limit exceeded.' },
      { status: rlGet.backend === 'unavailable' ? 503 : 429, headers: rateLimitHeaders(rlGet) }
    );
  }
  const communityId = parsePositiveInt(req.nextUrl.searchParams.get('communityId'));
  if (!communityId) {
    return NextResponse.json({
      ok: true,
      mappings: [],
      purposes: DISCORD_CHANNEL_PURPOSES,
      commands: SIDEQUEST_DISCORD_COMMANDS,
      permissionsDisclosure: DISCORD_BOT_PERMISSION_DISCLOSURE,
    });
  }
  const perm = await canModerateCommunity(user.id, communityId);
  if (!perm.exists || !perm.isModerator) {
    return NextResponse.json({ error: 'Community not found or unauthorized' }, { status: 403 });
  }
  try {
    const mappings = await db
      .select()
      .from(discordChannelMappings)
      .where(eq(discordChannelMappings.communityId, communityId));
    return NextResponse.json({
      ok: true,
      mappings,
      purposes: DISCORD_CHANNEL_PURPOSES,
      commands: SIDEQUEST_DISCORD_COMMANDS,
      permissionsDisclosure: DISCORD_BOT_PERMISSION_DISCLOSURE,
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        {
          ok: true,
          mappings: [],
          setupRequired: true,
          migrationHint: 'Run supabase/migrations/0017_connect_growth_studio.sql',
          purposes: DISCORD_CHANNEL_PURPOSES,
          commands: SIDEQUEST_DISCORD_COMMANDS,
          permissionsDisclosure: DISCORD_BOT_PERMISSION_DISCLOSURE,
        },
        { status: 200 }
      );
    }
    logRouteError('Discord channel mappings GET failed', err);
    return NextResponse.json({ error: 'Failed to load channel mappings' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlPost = await checkEndpointRateLimit({
    operation: 'discord_channels_post',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 30,
    ipMaxRequests: 60,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rlPost.allowed) {
    return NextResponse.json(
      { error: rlPost.backend === 'unavailable' ? 'Rate limiting service unavailable.' : 'Rate limit exceeded.' },
      { status: rlPost.backend === 'unavailable' ? 503 : 429, headers: rateLimitHeaders(rlPost) }
    );
  }
  const body = await parseJsonBody(req);
  if (!body) {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }
  const communityId = parsePositiveInt(body.communityId);
  const purpose = String(body.purpose || '').trim();
  const channelId = String(body.channelId || '').trim();
  const channelName = String(body.channelName || '').trim().slice(0, 80);
  const enabled = body.enabled !== false;

  if (!communityId || !VALID_PURPOSES.has(purpose)) {
    return NextResponse.json({ error: 'Valid communityId and channel purpose are required.' }, { status: 400 });
  }
  if (!/^\d{10,30}$/.test(channelId)) {
    return NextResponse.json({ error: 'channelId must be a valid Discord snowflake (10-30 digits).' }, { status: 400 });
  }

  const perm = await canModerateCommunity(user.id, communityId);
  if (!perm.exists || !perm.community || !perm.isModerator) {
    return NextResponse.json({ error: 'Community not found or unauthorized' }, { status: 403 });
  }
  const guildId = perm.community.discordConfig?.guildId;
  if (!guildId) {
    return NextResponse.json(
      { error: 'Bind a manageable Discord guild to this community before mapping channels.' },
      { status: 400 }
    );
  }
  const syncedChannels = perm.community.discordConfig?.channels || [];
  if (syncedChannels.length === 0) {
    return NextResponse.json(
      {
        error:
          'Sync your Discord guild channels before mapping a channel purpose so channel ownership can be verified.',
      },
      { status: 400 }
    );
  }
  if (!syncedChannels.some((ch) => ch.id === channelId)) {
    return NextResponse.json(
      { error: 'Selected channel is not part of this community’s synced Discord guild.' },
      { status: 403 }
    );
  }

  try {
    const [existing] = await db
      .select()
      .from(discordChannelMappings)
      .where(and(eq(discordChannelMappings.communityId, communityId), eq(discordChannelMappings.purpose, purpose)))
      .limit(1);

    let saved;
    if (existing) {
      const [updated] = await db
        .update(discordChannelMappings)
        .set({ guildId, channelId, channelName, enabled, updatedByUserId: user.id, updatedAt: new Date() })
        .where(eq(discordChannelMappings.id, existing.id))
        .returning();
      saved = updated;
    } else {
      const [inserted] = await db
        .insert(discordChannelMappings)
        .values({
          communityId,
          guildId,
          purpose,
          channelId,
          channelName,
          enabled,
          updatedByUserId: user.id,
        })
        .returning();
      saved = inserted;
    }

    await recordAuditLog({
      actorUserId: user.id,
      action: 'DISCORD_CHANNEL_MAPPING_SAVED',
      targetType: 'community',
      targetId: String(communityId),
      metadata: { purpose, channelId, enabled },
    });

    return NextResponse.json({ ok: true, mapping: saved });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Run migration 0017_connect_growth_studio.sql to enable channel mappings.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Discord channel mapping POST failed', err);
    return NextResponse.json({ error: 'Failed to save channel mapping' }, { status: 500 });
  }
}
