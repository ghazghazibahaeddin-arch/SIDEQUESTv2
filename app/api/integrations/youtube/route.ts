import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/src/db/index.ts';
import {
  campaigns,
  clipProjects,
  communities,
  communityMembers,
  posts,
  youtubeConnections,
  youtubeQuotaLogs,
  youtubeTranscripts,
} from '@/src/db/schema.ts';
import { emitPlatformEvent, recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { hasCreatorStudioAccess } from '@/src/lib/billing/entitlements.ts';
import { decryptSecret, encryptSecret } from '@/src/lib/crypto-vault.ts';
import { mapYoutubeVideoToClipStudioDraft, sanitizeFeaturedMediaLink } from '@/src/lib/integration-utils.ts';
import { canModerateCommunity, isModeratorRole } from '@/src/lib/rbac.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';
import {
  extractYoutubeVideoId,
  fetchMyYoutubeChannel,
  fetchPlaylistVideos,
  getYoutubeCredentials,
  refreshYoutubeAccessToken,
  searchYoutubeCatalog,
} from '@/src/lib/youtube.ts';
import { and, desc, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlGet = await checkEndpointRateLimit({
    operation: 'youtube_get',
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
    const query = (req.nextUrl.searchParams.get('q') || '').trim();
    const creds = getYoutubeCredentials();

    const [conns, transcripts] = await Promise.all([
      db
        .select()
        .from(youtubeConnections)
        .where(eq(youtubeConnections.userId, user.id))
        .orderBy(desc(youtubeConnections.updatedAt)),
      db
        .select()
        .from(youtubeTranscripts)
        .where(eq(youtubeTranscripts.userId, user.id))
        .orderBy(desc(youtubeTranscripts.createdAt)),
    ]);

    const rawConnectionIdParam = req.nextUrl.searchParams.get('connectionId');
    const requestedConnectionId = rawConnectionIdParam ? parsePositiveInt(rawConnectionIdParam) : null;
    if (rawConnectionIdParam && !requestedConnectionId) {
      return NextResponse.json({ error: 'Invalid connectionId parameter.' }, { status: 400 });
    }
    const requestedConn = requestedConnectionId
      ? conns.find((c) => c.id === requestedConnectionId && c.status !== 'disconnected') || null
      : null;
    if (requestedConnectionId && !requestedConn) {
      return NextResponse.json(
        { error: 'Requested YouTube channel connection was not found or is disconnected.' },
        { status: 404 }
      );
    }
    const activeConn = requestedConnectionId
      ? requestedConn
      : conns.find((c) => c.status !== 'disconnected') || null;
    const todayKey = new Date().toISOString().slice(0, 10);
    let usageTelemetryDelayed = false;
    const logYoutubeQuotaUsage = async (endpoint: string, unitsUsed: number, cachedHit = false) => {
      try {
        await db.insert(youtubeQuotaLogs).values({
          userId: user.id,
          endpoint,
          unitsUsed,
          dayKey: todayKey,
          cachedHit,
        });
      } catch {
        usageTelemetryDelayed = true;
      }
    };
    let accessToken: string | null = null;

    if (activeConn) {
      try {
        accessToken = activeConn.encryptedAccessToken
          ? decryptSecret(activeConn.encryptedAccessToken)
          : '';
      } catch {
        accessToken = '';
      }
      const expired =
        Boolean(activeConn.tokenExpiresAt) &&
        new Date(activeConn.tokenExpiresAt!).getTime() - Date.now() < 60_000;

      if (!accessToken || expired) {
        if (activeConn.encryptedRefreshToken) {
          const refreshed = await refreshYoutubeAccessToken(activeConn.encryptedRefreshToken);
          if (refreshed.ok && refreshed.accessToken) {
            accessToken = refreshed.accessToken;
            await db
              .update(youtubeConnections)
              .set({
                encryptedAccessToken: encryptSecret(accessToken),
                tokenExpiresAt: new Date(Date.now() + (refreshed.expiresInSec || 3600) * 1000),
                status: 'connected',
                lastError: null,
                updatedAt: new Date(),
              })
              .where(eq(youtubeConnections.id, activeConn.id));
          } else {
            await db
              .update(youtubeConnections)
              .set({
                status: 'expired',
                lastError: 'YouTube authorization expired. Please reconnect your channel.',
                updatedAt: new Date(),
              })
              .where(eq(youtubeConnections.id, activeConn.id));
            accessToken = null;
          }
        } else {
          // Expired or unreadable token with NO refresh token: do NOT send stale token to Google API
          await db
            .update(youtubeConnections)
            .set({
              status: 'expired',
              lastError: 'YouTube authorization expired. Please reconnect your channel.',
              updatedAt: new Date(),
            })
            .where(eq(youtubeConnections.id, activeConn.id));
          accessToken = null;
        }
      }
    }

    let channelVideos = [] as Awaited<ReturnType<typeof fetchPlaylistVideos>>;
    let searchResults = [] as Awaited<ReturnType<typeof searchYoutubeCatalog>>;
    let apiError: string | null = null;

    if (activeConn && accessToken) {
      try {
        const refreshedChannel = await fetchMyYoutubeChannel(accessToken);
        await logYoutubeQuotaUsage('channels.list', 1);
        await db
          .update(youtubeConnections)
          .set({
            channelTitle: refreshedChannel.channelTitle,
            subscriberCount: refreshedChannel.subscriberCount,
            videoCount: refreshedChannel.videoCount,
            uploadsPlaylistId: refreshedChannel.uploadsPlaylistId,
            status: 'connected',
            lastSyncAt: new Date(),
            lastError: null,
            updatedAt: new Date(),
          })
          .where(eq(youtubeConnections.id, activeConn.id));

        if (refreshedChannel.uploadsPlaylistId) {
          channelVideos = await fetchPlaylistVideos({
            uploadsPlaylistId: refreshedChannel.uploadsPlaylistId,
            accessToken,
            maxResults: 12,
          });
          await logYoutubeQuotaUsage('playlistItems.list', 1);
        }
      } catch (err) {
        apiError = err instanceof Error ? err.message : 'YouTube Data API error';
        const isExpiredErr = /401|invalid|expired|revoked/i.test(apiError);
        await db
          .update(youtubeConnections)
          .set({
            status: isExpiredErr ? 'expired' : 'error',
            lastError: apiError.slice(0, 200),
            updatedAt: new Date(),
          })
          .where(eq(youtubeConnections.id, activeConn.id));
      }
    }

    if (query) {
      if (accessToken || creds.apiKey) {
        try {
          searchResults = await searchYoutubeCatalog({
            query,
            accessToken,
            apiKey: creds.apiKey || null,
            maxResults: 8,
          });
          await logYoutubeQuotaUsage('search.list', 100);
        } catch (err) {
          apiError = err instanceof Error ? err.message : 'YouTube search error';
        }
      } else {
        apiError = 'Connect your YouTube channel first to search videos.';
      }
    }

    const safeConns = conns.map((c) => ({
      id: c.id,
      userId: c.userId,
      channelId: c.channelId,
      channelTitle: c.channelTitle,
      channelCustomUrl: c.channelCustomUrl,
      thumbnailUrl: c.thumbnailUrl,
      subscriberCount: c.subscriberCount,
      videoCount: c.videoCount,
      uploadsPlaylistId: c.uploadsPlaylistId,
      grantedScopes: c.grantedScopes,
      status: c.status,
      lastSyncAt: c.lastSyncAt,
      lastError: c.lastError,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    }));

    return NextResponse.json({
      ok: true,
      oauthConfigured: creds.oauthConfigured,
      apiKeyConfigured: creds.apiKeyConfigured,
      callbackUrls: creds.callbackUrls,
      connections: safeConns,
      videos: channelVideos,
      searchResults,
      transcripts,
      apiError,
      usageTelemetryDelayed,
    });
  } catch (err) {
    console.error('YouTube GET error:', err);
    return NextResponse.json({ error: 'Failed to load YouTube channel data' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlPost = await checkEndpointRateLimit({
    operation: 'youtube_post',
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
    const action = String(body.action || '').trim();
    const rawVideoUrl = String(body.url || body.videoUrl || '').trim();
    const parsedVideoId = extractYoutubeVideoId(String(body.videoId || rawVideoUrl || ''));
    const canonicalVideoUrl =
      rawVideoUrl || (parsedVideoId ? `https://www.youtube.com/watch?v=${parsedVideoId}` : '');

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
          { error: 'Only the campaign owner can link featured YouTube videos.' },
          { status: 403 }
        );
      }

      const featured = sanitizeFeaturedMediaLink({
        provider: 'youtube',
        mediaType: 'video',
        url: canonicalVideoUrl,
        title: String(body.title || body.videoTitle || 'YouTube Showcase'),
        videoId: parsedVideoId,
        thumbnailUrl: typeof body.thumbnailUrl === 'string' ? body.thumbnailUrl : null,
        linkedByUserId: user.id,
      });
      if (!featured) {
        return NextResponse.json(
          { error: 'Provide a valid https://youtube.com or https://youtu.be video URL.' },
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
        action: 'YOUTUBE_CAMPAIGN_LINKED',
        targetType: 'campaign',
        targetId: String(campaignId),
        metadata: { videoId: parsedVideoId || null, url: featured.url },
      });

      return NextResponse.json({ ok: true, campaign: updated, featuredMedia: featured });
    }

    if (action === 'link_community') {
      const communityId = parsePositiveInt(body.communityId);
      if (!communityId) {
        return NextResponse.json({ error: 'Valid communityId is required.' }, { status: 400 });
      }
      const [comm] = await db.select().from(communities).where(eq(communities.id, communityId)).limit(1);
      if (!comm) {
        return NextResponse.json({ error: 'Community not found' }, { status: 404 });
      }
      const perm = await canModerateCommunity(user.id, communityId);
      const [mem] = await db
        .select()
        .from(communityMembers)
        .where(and(eq(communityMembers.communityId, communityId), eq(communityMembers.userId, user.id)))
        .limit(1);
      if (!perm.isModerator && (!mem || mem.status !== 'active')) {
        return NextResponse.json(
          { error: 'Join this community as an active member first before sharing YouTube videos.' },
          { status: 403 }
        );
      }

      const featured = sanitizeFeaturedMediaLink({
        provider: 'youtube',
        mediaType: 'video',
        url: canonicalVideoUrl,
        title: String(body.title || body.videoTitle || 'YouTube Video'),
        videoId: parsedVideoId,
        thumbnailUrl: typeof body.thumbnailUrl === 'string' ? body.thumbnailUrl : null,
        linkedByUserId: user.id,
      });
      if (!featured) {
        return NextResponse.json(
          { error: 'Provide a valid https://youtube.com or https://youtu.be video URL.' },
          { status: 400 }
        );
      }

      const channelTitle = String(body.channelTitle || '').trim().slice(0, 80);
      const [createdPost] = await db
        .insert(posts)
        .values({
          authorId: user.id,
          communityId,
          channel: 'Showcase',
          postType: 'video_showcase',
          title: featured.title,
          content: `${channelTitle ? `${channelTitle} · ` : ''}Shared YouTube video: ${featured.url}`,
          mediaUrl: featured.url,
          hashtags: ['#YouTube', '#SIDEQUEST'],
          linkedEntityType: 'youtube_video',
          linkedEntityId: parsedVideoId || featured.url.slice(0, 64),
          linkedEntityLabel: featured.title,
          visibility: comm.visibility === 'private' ? 'community' : 'public',
        })
        .returning();

      await emitPlatformEvent({
        eventType: 'CommunityPostPublished',
        actorId: user.id,
        entityType: 'post',
        entityId: String(createdPost.id),
        payload: { source: 'youtube_community_share', communityId, videoId: parsedVideoId || null },
      });

      await recordAuditLog({
        actorUserId: user.id,
        action: 'YOUTUBE_COMMUNITY_SHARED',
        targetType: 'community',
        targetId: String(communityId),
        metadata: { postId: createdPost.id, videoId: parsedVideoId || null },
      });

      return NextResponse.json({ ok: true, post: createdPost }, { status: 201 });
    }

    if (action === 'send_to_clip_studio') {
      const studioAccess = await hasCreatorStudioAccess(user);
      if (!studioAccess.allowed) {
        return NextResponse.json(
          { error: studioAccess.reason, upgradeRequired: true, requiredPlan: 'creator' },
          { status: 403 }
        );
      }
      if (!parsedVideoId) {
        return NextResponse.json(
          { error: 'Provide a valid YouTube Video ID or URL to open in Clip Studio.' },
          { status: 400 }
        );
      }
      const draft = mapYoutubeVideoToClipStudioDraft({
        videoId: parsedVideoId,
        title: String(body.title || body.videoTitle || `YouTube ${parsedVideoId}`),
        channelTitle: typeof body.channelTitle === 'string' ? body.channelTitle : undefined,
        durationSec: typeof body.durationSec === 'number' ? body.durationSec : 45,
      });

      const [createdClip] = await db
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
        action: 'YOUTUBE_CLIP_DRAFT_CREATED',
        targetType: 'clip_project',
        targetId: String(createdClip.id),
        metadata: { videoId: parsedVideoId },
      });

      return NextResponse.json({ ok: true, clipProject: createdClip }, { status: 201 });
    }

    return NextResponse.json({ error: 'Unsupported YouTube action' }, { status: 400 });
  } catch (err) {
    console.error('YouTube POST error:', err);
    return NextResponse.json({ error: 'Failed to process YouTube integration action' }, { status: 500 });
  }
}
