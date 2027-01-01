import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/src/db/index.ts';
import { campaigns, clipProjects, integrations, posts, servers } from '@/src/db/schema.ts';
import { emitPlatformEvent, recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { getProviderCredentials } from '@/src/lib/oauth.ts';
import { ensureValidOAuthAccessToken, dispatchDiscordAutomationWebhook } from '@/src/lib/integrations.ts';
import { mapTwitchClipToStudioDraft, sanitizeFeaturedMediaLink } from '@/src/lib/integration-utils.ts';
import { canManageServerRow, isModeratorRole } from '@/src/lib/rbac.ts';
import { hasCreatorStudioAccess } from '@/src/lib/billing/entitlements.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';
import { and, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

async function fetchTwitchHelix(path: string, accessToken: string, clientId: string) {
  return fetch(`https://api.twitch.tv/helix/${path}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Client-Id': clientId,
    },
    signal: AbortSignal.timeout(8000),
  });
}

export async function GET(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlGet = await checkEndpointRateLimit({
    operation: 'twitch_sync_get',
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
    const [twitchInt] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'Twitch OAuth')))
      .limit(1);

    if (!twitchInt || twitchInt.status !== 'connected' || !twitchInt.accessToken) {
      return NextResponse.json(
        { error: 'Connect Twitch OAuth2 first to sync live stream telemetry and clips.' },
        { status: 400 }
      );
    }

    const creds = getProviderCredentials('twitch');
    if (!creds.configured) {
      return NextResponse.json(
        { error: 'Twitch connection is temporarily unavailable.' },
        { status: 400 }
      );
    }

    let tokenResult = await ensureValidOAuthAccessToken(twitchInt, 'twitch');
    if (!tokenResult.accessToken) {
      return NextResponse.json(
        { error: tokenResult.error || 'Twitch access token invalid. Reconnect Twitch OAuth2.' },
        { status: 400 }
      );
    }

    let meRes = await fetchTwitchHelix('users', tokenResult.accessToken, creds.clientId);
    if (meRes.status === 401) {
      tokenResult = await ensureValidOAuthAccessToken(twitchInt, 'twitch', true);
      if (tokenResult.accessToken) {
        meRes = await fetchTwitchHelix('users', tokenResult.accessToken, creds.clientId);
      }
    }

    const meJson = await meRes.json().catch(() => ({}));
    const me = meJson?.data?.[0];
    if (!meRes.ok || !me?.id) {
      await db
        .update(integrations)
        .set({
          status: meRes.status === 401 ? 'expired' : 'error',
          lastError: `Twitch Helix API ${meRes.status}`,
        })
        .where(eq(integrations.id, twitchInt.id));
      return NextResponse.json(
        { error: `Twitch API returned ${meRes.status}. Reconnect Twitch OAuth2.` },
        { status: 400 }
      );
    }

    const broadcasterId = String(me.id);
    const [streamRes, clipsRes] = await Promise.all([
      fetchTwitchHelix(`streams?user_id=${encodeURIComponent(broadcasterId)}`, tokenResult.accessToken!, creds.clientId),
      fetchTwitchHelix(`clips?broadcaster_id=${encodeURIComponent(broadcasterId)}&first=8`, tokenResult.accessToken!, creds.clientId),
    ]);

    const partialErrors: string[] = [];
    const streamJson = streamRes.ok ? await streamRes.json().catch(() => null) : null;
    const clipsJson = clipsRes.ok ? await clipsRes.json().catch(() => null) : null;
    if (!streamRes.ok || !streamJson) {
      partialErrors.push(`streams:${streamRes.status}`);
    }
    if (!clipsRes.ok || !clipsJson) {
      partialErrors.push(`clips:${clipsRes.status}`);
    }
    const liveStream = streamJson ? (streamJson?.data?.[0] || null) : null;
    const rawClips = clipsJson && Array.isArray(clipsJson?.data) ? clipsJson.data : null;

    const clips = (rawClips || []).map((c: Record<string, unknown>) => ({
      id: String(c.id || ''),
      title: String(c.title || 'Twitch Clip'),
      url: String(c.url || ''),
      embedUrl: String(c.embed_url || ''),
      broadcasterName: String(c.broadcaster_name || me.display_name || me.login),
      duration: Number(c.duration || 30),
      viewCount: Number(c.view_count || 0),
      thumbnailUrl: String(c.thumbnail_url || ''),
      createdAt: String(c.created_at || ''),
    }));

    const nextConfig: Record<string, string> = {
      ...twitchInt.config,
      target: String(me.login),
      broadcasterType: String(me.broadcaster_type || 'creator'),
      ...(streamJson
        ? {
            streamLive: liveStream ? 'true' : 'false',
            streamTitle: liveStream ? String(liveStream.title || '').slice(0, 140) : '',
            gameName: liveStream ? String(liveStream.game_name || 'Grand Theft Auto V') : '',
            viewerCount: liveStream ? String(liveStream.viewer_count ?? 0) : '0',
          }
        : {}),
      ...(rawClips !== null ? { clipCount: String(clips.length) } : {}),
    };

    const lastError =
      partialErrors.length > 0 ? `Partial Twitch Helix sync failure (${partialErrors.join(', ')})` : null;

    await db
      .update(integrations)
      .set({
        providerAccountId: broadcasterId,
        providerUsername: String(me.login),
        config: nextConfig,
        lastSyncAt: new Date(),
        lastError,
      })
      .where(eq(integrations.id, twitchInt.id));

    return NextResponse.json({
      ok: partialErrors.length === 0,
      degraded: partialErrors.length > 0,
      partialErrors,
      tokenRefreshed: tokenResult.refreshed,
      profile: {
        id: broadcasterId,
        login: String(me.login),
        displayName: String(me.display_name || me.login),
        broadcasterType: String(me.broadcaster_type || 'creator'),
        profileImageUrl: String(me.profile_image_url || ''),
        channelUrl: `https://twitch.tv/${me.login}`,
      },
      stream: streamJson
        ? liveStream
          ? {
              live: true,
              title: String(liveStream.title || ''),
              gameName: String(liveStream.game_name || ''),
              viewerCount: Number(liveStream.viewer_count || 0),
              startedAt: String(liveStream.started_at || ''),
            }
          : { live: false, title: '', gameName: '', viewerCount: 0, startedAt: null }
        : {
            live: nextConfig.streamLive === 'true',
            stale: true,
            title: nextConfig.streamTitle || '',
            gameName: nextConfig.gameName || '',
            viewerCount: Number(nextConfig.viewerCount || 0),
            startedAt: null,
          },
      clips,
    });
  } catch (err) {
    console.error('Twitch sync GET error:', err);
    return NextResponse.json({ error: 'Failed to sync Twitch Helix API' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlPost = await checkEndpointRateLimit({
    operation: 'twitch_sync_post',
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

    if (action === 'import_clip') {
      const studioAccess = await hasCreatorStudioAccess(user);
      if (!studioAccess.allowed) {
        return NextResponse.json(
          { error: studioAccess.reason, upgradeRequired: true, requiredPlan: 'creator' },
          { status: 403 }
        );
      }
      const clip = body.clip || {};
      const verifiedClip = sanitizeFeaturedMediaLink({
        provider: 'twitch',
        mediaType: 'clip',
        url: String(clip.url || body.url || ''),
        title: String(clip.title || body.title || 'Twitch Creator Clip'),
        linkedByUserId: user.id,
      });
      if (!verifiedClip) {
        return NextResponse.json(
          { error: 'Valid https://twitch.tv/... or https://clips.twitch.tv/... clip URL is required.' },
          { status: 400 }
        );
      }
      const clipUrl = verifiedClip.url;
      const draft = mapTwitchClipToStudioDraft({
        id: String(clip.id || 'twitch'),
        title: verifiedClip.title,
        url: clipUrl,
        broadcaster_name: String(clip.broadcasterName || clip.broadcaster_name || user.displayName),
        duration: Number(clip.duration || 30),
      });

      const [created] = await db
        .insert(clipProjects)
        .values({
          ownerId: user.id,
          title: draft.title,
          sourceFilename: draft.sourceFilename,
          aspectRatio: draft.aspectRatio,
          startTime: draft.startTime,
          endTime: draft.endTime,
          subtitleLang: draft.subtitleLang,
          captions: draft.captions,
          status: 'draft',
        })
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'TWITCH_CLIP_IMPORTED',
        targetType: 'clip_project',
        targetId: String(created.id),
        metadata: { sourceUrl: clipUrl },
      });

      return NextResponse.json({ clipProject: created }, { status: 201 });
    }

    if (action === 'announce_live') {
      const [twitchInt] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'Twitch OAuth')))
        .limit(1);

      const lastSyncMs = twitchInt?.lastSyncAt ? new Date(twitchInt.lastSyncAt).getTime() : 0;
      const syncFresh = lastSyncMs > 0 && Date.now() - lastSyncMs <= 180_000;
      const isFlaggedLive = twitchInt?.status === 'connected' && twitchInt.config?.streamLive === 'true';
      const isVerifiedFreshLive = isFlaggedLive && syncFresh;
      const isManualOverride = body.manualOverride === true;

      if (!isVerifiedFreshLive && !isManualOverride) {
        return NextResponse.json(
          {
            error: isFlaggedLive && !syncFresh
              ? 'Cached Twitch live state is stale (>3 min old). Refresh Twitch telemetry first or explicitly confirm a manual unverified announcement.'
              : 'Twitch channel is not currently verified as LIVE. Sync your stream state first or explicitly confirm a manual announcement.',
            code: isFlaggedLive && !syncFresh ? 'TWITCH_STATE_STALE' : 'TWITCH_NOT_LIVE',
            stale: Boolean(isFlaggedLive && !syncFresh),
            lastSyncAt: twitchInt?.lastSyncAt ? new Date(twitchInt.lastSyncAt).toISOString() : null,
          },
          { status: 409 }
        );
      }

      const rawChannel = twitchInt?.providerUsername || String(body.channelLogin || user.handle);
      const channelLogin = rawChannel.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 40) || 'creator';
      const streamUrl = `https://twitch.tv/${channelLogin}`;
      const streamTitle = String(
        body.streamTitle || twitchInt?.config?.streamTitle || `${user.displayName} is LIVE on FiveM`
      ).slice(0, 140);
      const gameName = String(body.gameName || twitchInt?.config?.gameName || 'Grand Theft Auto V');

      let targetServerId: number | null = null;
      if (body.serverId !== undefined && body.serverId !== null && String(body.serverId).trim() !== '') {
        targetServerId = parsePositiveInt(body.serverId);
        if (!targetServerId) {
          return NextResponse.json({ error: 'Valid serverId required.' }, { status: 400 });
        }
        const [srv] = await db.select().from(servers).where(eq(servers.id, targetServerId)).limit(1);
        if (!srv || !(await canManageServerRow(user.id, srv))) {
          return NextResponse.json({ error: 'Server not found or unauthorized.' }, { status: 403 });
        }
      }

      const webhookResult = await dispatchDiscordAutomationWebhook({
        userId: user.id,
        serverId: targetServerId,
        eventKey: 'twitch_go_live',
          title: isVerifiedFreshLive
            ? `LIVE ON TWITCH: ${channelLogin}`
            : `STREAM ANNOUNCEMENT (UNVERIFIED): ${channelLogin}`,
        description: `${streamTitle}\nWatch live: ${streamUrl}`,
        url: streamUrl,
        color: 9520895,
        fields: [
          { name: 'Category', value: gameName, inline: true },
          { name: 'Creator', value: `@${user.handle}`, inline: true },
          { name: 'Verification', value: isVerifiedFreshLive ? 'Helix Verified' : 'Manual Override', inline: true },
        ],
      });

      let socialPost = null;
      if (body.alsoPostSocial !== false) {
        const [createdPost] = await db
          .insert(posts)
          .values({
            authorId: user.id,
            channel: 'Creator Streams',
            postType: 'stream_update',
            title: isVerifiedFreshLive
              ? `LIVE on Twitch: ${streamTitle}`
              : `Twitch Stream (Unverified): ${streamTitle}`,
            content: `${user.displayName} ${isVerifiedFreshLive ? 'just went live' : 'posted a manual stream announcement'} playing ${gameName}. Tune in at ${streamUrl}`,
            mediaUrl: streamUrl,
            hashtags: ['#Twitch', '#FiveM', '#SIDEQUEST'],
            visibility: 'public',
          })
          .returning();
        socialPost = createdPost;

        await emitPlatformEvent({
          eventType: 'CommunityPostPublished',
          actorId: user.id,
          entityType: 'post',
          entityId: String(createdPost.id),
          payload: { source: 'twitch_go_live', channelLogin, verifiedLive: isVerifiedFreshLive },
        });
      }

      return NextResponse.json({
        ok: true,
        verifiedLive: isVerifiedFreshLive,
        manualOverride: !isVerifiedFreshLive,
        streamUrl,
        discordDelivered: webhookResult.delivered,
        discordSkippedReason: webhookResult.skippedReason,
        socialPost,
      });
    }

    if (action === 'link_campaign') {
      const campaignId = parsePositiveInt(body.campaignId);
      if (!campaignId) {
        return NextResponse.json({ error: 'Valid campaignId is required.' }, { status: 400 });
      }
      const [camp] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
      if (!camp) {
        return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
      }
      if (camp.creatorId !== user.id && !isModeratorRole(user.roles)) {
        return NextResponse.json(
          { error: 'Only the campaign owner can link featured Twitch streams or clips.' },
          { status: 403 }
        );
      }

      const featured = sanitizeFeaturedMediaLink({
        provider: 'twitch',
        mediaType: body.mediaType === 'clip' ? 'clip' : 'stream',
        url: String(body.url || ''),
        title: String(body.title || ''),
        thumbnailUrl: typeof body.thumbnailUrl === 'string' ? body.thumbnailUrl : null,
        linkedByUserId: user.id,
      });
      if (!featured) {
        return NextResponse.json(
          { error: 'Provide a valid https://twitch.tv/... or https://clips.twitch.tv/... URL.' },
          { status: 400 }
        );
      }

      const [updated] = await db
        .update(campaigns)
        .set({ featuredMedia: featured })
        .where(eq(campaigns.id, campaignId))
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'TWITCH_CAMPAIGN_LINKED',
        targetType: 'campaign',
        targetId: String(campaignId),
        metadata: { url: featured.url, mediaType: featured.mediaType },
      });

      return NextResponse.json({ ok: true, campaign: updated, featuredMedia: featured });
    }

    return NextResponse.json({ error: 'Unsupported Twitch integration action' }, { status: 400 });
  } catch (err) {
    console.error('Twitch sync POST error:', err);
    return NextResponse.json({ error: 'Failed to process Twitch integration action' }, { status: 500 });
  }
}
