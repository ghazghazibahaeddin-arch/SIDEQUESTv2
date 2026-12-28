import { db } from '../db/index.ts';
import {
  campaigns,
  campaignSubmissions,
  communities,
  communityEvents,
  integrations,
  obsConnections,
  obsCreatorAlerts,
  obsOverlayPresets,
  posts,
  users,
  youtubeConnections,
} from '../db/schema.ts';
import {
  createDefaultOverlayElements,
  sanitizeOverlayElements,
  type ObsOverlayElementsConfig,
} from './obs-streaming.ts';
import { and, desc, eq } from 'drizzle-orm';

export interface LiveOverlayPayload {
  ok: true;
  tokenType: 'connection' | 'preset';
  presetId: number | null;
  presetName: string;
  presetSlug: string;
  themeMode: string;
  canvasWidth: number;
  canvasHeight: number;
  fontFamily: string;
  accentColor: string;
  elements: ObsOverlayElementsConfig;
  creator: {
    id: number;
    displayName: string;
    handle: string;
    avatarColor: string;
    roles: string[];
  };
  obs: {
    connected: boolean;
    currentScene: string;
    isStreaming: boolean;
    isRecording: boolean;
    deviceName: string | null;
  };
  campaign: {
    id: number;
    title: string;
    slug: string;
    status: string;
    endDate: string | null;
    participantCount: number;
    submissionCount: number;
    verifiedCount: number;
    progressPercent: number;
  } | null;
  leaderboard: {
    rank: number;
    participantName: string;
    score: number;
  }[];
  recentSubmissions: {
    id: number;
    participantName: string;
    status: string;
    score: number;
    createdAt: string;
  }[];
  community: {
    id: number;
    name: string;
    slug: string;
    memberCount: number;
  } | null;
  events: {
    id: number;
    title: string;
    eventType: string;
    startsAt: string;
    locationOrLink: string | null;
    attendeeCount: number;
  }[];
  announcement: {
    tickerText: string;
    latestPostTitle: string | null;
    latestPostBody: string | null;
  };
  alerts: {
    id: number;
    eventType: string;
    actorName: string;
    title: string;
    message: string;
    accentColor: string;
    createdAt: string;
  }[];
  connectedChannels: {
    twitch: { connected: boolean; username: string | null };
    youtube: { connected: boolean; channelTitle: string | null };
  };
  fingerprint: string;
  generatedAt: string;
}

export async function resolveObsOverlayPayload(
  token: string,
  presetQuery?: string | null
): Promise<
  | LiveOverlayPayload
  | { ok: false; status: number; error: string }
> {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    return { ok: false, status: 404, error: 'Overlay token invalid or revoked' };
  }

  let matchedConn: typeof obsConnections.$inferSelect | null = null;
  let matchedPreset: typeof obsOverlayPresets.$inferSelect | null = null;
  let tokenType: 'connection' | 'preset' = 'connection';

  const [connByToken] = await db
    .select()
    .from(obsConnections)
    .where(eq(obsConnections.overlayToken, cleanToken))
    .limit(1);

  if (connByToken) {
    matchedConn = connByToken;
    if (connByToken.status === 'disconnected' || connByToken.tokenRevokedAt !== null) {
      return { ok: false, status: 404, error: 'Overlay token invalid or revoked' };
    }
  } else {
    const [presetByToken] = await db
      .select()
      .from(obsOverlayPresets)
      .where(eq(obsOverlayPresets.presetToken, cleanToken))
      .limit(1);

    if (!presetByToken || presetByToken.isRevoked) {
      return { ok: false, status: 404, error: 'Overlay token invalid or revoked' };
    }
    matchedPreset = presetByToken;
    tokenType = 'preset';

    if (presetByToken.connectionId) {
      const [parentConn] = await db
        .select()
        .from(obsConnections)
        .where(eq(obsConnections.id, presetByToken.connectionId))
        .limit(1);
      if (parentConn && parentConn.status === 'disconnected') {
        return { ok: false, status: 404, error: 'OBS Bridge session disconnected or revoked' };
      }
      matchedConn = parentConn || null;
    } else {
      const [latestConn] = await db
        .select()
        .from(obsConnections)
        .where(eq(obsConnections.userId, presetByToken.userId))
        .orderBy(desc(obsConnections.updatedAt))
        .limit(1);
      if (latestConn && latestConn.status === 'disconnected') {
        return { ok: false, status: 404, error: 'OBS Bridge session disconnected or revoked' };
      }
      matchedConn = latestConn || null;
    }
  }

  const creatorUserId = matchedPreset?.userId || matchedConn?.userId;
  if (!creatorUserId) {
    return { ok: false, status: 404, error: 'Overlay owner not found' };
  }

  const userPresets = await db
    .select()
    .from(obsOverlayPresets)
    .where(eq(obsOverlayPresets.userId, creatorUserId))
    .orderBy(desc(obsOverlayPresets.updatedAt));

  if (!matchedPreset) {
    const q = String(presetQuery || '').trim();
    if (q) {
      const qId = Number(q);
      matchedPreset =
        userPresets.find(
          (p) => !p.isRevoked && (p.slug === q || (Number.isInteger(qId) && p.id === qId))
        ) || null;
    }
    if (!matchedPreset && matchedConn?.activePresetId) {
      matchedPreset =
        userPresets.find((p) => !p.isRevoked && p.id === matchedConn?.activePresetId) || null;
    }
    if (!matchedPreset) {
      matchedPreset = userPresets.find((p) => !p.isRevoked && p.isActive) || null;
    }
  }

  const accentColor =
    matchedPreset?.accentColor || matchedConn?.overlaySettings?.accentColor || '#3B82F6';
  const baseDefaults = createDefaultOverlayElements(accentColor);
  if (matchedConn?.overlaySettings) {
    baseDefaults.campaign.campaignSlug = matchedConn.overlaySettings.campaignSlug ?? null;
    baseDefaults.leaderboard.enabled = matchedConn.overlaySettings.showLeaderboard !== false;
    baseDefaults.leaderboard.showRecentSubmissions =
      matchedConn.overlaySettings.showSubmissionFeed !== false;
    baseDefaults.alerts.enabled = matchedConn.overlaySettings.showChallengeAlerts !== false;
  }

  const elements = matchedPreset
    ? sanitizeOverlayElements(matchedPreset.elements, accentColor, baseDefaults)
    : baseDefaults;

  const [
    creatorRows,
    allCampaigns,
    publicCommunities,
    creatorPosts,
    creatorAlerts,
    creatorIntegrations,
    ytConns,
  ] = await Promise.all([
    db
      .select({
        id: users.id,
        displayName: users.displayName,
        handle: users.handle,
        avatarColor: users.avatarColor,
        roles: users.roles,
      })
      .from(users)
      .where(eq(users.id, creatorUserId))
      .limit(1),
    db
      .select()
      .from(campaigns)
      .where(eq(campaigns.creatorId, creatorUserId))
      .orderBy(desc(campaigns.createdAt)),
    db
      .select()
      .from(communities)
      .where(and(eq(communities.ownerId, creatorUserId), eq(communities.visibility, 'public')))
      .orderBy(desc(communities.memberCount)),
    db
      .select()
      .from(posts)
      .where(and(eq(posts.authorId, creatorUserId), eq(posts.visibility, 'public')))
      .orderBy(desc(posts.createdAt))
      .limit(1),
    db
      .select()
      .from(obsCreatorAlerts)
      .where(eq(obsCreatorAlerts.creatorUserId, creatorUserId))
      .orderBy(desc(obsCreatorAlerts.triggeredAt))
      .limit(15),
    db
      .select({
        provider: integrations.provider,
        status: integrations.status,
        providerUsername: integrations.providerUsername,
      })
      .from(integrations)
      .where(eq(integrations.userId, creatorUserId)),
    db
      .select({
        status: youtubeConnections.status,
        channelTitle: youtubeConnections.channelTitle,
      })
      .from(youtubeConnections)
      .where(eq(youtubeConnections.userId, creatorUserId))
      .limit(1),
  ]);

  const creator = creatorRows[0] || {
    id: creatorUserId,
    displayName: 'SIDEQUEST Creator',
    handle: 'creator',
    avatarColor: accentColor,
    roles: ['Creator / Streamer'],
  };

  const targetSlug = elements.campaign.campaignSlug || matchedConn?.overlaySettings?.campaignSlug;
  const activeCampaign =
    (targetSlug ? allCampaigns.find((c) => c.slug === targetSlug) : null) ||
    allCampaigns.find((c) => c.status === 'active') ||
    allCampaigns[0] ||
    null;

  const submissions = activeCampaign
    ? await db
        .select()
        .from(campaignSubmissions)
        .where(eq(campaignSubmissions.campaignId, activeCampaign.id))
        .orderBy(desc(campaignSubmissions.score))
    : [];

  const uniqueParticipants = new Set(
    submissions.map((s) =>
      s.participantUserId ? `u:${s.participantUserId}` : `n:${s.participantName.toLowerCase()}`
    )
  );
  const verifiedList = submissions.filter((s) => s.status === 'verified');
  const targetGoal = Math.max(10, Math.ceil(submissions.length / 5) * 5 || 10);
  const progressPercent = activeCampaign
    ? submissions.length === 0
      ? 0
      : Math.min(100, Math.round((verifiedList.length / targetGoal) * 100))
    : 0;

  const leaderboard = elements.leaderboard.enabled
    ? verifiedList.slice(0, elements.leaderboard.maxRows).map((s, idx) => ({
        rank: idx + 1,
        participantName: s.participantName,
        score: s.score,
      }))
    : [];

  const recentSubmissions =
    elements.leaderboard.enabled && elements.leaderboard.showRecentSubmissions
      ? [...verifiedList]
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
          .slice(0, 5)
          .map((s) => ({
            id: s.id,
            participantName: s.participantName,
            status: s.status,
            score: s.score,
            createdAt: new Date(s.createdAt).toISOString(),
          }))
      : [];

  const publicCommunityIds = new Set(publicCommunities.map((c) => c.id));
  const selectedCommunity =
    (elements.communityEvents.communityId
      ? publicCommunities.find((c) => c.id === elements.communityEvents.communityId)
      : null) ||
    publicCommunities[0] ||
    null;

  const rawEvents = await db
    .select()
    .from(communityEvents)
    .where(eq(communityEvents.creatorId, creatorUserId))
    .orderBy(communityEvents.startsAt);

  const visibleEvents = rawEvents
    .filter((ev) => {
      if (ev.communityId === null) return true;
      if (!publicCommunityIds.has(ev.communityId)) return false;
      return !selectedCommunity || ev.communityId === selectedCommunity.id;
    })
    .slice(0, 4)
    .map((ev) => ({
      id: ev.id,
      title: ev.title,
      eventType: ev.eventType,
      startsAt: new Date(ev.startsAt).toISOString(),
      locationOrLink: null,
      attendeeCount: ev.attendeeCount,
    }));

  const allowedAlertTypes = new Set(elements.alerts.enabledEvents);
  const filteredAlerts = creatorAlerts
    .filter((al) => allowedAlertTypes.has(al.eventType as ObsOverlayElementsConfig['alerts']['enabledEvents'][number]))
    .map((al) => ({
      id: al.id,
      eventType: al.eventType,
      actorName: al.actorName,
      title: al.title,
      message: al.message,
      accentColor:
        typeof al.metadata?.accentColor === 'string' ? al.metadata.accentColor : accentColor,
      createdAt: new Date(al.triggeredAt).toISOString(),
    }));

  const latestPost = creatorPosts[0] || null;
  const twitchInt = creatorIntegrations.find(
    (i) => i.provider === 'Twitch OAuth' && i.status === 'connected'
  );
  const ytConn = ytConns.find((y) => y.status === 'connected');

  const fingerprint = JSON.stringify({
    obsConnected: Boolean(matchedConn?.obsConnected),
    currentScene: matchedConn?.currentScene || '',
    isStreaming: Boolean(matchedConn?.isStreaming),
    presetUpdatedAt: matchedPreset?.updatedAt ? new Date(matchedPreset.updatedAt).toISOString() : null,
    connUpdatedAt: matchedConn?.updatedAt ? new Date(matchedConn.updatedAt).toISOString() : null,
    latestAlertId: filteredAlerts[0]?.id || 0,
    submissionCount: submissions.length,
    verifiedCount: verifiedList.length,
    eventCount: visibleEvents.length,
    latestPostId: latestPost?.id || 0,
  });

  return {
    ok: true,
    tokenType,
    presetId: matchedPreset?.id ?? null,
    presetName: matchedPreset?.name || 'Default Live Overlay',
    presetSlug: matchedPreset?.slug || 'default',
    themeMode: matchedPreset?.themeMode || 'transparent',
    canvasWidth: matchedPreset?.canvasWidth || 1920,
    canvasHeight: matchedPreset?.canvasHeight || 1080,
    fontFamily: matchedPreset?.fontFamily || 'Inter',
    accentColor,
    elements,
    creator: {
      id: creator.id,
      displayName: creator.displayName,
      handle: creator.handle,
      avatarColor: creator.avatarColor || '#2563EB',
      roles: creator.roles,
    },
    obs: {
      connected: Boolean(matchedConn?.obsConnected),
      currentScene: matchedConn?.currentScene || '',
      isStreaming: Boolean(matchedConn?.isStreaming),
      isRecording: Boolean(matchedConn?.isRecording),
      deviceName: matchedConn?.deviceName || null,
    },
    campaign: activeCampaign
      ? {
          id: activeCampaign.id,
          title: activeCampaign.title,
          slug: activeCampaign.slug,
          status: activeCampaign.status,
          endDate: activeCampaign.endDate ? new Date(activeCampaign.endDate).toISOString() : null,
          participantCount: uniqueParticipants.size,
          submissionCount: submissions.length,
          verifiedCount: verifiedList.length,
          progressPercent,
        }
      : null,
    leaderboard,
    recentSubmissions,
    community: selectedCommunity
      ? {
          id: selectedCommunity.id,
          name: selectedCommunity.name,
          slug: selectedCommunity.slug,
          memberCount: selectedCommunity.memberCount,
        }
      : null,
    events: visibleEvents,
    announcement: {
      tickerText: elements.announcements.tickerText,
      latestPostTitle: elements.announcements.showLatestCommunityPost ? latestPost?.title || null : null,
      latestPostBody: elements.announcements.showLatestCommunityPost ? latestPost?.content || null : null,
    },
    alerts: filteredAlerts,
    connectedChannels: {
      twitch: {
        connected: Boolean(twitchInt),
        username: twitchInt?.providerUsername || null,
      },
      youtube: {
        connected: Boolean(ytConn),
        channelTitle: ytConn?.channelTitle || null,
      },
    },
    fingerprint,
    generatedAt: new Date().toISOString(),
  };
}
