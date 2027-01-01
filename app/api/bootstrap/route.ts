import { NextRequest, NextResponse } from 'next/server';
import {
  classifyDatabaseSetupError,
  db,
  diagnoseDatabaseUrl,
  extractSafeDatabaseErrorInfo,
  extractSafeSchemaMissingInfo,
  getDatabaseUrl,
  isDatabaseConfigured,
  type DatabaseSetupReason,
} from '@/src/db/index.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import {
  users,
  organizations,
  servers,
  resources,
  resourceReleases,
  compatibilityTests,
  serverResources,
  incidentClusters,
  issues,
  issueComments,
  issueHistory,
  fixVerifications,
  communities,
  communityMembers,
  posts,
  postComments,
  campaigns,
  campaignSubmissions,
  assetProjects,
  communityEvents,
  tickets,
  integrations,
  credentials,
  managedClients,
  managedHostingPlans,
  managedOperations,
  auditLogs,
  eventsLog,
  follows,
  friendships,
  notifications,
  postReactions,
  moderationReports,
  organizationMembers,
  ticketReplies,
  clipProjects,
  resourceBenchmarks,
  issueVotes,
  issueWatchers,
  fivemServerKeys,
  fivemHeartbeats,
  obsPairingSessions,
  obsConnections,
  obsOverlayPresets,
  obsControlCommands,
  obsStreamSessions,
  obsCreatorAlerts,
  blenderSessions,
  blenderAssetVersions,
  assetCollaborators,
  assetReviews,
  resourceAssetLinks,
  youtubeConnections,
  youtubeTranscripts,
  foundingMembers,
  eventRsvps,
} from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import { getCentralIntegrationsHealth } from '@/src/lib/integrations-hub.ts';
import { canUserAccessIssue, canUserViewPrivateIssueComment } from '@/src/lib/issue-access.ts';
import { OAUTH_VERIFIED_PROVIDERS, sanitizePlayerPassPrivacy } from '@/src/lib/player-pass.ts';
import { resolveUserAccessScope } from '@/src/lib/rbac.ts';
import {
  buildCallerResourceScopeContext,
  isPublicActiveCampaign,
  isPublicCommunity,
  resolveResourceVisibilityAndAccess,
  sanitizeResourceForStorefront,
} from '@/src/lib/resource-access-scope.ts';
import { getSecretConfigurationStatus } from '@/src/lib/secrets.ts';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

function buildSetupRequiredBootstrapPayload(
  setupReason: DatabaseSetupReason,
  options?: { setupHint?: string | null; setupErrorCode?: string | null }
) {
  const secretStatus = getSecretConfigurationStatus();
  const missingEnvVars: string[] = [];
  if (!secretStatus.supabaseUrlConfigured) missingEnvVars.push('NEXT_PUBLIC_SUPABASE_URL');
  if (!secretStatus.supabasePublishableKeyConfigured) {
    missingEnvVars.push('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  }
  if (!secretStatus.supabaseSecretKeyConfigured) missingEnvVars.push('SUPABASE_SECRET_KEY');
  if (!secretStatus.databaseUrlConfigured) missingEnvVars.push('DATABASE_URL');

  return {
    setupRequired: true,
    setupReason,
    setupHint: secretStatus.strict ? null : (options?.setupHint ?? null),
    setupErrorCode: secretStatus.strict ? null : (options?.setupErrorCode ?? null),
    missingEnvVars: secretStatus.strict ? [] : missingEnvVars,
    currentUser: null,
    users: [],
    organizations: [],
    servers: [],
    resources: [],
    releases: [],
    compatibilityTests: [],
    serverResources: [],
    clusters: [],
    issues: [],
    issueComments: [],
    issueHistory: [],
    fixVerifications: [],
    communities: [],
    posts: [],
    postComments: [],
    campaigns: [],
    campaignSubmissions: [],
    assetProjects: [],
    events: [],
    integrations: [],
    credentials: [],
    managedClients: [],
    managedHostingPlans: [],
    managedOperations: [],
    follows: [],
    friendships: [],
    notifications: [],
    communityMemberships: [],
    communityMembers: [],
    tickets: [],
    ticketReplies: [],
    clipProjects: [],
    userReactions: [],
    moderationReports: [],
    organizationMembers: [],
    auditLogs: [],
    recentEvents: [],
    resourceBenchmarks: [],
    issueVotes: [],
    issueWatchers: [],
    fivemServerKeys: [],
    fivemHeartbeats: [],
    obsConnections: [],
    obsPairingSessions: [],
    obsOverlayPresets: [],
    obsControlCommands: [],
    obsStreamSessions: [],
    obsCreatorAlerts: [],
    blenderSessions: [],
    blenderAssetVersions: [],
    assetCollaborators: [],
    assetReviews: [],
    resourceAssetLinks: [],
    youtubeConnections: [],
    youtubeTranscripts: [],
    integrationHealth: [],
    foundingMembers: [],
    userEventRsvps: [],
    publicOAuthBadges: {},
  };
}

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    const dbDiag = diagnoseDatabaseUrl();
    return NextResponse.json(
      buildSetupRequiredBootstrapPayload('database_unconfigured', {
        setupHint: dbDiag.hint,
        setupErrorCode: dbDiag.issue,
      })
    );
  }

  try {
    const currentUser = await verifyBearerUser(req);
    const isGlobalModCaller = Boolean(
      currentUser?.roles.some((r) => ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'].includes(r))
    );
    const accessScope = await resolveUserAccessScope(currentUser?.id);
    const issueScope = {
      ownedServerIds: accessScope.ownedServerIds,
      ownedResourceIds: accessScope.ownedResourceIds,
      managedAssetIds: accessScope.managedAssetIds,
      accessibleAssetIds: accessScope.accessibleAssetIds,
    };

    const ownedSrvArr = Array.from(accessScope.ownedServerIds);
    const ownedResArr = Array.from(accessScope.ownedResourceIds);
    const accAssetArr = Array.from(accessScope.accessibleAssetIds);

    const issueVisibilityWhere = !currentUser
      ? eq(issues.isPublic, true)
      : isGlobalModCaller
      ? undefined
      : or(
          eq(issues.isPublic, true),
          eq(issues.reporterUserId, currentUser.id),
          eq(issues.assignedStaffId, currentUser.id),
          eq(issues.assignedDeveloperId, currentUser.id),
          ...(ownedSrvArr.length > 0 ? [inArray(issues.serverId, ownedSrvArr)] : []),
          ...(ownedResArr.length > 0 ? [inArray(issues.resourceId, ownedResArr)] : []),
          ...(accAssetArr.length > 0 ? [inArray(issues.assetProjectId, accAssetArr)] : [])
        );

    const clusterVisibilityWhere = !currentUser
      ? and(eq(incidentClusters.isPublic, true), isNull(incidentClusters.serverId))
      : isGlobalModCaller
      ? undefined
      : or(
          and(eq(incidentClusters.isPublic, true), isNull(incidentClusters.serverId)),
          ...(ownedSrvArr.length > 0 ? [inArray(incidentClusters.serverId, ownedSrvArr)] : [])
        );

    const foundingWhere = isGlobalModCaller
      ? undefined
      : currentUser
      ? or(inArray(foundingMembers.status, ['active', 'approved']), eq(foundingMembers.userId, currentUser.id))
      : inArray(foundingMembers.status, ['active', 'approved']);

    const [
      allUsers,
      allOrgs,
      allServers,
      allResources,
      allReleases,
      allTests,
      allServerResources,
      allClusters,
      allIssues,
      allCommunities,
      allPosts,
      allPostComments,
      allCampaigns,
      allSubmissions,
      allAssets,
      allEvents,
      allIntegrations,
      allCredentials,
      allManagedClients,
      allManagedPlans,
      allManagedOps,
      recentEvents,
      allBenchmarks,
      allIssueVotes,
      allIssueWatchers,
      allFoundingMembers,
      serverCountRes,
      resourceCountRes,
      publicIssueTotalRes,
      publicIssueOpenRes,
      publicIssueResolvedRes,
      communityCountRes,
    ] = await Promise.all([
      db.select({
        id: users.id,
        displayName: users.displayName,
        handle: users.handle,
        bio: users.bio,
        avatarColor: users.avatarColor,
        roles: users.roles,
        interests: users.interests,
        skills: users.skills,
        frameworks: users.frameworks,
        languages: users.languages,
        portfolioLinks: users.portfolioLinks,
        playerPassPublic: users.playerPassPublic,
        playerPassSlug: users.playerPassSlug,
        playerPassPrivacy: users.playerPassPrivacy,
        createdAt: users.createdAt,
      }).from(users).orderBy(desc(users.createdAt)).limit(350),
      db.select().from(organizations).orderBy(desc(organizations.createdAt)).limit(200),
      db.select().from(servers).orderBy(desc(servers.createdAt)).limit(250),
      db.select().from(resources).orderBy(desc(resources.updatedAt)).limit(300),
      db.select().from(resourceReleases).orderBy(desc(resourceReleases.createdAt)).limit(400),
      db.select().from(compatibilityTests).orderBy(desc(compatibilityTests.testedAt)).limit(400),
      db.select().from(serverResources).limit(600),
      clusterVisibilityWhere
        ? db.select().from(incidentClusters).where(clusterVisibilityWhere).orderBy(desc(incidentClusters.updatedAt)).limit(200)
        : db.select().from(incidentClusters).orderBy(desc(incidentClusters.updatedAt)).limit(200),
      issueVisibilityWhere
        ? db.select().from(issues).where(issueVisibilityWhere).orderBy(desc(issues.createdAt)).limit(350)
        : db.select().from(issues).orderBy(desc(issues.createdAt)).limit(350),
      db.select().from(communities).orderBy(desc(communities.memberCount)).limit(200),
      db.select().from(posts).orderBy(desc(posts.createdAt)).limit(250),
      db.select().from(postComments).orderBy(desc(postComments.createdAt)).limit(500),
      db.select().from(campaigns).orderBy(desc(campaigns.createdAt)).limit(150),
      db.select().from(campaignSubmissions).orderBy(desc(campaignSubmissions.score)).limit(400),
      db.select().from(assetProjects).orderBy(desc(assetProjects.createdAt)).limit(250),
      db.select().from(communityEvents).orderBy(communityEvents.startsAt).limit(200),
      db.select({
        id: integrations.id,
        userId: integrations.userId,
        organizationId: integrations.organizationId,
        serverId: integrations.serverId,
        provider: integrations.provider,
        status: integrations.status,
        providerAccountId: integrations.providerAccountId,
        providerUsername: integrations.providerUsername,
        scopes: integrations.scopes,
        config: integrations.config,
        lastSyncAt: integrations.lastSyncAt,
        lastError: integrations.lastError,
        dataDisclosure: integrations.dataDisclosure,
        createdAt: integrations.createdAt,
      }).from(integrations).limit(500),
      db.select().from(credentials).limit(300),
      db.select().from(managedClients).limit(200),
      db.select().from(managedHostingPlans).orderBy(desc(managedHostingPlans.createdAt)).limit(150),
      db.select().from(managedOperations).orderBy(desc(managedOperations.createdAt)).limit(120),
      db.select().from(eventsLog).orderBy(desc(eventsLog.createdAt)).limit(25),
      db.select().from(resourceBenchmarks).orderBy(desc(resourceBenchmarks.createdAt)).limit(300),
      db.select().from(issueVotes).orderBy(desc(issueVotes.createdAt)).limit(600),
      db.select().from(issueWatchers).orderBy(desc(issueWatchers.createdAt)).limit(1000).catch(() => []),
      foundingWhere
        ? db.select().from(foundingMembers).where(foundingWhere).orderBy(desc(foundingMembers.createdAt)).limit(200)
        : db.select().from(foundingMembers).orderBy(desc(foundingMembers.createdAt)).limit(200),
      db.select({ count: sql<number>`count(*)::int` }).from(servers).where(eq(servers.publicStatusEnabled, true)),
      db.select({ count: sql<number>`count(*)::int` }).from(resources).where(eq(resources.visibility, 'public')),
      db.select({ count: sql<number>`count(*)::int` }).from(issues).where(eq(issues.isPublic, true)),
      db.select({ count: sql<number>`count(*)::int` }).from(issues).where(and(eq(issues.isPublic, true), inArray(issues.status, ['New', 'Triaged', 'Confirmed', 'Investigating', 'Assigned to Developer', 'Reopened']))),
      db.select({ count: sql<number>`count(*)::int` }).from(issues).where(and(eq(issues.isPublic, true), inArray(issues.status, ['Fix Released', 'Resolved', 'Awaiting Verification']))),
      db.select({ count: sql<number>`count(*)::int` }).from(communities).where(eq(communities.visibility, 'public')),
    ]);

    const visibleIssues = allIssues
      .filter((issue) => canUserAccessIssue(currentUser, issue, issueScope))
      .map((issue) => {
        const isReporterOrMod = Boolean(
          currentUser && (issue.reporterUserId === currentUser.id || isGlobalModCaller)
        );
        return {
          ...issue,
          reporterUserId: issue.isAnonymous && !isReporterOrMod ? null : issue.reporterUserId,
          reporterLabel: issue.isAnonymous && !isReporterOrMod ? 'Anonymous Player' : issue.reporterLabel,
          trackingToken: currentUser && issue.reporterUserId === currentUser.id ? issue.trackingToken : '',
        };
      });
    const visibleIssueMap = new Map(visibleIssues.map((i) => [i.id, i]));
    const visibleIssueIds = visibleIssues.map((i) => i.id);

    const [allIssueComments, allIssueHistory, allVerifications] =
      visibleIssueIds.length > 0
        ? await Promise.all([
            db
              .select()
              .from(issueComments)
              .where(inArray(issueComments.issueId, visibleIssueIds))
              .orderBy(desc(issueComments.createdAt))
              .limit(500),
            db
              .select()
              .from(issueHistory)
              .where(inArray(issueHistory.issueId, visibleIssueIds))
              .orderBy(desc(issueHistory.createdAt))
              .limit(500),
            db
              .select()
              .from(fixVerifications)
              .where(inArray(fixVerifications.issueId, visibleIssueIds))
              .orderBy(desc(fixVerifications.createdAt))
              .limit(400),
          ])
        : [[], [], []];

    const visibleComments = allIssueComments.filter((c) => {
      const parentIssue = visibleIssueMap.get(c.issueId);
      if (!parentIssue) return false;
      return canUserViewPrivateIssueComment(currentUser, c, parentIssue, issueScope);
    });
    const visibleIssueHistory = allIssueHistory.filter((h) => visibleIssueMap.has(h.issueId));
    const visibleVerifications = allVerifications.filter((v) => visibleIssueMap.has(v.issueId));

    let userFollows: (typeof follows.$inferSelect)[] = [];
    let userFriendships: (typeof friendships.$inferSelect)[] = [];
    let userNotifications: (typeof notifications.$inferSelect)[] = [];
    let userCommunityMemberships: (typeof communityMembers.$inferSelect)[] = [];
    let userTickets: (typeof tickets.$inferSelect)[] = [];
    let userTicketReplies: (typeof ticketReplies.$inferSelect)[] = [];
    let userClips: (typeof clipProjects.$inferSelect)[] = [];
    let userAuditLogs: (typeof auditLogs.$inferSelect)[] = [];
    let userReactions: (typeof postReactions.$inferSelect)[] = [];
    let scopedReports: (typeof moderationReports.$inferSelect)[] = [];
    let orgMembers: (typeof organizationMembers.$inferSelect)[] = [];
    let scopedCommunityMembers: (typeof communityMembers.$inferSelect)[] = [];
    let userEventRsvps: number[] = [];

    if (currentUser) {
      const rsvpRows = await db
        .select({ eventId: eventRsvps.eventId })
        .from(eventRsvps)
        .where(eq(eventRsvps.userId, currentUser.id));
      userEventRsvps = rsvpRows.map((r) => r.eventId);
      const [
        fls,
        frs,
        notifs,
        cmems,
        tks,
        tkReplies,
        clips,
        alogs,
        reacts,
        allReports,
        allOrgMembers,
      ] = await Promise.all([
        db.select().from(follows).where(eq(follows.followerId, currentUser.id)),
        db
          .select()
          .from(friendships)
          .where(
            or(
              eq(friendships.requesterId, currentUser.id),
              eq(friendships.addresseeId, currentUser.id)
            )
          ),
        db
          .select()
          .from(notifications)
          .where(eq(notifications.userId, currentUser.id))
          .orderBy(desc(notifications.createdAt))
          .limit(100),
        db.select().from(communityMembers).where(eq(communityMembers.userId, currentUser.id)),
        db.select().from(tickets).orderBy(desc(tickets.createdAt)).limit(150),
        db.select().from(ticketReplies).orderBy(desc(ticketReplies.createdAt)).limit(500),
        db.select().from(clipProjects).where(eq(clipProjects.ownerId, currentUser.id)).orderBy(desc(clipProjects.updatedAt)).limit(100),
        currentUser.roles.includes('SIDEQUEST Administrator')
          ? db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(100)
          : db
              .select()
              .from(auditLogs)
              .where(eq(auditLogs.actorUserId, currentUser.id))
              .orderBy(desc(auditLogs.createdAt))
              .limit(30),
        db.select().from(postReactions).where(eq(postReactions.userId, currentUser.id)),
        db.select().from(moderationReports).orderBy(desc(moderationReports.createdAt)).limit(50),
        db.select().from(organizationMembers).limit(1000),
      ]);
      userFollows = fls;
      userFriendships = frs;
      userNotifications = notifs;
      userCommunityMemberships = cmems;

      const isGlobalMod = currentUser.roles.some((r) =>
        ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'].includes(r)
      );
      const ownedCommIds = accessScope.moderatedCommunityIds;
      const ownedSrvIds = accessScope.ownedServerIds;
      const ownedResIds = accessScope.ownedResourceIds;

      const modCommArr = Array.from(ownedCommIds);
      if (modCommArr.length > 0) {
        scopedCommunityMembers = await db
          .select()
          .from(communityMembers)
          .where(inArray(communityMembers.communityId, modCommArr));
      }

      userTickets = tks
        .filter(
          (tk) =>
            tk.requesterId === currentUser.id ||
            tk.assignedToId === currentUser.id ||
            (tk.communityId !== null && ownedCommIds.has(tk.communityId)) ||
            (tk.serverId !== null && ownedSrvIds.has(tk.serverId)) ||
            (tk.resourceId !== null && ownedResIds.has(tk.resourceId)) ||
            isGlobalMod
        )
        .map((tk) => {
          const canSeeStaffNotes =
            isGlobalMod ||
            tk.assignedToId === currentUser.id ||
            (tk.communityId !== null && ownedCommIds.has(tk.communityId)) ||
            (tk.serverId !== null && ownedSrvIds.has(tk.serverId)) ||
            (tk.resourceId !== null && ownedResIds.has(tk.resourceId));
          return {
            ...tk,
            staffNotes: canSeeStaffNotes ? tk.staffNotes : null,
          };
        });

      const ticketScopeMap = new Map(userTickets.map((t) => [t.id, t]));
      userTicketReplies = tkReplies.filter((rep) => {
        const parentTicket = ticketScopeMap.get(rep.ticketId);
        if (!parentTicket) return false;
        if (!rep.isStaffNote) return true;
        const canSeeStaffNotes =
          isGlobalMod ||
          rep.authorId === currentUser.id ||
          parentTicket.assignedToId === currentUser.id ||
          (parentTicket.communityId !== null && ownedCommIds.has(parentTicket.communityId)) ||
          (parentTicket.serverId !== null && ownedSrvIds.has(parentTicket.serverId)) ||
          (parentTicket.resourceId !== null && ownedResIds.has(parentTicket.resourceId));
        return canSeeStaffNotes;
      });

      userClips = clips;
      userAuditLogs = alogs;
      userReactions = reacts;
      const myOrgIds = accessScope.orgIds;
      orgMembers = allOrgMembers.filter((m) => myOrgIds.has(m.organizationId));

      scopedReports = allReports.filter(
        (rep) =>
          rep.reporterId === currentUser.id ||
          (rep.communityId !== null && ownedCommIds.has(rep.communityId)) ||
          isGlobalMod
      );
    }

    let userFivemServerKeys: {
      id: number;
      serverId: number;
      keyPrefix: string;
      label: string;
      status: string;
      lastUsedAt: Date | null;
      revokedAt: Date | null;
      createdAt: Date;
    }[] = [];
    let userFivemHeartbeats: (typeof fivemHeartbeats.$inferSelect)[] = [];
    let userObsConnections: {
      id: number;
      userId: number;
      deviceId: string;
      deviceName: string;
      platform: string;
      bridgeVersion: string;
      overlayToken: string;
      obsConnected: boolean;
      obsWebsocketVersion: string;
      currentScene: string;
      scenes: string[];
      isStreaming: boolean;
      isRecording: boolean;
      overlaySettings: typeof obsConnections.$inferSelect['overlaySettings'];
      telemetry: typeof obsConnections.$inferSelect['telemetry'];
      controlPermissions: typeof obsConnections.$inferSelect['controlPermissions'];
      tokenRevokedAt: Date | null;
      activePresetId: number | null;
      status: string;
      lastHeartbeatAt: Date | null;
      lastError: string | null;
      createdAt: Date;
      updatedAt: Date;
    }[] = [];
    let userObsPairings: (typeof obsPairingSessions.$inferSelect)[] = [];
    let userObsPresets: (typeof obsOverlayPresets.$inferSelect)[] = [];
    let userObsCommands: (typeof obsControlCommands.$inferSelect)[] = [];
    let userObsSessions: (typeof obsStreamSessions.$inferSelect)[] = [];
    let userObsAlerts: (typeof obsCreatorAlerts.$inferSelect)[] = [];
    let userBlenderSessions: {
      id: number;
      userId: number;
      blenderVersion: string;
      machineLabel: string;
      scopes: string[];
      status: string;
      expiresAt: Date;
      lastSeenAt: Date | null;
      createdAt: Date;
    }[] = [];
    let userBlenderVersions: (Omit<typeof blenderAssetVersions.$inferSelect, 'storagePath'>)[] = [];
    let userYoutubeConns: {
      id: number;
      userId: number;
      channelId: string;
      channelTitle: string;
      channelCustomUrl: string | null;
      thumbnailUrl: string | null;
      subscriberCount: number;
      videoCount: number;
      uploadsPlaylistId: string | null;
      grantedScopes: string[];
      status: string;
      lastSyncAt: Date | null;
      lastError: string | null;
      createdAt: Date;
      updatedAt: Date;
    }[] = [];
    let userYoutubeTranscripts: (typeof youtubeTranscripts.$inferSelect)[] = [];
    let integrationHealth: Awaited<ReturnType<typeof getCentralIntegrationsHealth>> = [];

    if (currentUser) {
      const ownedServerIds = Array.from(accessScope.ownedServerIds);
      const [
        keysRows,
        hbRows,
        obsRows,
        pairingRows,
        presetRows,
        cmdRows,
        sessRows,
        alertRows,
        bldSessRows,
        bldVerRows,
        ytRows,
        ytTrRows,
        centralHealth,
      ] = await Promise.all([
        ownedServerIds.length > 0
          ? db
              .select({
                id: fivemServerKeys.id,
                serverId: fivemServerKeys.serverId,
                keyPrefix: fivemServerKeys.keyPrefix,
                label: fivemServerKeys.label,
                status: fivemServerKeys.status,
                lastUsedAt: fivemServerKeys.lastUsedAt,
                revokedAt: fivemServerKeys.revokedAt,
                createdAt: fivemServerKeys.createdAt,
              })
              .from(fivemServerKeys)
              .where(inArray(fivemServerKeys.serverId, ownedServerIds))
              .orderBy(desc(fivemServerKeys.createdAt))
          : Promise.resolve([]),
        ownedServerIds.length > 0
          ? db
              .select()
              .from(fivemHeartbeats)
              .where(inArray(fivemHeartbeats.serverId, ownedServerIds))
              .orderBy(desc(fivemHeartbeats.receivedAt))
              .limit(20)
          : Promise.resolve([]),
        db
          .select({
            id: obsConnections.id,
            userId: obsConnections.userId,
            deviceId: obsConnections.deviceId,
            deviceName: obsConnections.deviceName,
            platform: obsConnections.platform,
            bridgeVersion: obsConnections.bridgeVersion,
            overlayToken: obsConnections.overlayToken,
            obsConnected: obsConnections.obsConnected,
            obsWebsocketVersion: obsConnections.obsWebsocketVersion,
            currentScene: obsConnections.currentScene,
            scenes: obsConnections.scenes,
            isStreaming: obsConnections.isStreaming,
            isRecording: obsConnections.isRecording,
            overlaySettings: obsConnections.overlaySettings,
            telemetry: obsConnections.telemetry,
            controlPermissions: obsConnections.controlPermissions,
            tokenRevokedAt: obsConnections.tokenRevokedAt,
            activePresetId: obsConnections.activePresetId,
            status: obsConnections.status,
            lastHeartbeatAt: obsConnections.lastHeartbeatAt,
            lastError: obsConnections.lastError,
            createdAt: obsConnections.createdAt,
            updatedAt: obsConnections.updatedAt,
          })
          .from(obsConnections)
          .where(eq(obsConnections.userId, currentUser.id))
          .orderBy(desc(obsConnections.updatedAt)),
        db
          .select()
          .from(obsPairingSessions)
          .where(eq(obsPairingSessions.userId, currentUser.id))
          .orderBy(desc(obsPairingSessions.createdAt))
          .limit(5),
        db
          .select()
          .from(obsOverlayPresets)
          .where(eq(obsOverlayPresets.userId, currentUser.id))
          .orderBy(desc(obsOverlayPresets.updatedAt)),
        db
          .select()
          .from(obsControlCommands)
          .where(eq(obsControlCommands.userId, currentUser.id))
          .orderBy(desc(obsControlCommands.createdAt))
          .limit(15),
        db
          .select()
          .from(obsStreamSessions)
          .where(eq(obsStreamSessions.userId, currentUser.id))
          .orderBy(desc(obsStreamSessions.startedAt))
          .limit(15),
        db
          .select()
          .from(obsCreatorAlerts)
          .where(eq(obsCreatorAlerts.creatorUserId, currentUser.id))
          .orderBy(desc(obsCreatorAlerts.triggeredAt))
          .limit(25),
        db
          .select({
            id: blenderSessions.id,
            userId: blenderSessions.userId,
            blenderVersion: blenderSessions.blenderVersion,
            machineLabel: blenderSessions.machineLabel,
            scopes: blenderSessions.scopes,
            status: blenderSessions.status,
            expiresAt: blenderSessions.expiresAt,
            lastSeenAt: blenderSessions.lastSeenAt,
            createdAt: blenderSessions.createdAt,
          })
          .from(blenderSessions)
          .where(eq(blenderSessions.userId, currentUser.id))
          .orderBy(desc(blenderSessions.createdAt)),
        db
          .select({
            id: blenderAssetVersions.id,
            assetProjectId: blenderAssetVersions.assetProjectId,
            uploadedByUserId: blenderAssetVersions.uploadedByUserId,
            version: blenderAssetVersions.version,
            releaseNotes: blenderAssetVersions.releaseNotes,
            fileName: blenderAssetVersions.fileName,
            fileSizeBytes: blenderAssetVersions.fileSizeBytes,
            sha256: blenderAssetVersions.sha256,
            mimeType: blenderAssetVersions.mimeType,
            qaSummary: blenderAssetVersions.qaSummary,
            visibility: blenderAssetVersions.visibility,
            publishApproved: blenderAssetVersions.publishApproved,
            isCurrent: blenderAssetVersions.isCurrent,
            restoredFromVersionId: blenderAssetVersions.restoredFromVersionId,
            reviewStatus: blenderAssetVersions.reviewStatus,
            reviewedByUserId: blenderAssetVersions.reviewedByUserId,
            reviewedAt: blenderAssetVersions.reviewedAt,
            reviewNote: blenderAssetVersions.reviewNote,
            source: blenderAssetVersions.source,
            downloadCount: blenderAssetVersions.downloadCount,
            createdAt: blenderAssetVersions.createdAt,
          })
          .from(blenderAssetVersions)
          .where(
            or(
              eq(blenderAssetVersions.uploadedByUserId, currentUser.id),
              ...(accessScope.accessibleAssetIds.size > 0
                ? [inArray(blenderAssetVersions.assetProjectId, Array.from(accessScope.accessibleAssetIds))]
                : []),
              and(
                eq(blenderAssetVersions.visibility, 'public'),
                eq(blenderAssetVersions.publishApproved, true)
              )
            )
          )
          .orderBy(desc(blenderAssetVersions.createdAt))
          .limit(80),
        db
          .select({
            id: youtubeConnections.id,
            userId: youtubeConnections.userId,
            channelId: youtubeConnections.channelId,
            channelTitle: youtubeConnections.channelTitle,
            channelCustomUrl: youtubeConnections.channelCustomUrl,
            thumbnailUrl: youtubeConnections.thumbnailUrl,
            subscriberCount: youtubeConnections.subscriberCount,
            videoCount: youtubeConnections.videoCount,
            uploadsPlaylistId: youtubeConnections.uploadsPlaylistId,
            grantedScopes: youtubeConnections.grantedScopes,
            status: youtubeConnections.status,
            lastSyncAt: youtubeConnections.lastSyncAt,
            lastError: youtubeConnections.lastError,
            createdAt: youtubeConnections.createdAt,
            updatedAt: youtubeConnections.updatedAt,
          })
          .from(youtubeConnections)
          .where(eq(youtubeConnections.userId, currentUser.id))
          .orderBy(desc(youtubeConnections.updatedAt)),
        db
          .select()
          .from(youtubeTranscripts)
          .where(eq(youtubeTranscripts.userId, currentUser.id))
          .orderBy(desc(youtubeTranscripts.createdAt))
          .limit(20),
        getCentralIntegrationsHealth(currentUser.id),
      ]);

      userFivemServerKeys = keysRows;
      userFivemHeartbeats = hbRows;
      userObsConnections = obsRows;
      userObsPairings = pairingRows;
      userObsPresets = presetRows;
      userObsCommands = cmdRows;
      userObsSessions = sessRows;
      userObsAlerts = alertRows;
      userBlenderSessions = bldSessRows;
      userBlenderVersions = bldVerRows;
      userYoutubeConns = ytRows;
      userYoutubeTranscripts = ytTrRows;
      integrationHealth = centralHealth;
    }

    const acceptedFriendIds = new Set(
      userFriendships
        .filter((f) => f.status === 'accepted')
        .map((f) => (f.requesterId === currentUser?.id ? f.addresseeId : f.requesterId))
    );
    const joinedCommIds = new Set(
      userCommunityMemberships.filter((m) => m.status === 'active').map((m) => m.communityId)
    );
    const blockedIds = new Set(currentUser?.safetyPrefs?.blockedUserIds || []);
    const mutedIds = new Set(currentUser?.safetyPrefs?.mutedUserIds || []);
    const hiddenPostIds = new Set(currentUser?.safetyPrefs?.hiddenPostIds || []);

    const visiblePosts = allPosts.filter((p) => {
      if (blockedIds.has(p.authorId) || mutedIds.has(p.authorId) || hiddenPostIds.has(p.id)) {
        return false;
      }
      if (p.visibility === 'public') return true;
      if (!currentUser) return false;
      if (p.authorId === currentUser.id) return true;
      if (p.visibility === 'friends') return acceptedFriendIds.has(p.authorId);
      if (p.visibility === 'community' && p.communityId) return joinedCommIds.has(p.communityId);
      return false;
    });
    const visiblePostIds = new Set(visiblePosts.map((p) => p.id));
    const visiblePostComments = allPostComments.filter((c) => visiblePostIds.has(c.postId));

    const safeServers = allServers
      .filter(
        (s) =>
          s.publicStatusEnabled === true ||
          (currentUser && (accessScope.accessibleServerIds.has(s.id) || isGlobalModCaller))
      )
      .map((s) => ({
        ...s,
        ingestKey: undefined,
      }));
    const diagnosticsVisibleServerIds = new Set(
      safeServers
        .filter(
          (s) =>
            s.publicDiagnosticsOptIn === true ||
            (currentUser && (accessScope.ownedServerIds.has(s.id) || isGlobalModCaller))
        )
        .map((s) => s.id)
    );
    const visibleServerResources = allServerResources.filter((sr) => diagnosticsVisibleServerIds.has(sr.serverId));

    const safeManagedClients = currentUser
      ? allManagedClients
          .filter((mc) => accessScope.managedClientIds.has(mc.id) || isGlobalModCaller)
          .map((mc) => {
            const canReadSecrets =
              accessScope.secretReadableClientIds.has(mc.id) || isGlobalModCaller;
            return {
              ...mc,
              agentWebhookUrl: canReadSecrets ? mc.agentWebhookUrl : null,
            };
          })
      : [];

    const visibleManagedPlans = allManagedPlans.filter(
      (p) =>
        p.isActive ||
        Boolean(
          currentUser &&
            (p.ownerId === currentUser.id ||
              (p.providerOrgId && accessScope.orgIds.has(p.providerOrgId)) ||
              isGlobalModCaller)
        )
    );

    const visibleManagedOps = currentUser
      ? allManagedOps.filter((op) => accessScope.managedClientIds.has(op.clientId) || isGlobalModCaller)
      : [];

    const visibleCommunities = allCommunities.filter(
      (c) =>
        isPublicCommunity(c) ||
        Boolean(currentUser && (c.ownerId === currentUser.id || joinedCommIds.has(c.id) || isGlobalModCaller))
    );
    const visibleCommunityIds = new Set(visibleCommunities.map((c) => c.id));
    const visibleEvents = allEvents.filter(
      (ev) => ev.communityId === null || visibleCommunityIds.has(ev.communityId)
    );

    const visibleAssets = allAssets.filter(
      (a) =>
        (a.visibility === 'public' && (a.reviewStatus === 'published' || a.status === 'published')) ||
        Boolean(currentUser && (accessScope.accessibleAssetIds.has(a.id) || isGlobalModCaller))
    );
    const visibleAssetIds = new Set(visibleAssets.map((a) => a.id));

    const [publicBlenderVersions, allResourceAssetLinks, scopedCollaborators, scopedReviews] = await Promise.all([
      !currentUser
        ? db
            .select({
              id: blenderAssetVersions.id,
              assetProjectId: blenderAssetVersions.assetProjectId,
              uploadedByUserId: blenderAssetVersions.uploadedByUserId,
              version: blenderAssetVersions.version,
              releaseNotes: blenderAssetVersions.releaseNotes,
              fileName: blenderAssetVersions.fileName,
              fileSizeBytes: blenderAssetVersions.fileSizeBytes,
              sha256: blenderAssetVersions.sha256,
              mimeType: blenderAssetVersions.mimeType,
              qaSummary: blenderAssetVersions.qaSummary,
              visibility: blenderAssetVersions.visibility,
              publishApproved: blenderAssetVersions.publishApproved,
              isCurrent: blenderAssetVersions.isCurrent,
              restoredFromVersionId: blenderAssetVersions.restoredFromVersionId,
              reviewStatus: blenderAssetVersions.reviewStatus,
              reviewedByUserId: blenderAssetVersions.reviewedByUserId,
              reviewedAt: blenderAssetVersions.reviewedAt,
              reviewNote: blenderAssetVersions.reviewNote,
              source: blenderAssetVersions.source,
              downloadCount: blenderAssetVersions.downloadCount,
              createdAt: blenderAssetVersions.createdAt,
            })
            .from(blenderAssetVersions)
            .where(and(eq(blenderAssetVersions.visibility, 'public'), eq(blenderAssetVersions.publishApproved, true)))
            .orderBy(desc(blenderAssetVersions.createdAt))
            .limit(60)
        : Promise.resolve([]),
      db.select().from(resourceAssetLinks).orderBy(desc(resourceAssetLinks.createdAt)),
      currentUser && accessScope.accessibleAssetIds.size > 0
        ? db
            .select()
            .from(assetCollaborators)
            .where(inArray(assetCollaborators.assetProjectId, Array.from(accessScope.accessibleAssetIds)))
        : Promise.resolve([]),
      visibleAssetIds.size > 0
        ? db
            .select()
            .from(assetReviews)
            .where(inArray(assetReviews.assetProjectId, Array.from(visibleAssetIds)))
            .orderBy(desc(assetReviews.createdAt))
            .limit(100)
        : Promise.resolve([]),
    ]);

    const visibleBlenderVersions = currentUser ? userBlenderVersions : publicBlenderVersions;
    const visibleResourceAssetLinks = allResourceAssetLinks.filter((l) => visibleAssetIds.has(l.assetProjectId));

    const safeIntegrations = currentUser
      ? allIntegrations.filter((i) => i.userId === currentUser.id)
      : [];

    const publicOAuthUserIds = new Set(
      allUsers
        .filter((u) => u.playerPassPublic && sanitizePlayerPassPrivacy(u.playerPassPrivacy).showOAuthAccounts)
        .map((u) => u.id)
    );
    const publicOAuthBadges: Record<
      number,
      { provider: string; username: string; profileUrl?: string; isLive?: boolean; label?: string }[]
    > = {};
    for (const item of allIntegrations) {
      if (!publicOAuthUserIds.has(item.userId)) continue;
      if (!(OAUTH_VERIFIED_PROVIDERS as readonly string[]).includes(item.provider)) continue;
      if (item.status !== 'connected' || !item.providerUsername) continue;
      if (!publicOAuthBadges[item.userId]) {
        publicOAuthBadges[item.userId] = [];
      }
      if (!publicOAuthBadges[item.userId].some((b) => b.provider === item.provider)) {
        const cleanHandle = item.providerUsername.replace(/^@/, '').replace(/[^A-Za-z0-9_.-]/g, '');
        let profileUrl: string | undefined;
        let isLive = false;
        let label: string | undefined;
        if (item.provider === 'GitHub OAuth' && cleanHandle) {
          profileUrl = `https://github.com/${cleanHandle}`;
        } else if (item.provider === 'Twitch OAuth' && cleanHandle) {
          profileUrl = `https://twitch.tv/${cleanHandle}`;
          isLive = item.config?.streamLive === 'true';
          label = item.config?.streamTitle || undefined;
        } else if (item.provider === 'YouTube OAuth') {
          const channelId = item.config?.channelId || item.providerAccountId || '';
          if (/^UC[A-Za-z0-9_-]+$/.test(channelId)) {
            profileUrl = `https://www.youtube.com/channel/${channelId}`;
          } else if (cleanHandle) {
            profileUrl = `https://www.youtube.com/@${cleanHandle}`;
          }
          label = item.config?.channelTitle || item.providerUsername;
        } else if (item.provider === 'Discord OAuth2' && item.providerAccountId && /^\d+$/.test(item.providerAccountId)) {
          profileUrl = `https://discord.com/users/${item.providerAccountId}`;
        }
        publicOAuthBadges[item.userId].push({
          provider: item.provider,
          username: item.providerUsername,
          profileUrl,
          ...(isLive ? { isLive: true } : {}),
          ...(label ? { label } : {}),
        });
      }
    }

    const resourceScopeCtx = await buildCallerResourceScopeContext(
      currentUser
        ? { id: currentUser.id, roles: currentUser.roles, accountStatus: currentUser.accountStatus }
        : null,
      accessScope.orgIds,
      new Set()
    );
    const { visibleResourceIds, accessibleResourceIds } = resolveResourceVisibilityAndAccess(
      allResources,
      resourceScopeCtx
    );
    const visibleResources = allResources
      .filter((r) => visibleResourceIds.has(r.id))
      .map((r) => sanitizeResourceForStorefront(r, accessibleResourceIds.has(r.id)));
    const safeReleases = allReleases
      .filter((r) => accessibleResourceIds.has(r.resourceId))
      .map((r) => {
        const { packageStoragePath, ...rest } = r;
        return {
          ...rest,
          hasPackage: Boolean(packageStoragePath),
        };
      });
    const visibleCompatTests = allTests.filter((t) => accessibleResourceIds.has(t.resourceId));
    const visibleBenchmarks = allBenchmarks.filter((b) => accessibleResourceIds.has(b.resourceId));

    const visibleCampaigns = allCampaigns.filter(
      (camp) =>
        isPublicActiveCampaign(camp) ||
        Boolean(currentUser && (camp.creatorId === currentUser.id || isGlobalModCaller))
    );
    const campaignOwnerMap = new Map(allCampaigns.map((c) => [c.id, c.creatorId]));
    const visibleCampaignIds = new Set(visibleCampaigns.map((c) => c.id));
    const visibleSubmissions = allSubmissions
      .filter((sub) => {
        if (!visibleCampaignIds.has(sub.campaignId)) return false;
        const isParticipant = Boolean(currentUser && sub.participantUserId === currentUser.id);
        const isCampaignOwner = Boolean(currentUser && campaignOwnerMap.get(sub.campaignId) === currentUser.id);
        if (isParticipant || isCampaignOwner || isGlobalModCaller) return true;
        return sub.status === 'verified';
      })
      .map((sub) => {
        const isParticipant = Boolean(currentUser && sub.participantUserId === currentUser.id);
        const isCampaignOwner = Boolean(currentUser && campaignOwnerMap.get(sub.campaignId) === currentUser.id);
        if (isParticipant || isCampaignOwner || isGlobalModCaller) return sub;
        return {
          ...sub,
          participantUserId: null,
          evidenceUrl: '',
          notes: '',
        };
      });

    const visibleIssueIdSet = new Set(visibleIssueIds);
    const visibleIssueVotes = allIssueVotes.filter((v) => visibleIssueIdSet.has(v.issueId));
    const visibleIssueWatchers = currentUser
      ? (allIssueWatchers || []).filter((w) => visibleIssueIdSet.has(w.issueId) && w.userId === currentUser.id)
      : [];

    const safeUsers = allUsers.map((u) => {
      const isSelfOrMod = Boolean(currentUser && (u.id === currentUser.id || isGlobalModCaller));
      if (u.playerPassPublic || isSelfOrMod) return u;
      return {
        ...u,
        portfolioLinks: [],
        playerPassSlug: '',
      };
    });

    return NextResponse.json({
      currentUser,
      users: safeUsers,
      organizations: allOrgs,
      servers: safeServers,
      resources: visibleResources,
      releases: safeReleases,
      compatibilityTests: visibleCompatTests,
      serverResources: visibleServerResources,
      clusters: allClusters,
      issues: visibleIssues,
      issueComments: visibleComments,
      issueHistory: visibleIssueHistory,
      fixVerifications: visibleVerifications,
      communities: visibleCommunities,
      posts: visiblePosts,
      postComments: visiblePostComments,
      campaigns: visibleCampaigns,
      campaignSubmissions: visibleSubmissions,
      assetProjects: visibleAssets,
      events: visibleEvents,
      integrations: safeIntegrations,
      credentials: allCredentials.filter((c) => c.consentVisible || (currentUser && c.userId === currentUser.id)),
      managedClients: safeManagedClients,
      managedHostingPlans: visibleManagedPlans,
      managedOperations: visibleManagedOps,
      follows: userFollows,
      friendships: userFriendships,
      notifications: userNotifications,
      communityMemberships: userCommunityMemberships,
      communityMembers: scopedCommunityMembers,
      tickets: userTickets,
      ticketReplies: userTicketReplies,
      clipProjects: userClips,
      userReactions,
      moderationReports: scopedReports,
      organizationMembers: orgMembers,
      auditLogs: userAuditLogs,
      recentEvents,
      resourceBenchmarks: visibleBenchmarks,
      issueVotes: visibleIssueVotes,
      issueWatchers: visibleIssueWatchers,
      fivemServerKeys: userFivemServerKeys,
      fivemHeartbeats: userFivemHeartbeats,
      obsConnections: userObsConnections,
      obsPairingSessions: userObsPairings,
      obsOverlayPresets: userObsPresets,
      obsControlCommands: userObsCommands,
      obsStreamSessions: userObsSessions,
      obsCreatorAlerts: userObsAlerts,
      blenderSessions: userBlenderSessions,
      blenderAssetVersions: visibleBlenderVersions,
      assetCollaborators: scopedCollaborators,
      assetReviews: scopedReviews,
      resourceAssetLinks: visibleResourceAssetLinks,
      youtubeConnections: userYoutubeConns,
      youtubeTranscripts: userYoutubeTranscripts,
      integrationHealth,
      foundingMembers: allFoundingMembers,
      userEventRsvps,
      publicOAuthBadges,
      metrics: {
        totalServers: serverCountRes[0]?.count ?? safeServers.length,
        totalResources: resourceCountRes[0]?.count ?? visibleResources.length,
        totalIssues: publicIssueTotalRes[0]?.count ?? visibleIssues.length,
        openIssuesCount: publicIssueOpenRes[0]?.count ?? visibleIssues.filter((i) => !['Resolved', 'Fix Released', "Won't Fix", 'Duplicate'].includes(i.status)).length,
        resolvedIssuesCount: publicIssueResolvedRes[0]?.count ?? visibleIssues.filter((i) => i.status === 'Resolved' || i.status === 'Fix Released').length,
        totalCommunities: communityCountRes[0]?.count ?? visibleCommunities.length,
      },
    });
  } catch (err) {
    const setupReason = classifyDatabaseSetupError(err);
    if (setupReason) {
      const safeInfo =
        setupReason === 'database_unreachable'
          ? extractSafeDatabaseErrorInfo(err, getDatabaseUrl())
          : setupReason === 'database_unconfigured'
          ? { code: diagnoseDatabaseUrl().issue, hint: diagnoseDatabaseUrl().hint }
          : extractSafeSchemaMissingInfo(err);
      return NextResponse.json(
        buildSetupRequiredBootstrapPayload(setupReason, {
          setupHint: safeInfo.hint,
          setupErrorCode: safeInfo.code,
        })
      );
    }
    logRouteError('Bootstrap GET failed', err);
    return NextResponse.json({ error: 'Failed to load platform data' }, { status: 500 });
  }
}
