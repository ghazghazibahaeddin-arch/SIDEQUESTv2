import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerUser, revokeSessionFromRequest, recordAuditLog, ALL_PLATFORM_ROLES } from '@/src/lib/auth.ts';
import {
  isValidHexColor,
  normalizeUserHandle,
  sanitizePortfolioLinks,
} from '@/src/lib/integration-utils.ts';
import { sanitizePlayerPassPrivacy } from '@/src/lib/player-pass.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  authCredentials,
  users,
  organizations,
  organizationMembers,
  servers,
  communities,
  communityMembers,
  integrations,
  credentials,
  follows,
  friendships,
  notifications,
  conversationMembers,
  messages,
  conversations,
  postComments,
  postReactions,
  posts,
  clipProjects,
  ticketReplies,
  tickets,
  managedClients,
  managedHostingPlans,
  managedOperations,
  assetProjects,
  fivemServerKeys,
  obsConnections,
  obsPairingSessions,
  blenderOauthCodes,
  blenderSessions,
  blenderAssetVersions,
  youtubeConnections,
  youtubeTranscripts,
  foundingMembers,
  issueVotes,
  resourceBenchmarks,
  compatibilityTests,
  moderationReports,
  eventRsvps,
  communityEvents,
  auditLogs,
  eventsLog,
  campaignSubmissions,
  fixVerifications,
  issueComments,
  issueHistory,
  issues,
} from '@/src/db/schema.ts';
import { and, eq, inArray, ne, or, sql } from 'drizzle-orm';
import crypto from 'node:crypto';

import { generatePrefixedSecret } from '@/src/lib/crypto-vault.ts';

const WORKSPACE_BY_ROLE: Record<string, string> = {
  Player: 'player',
  'Server Owner': 'server_os',
  'Server Administrator': 'server_os',
  'Server Staff': 'server_os',
  Developer: 'developer_workbench',
  'Developer Team Member': 'developer_workbench',
  Creator: 'creator_hub',
  Streamer: 'creator_hub',
  'Community Owner': 'community_os',
  'Community Moderator': 'community_os',
  '3D Artist': 'asset_studio',
  'Asset Team Member': 'asset_studio',
  'Managed Provider': 'managed_ops',
  'Provider Support Agent': 'managed_ops',
  'Enterprise Organization Owner': 'managed_ops',
};

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ user: null, setupRequired: true }, { status: 200 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ user: null }, { status: 200 });
  }
  if (req.nextUrl.searchParams.get('export') === '1') {
    return NextResponse.json({
      exportedAt: new Date().toISOString(),
      platform: 'SIDEQUEST NETWORK',
      profile: user,
      disclosure: 'Personal identity and preference export. Passwords and third-party tokens are never included.',
    });
  }
  return NextResponse.json({ user });
}

// POST /api/me — Complete Role-Based Registration & Initial Workspace Setup
export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }

  try {
    const body = await parseJsonBody<Record<string, any>>(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }
    if (Array.isArray(body.roles)) {
      const unauthorizedPriv = body.roles
        .map((r: unknown) => String(r))
        .filter(
          (r: string) =>
            (r === 'SIDEQUEST Administrator' || r === 'SIDEQUEST Moderator') &&
            !user.roles.includes(r)
        );
      if (unauthorizedPriv.length > 0) {
        return NextResponse.json(
          { error: 'Privileged platform roles cannot be self-assigned.' },
          { status: 403 }
        );
      }
    }
    const heldPrivPost = user.roles.filter(
      (r: string) => r === 'SIDEQUEST Administrator' || r === 'SIDEQUEST Moderator'
    );
    const validRoles = Array.isArray(body.roles)
      ? Array.from(
          new Set([
            ...heldPrivPost,
            ...body.roles
              .map((r: unknown) => String(r))
              .filter(
                (r: string) =>
                  (ALL_PLATFORM_ROLES as readonly string[]).includes(r) &&
                  r !== 'SIDEQUEST Administrator' &&
                  r !== 'SIDEQUEST Moderator'
              ),
          ])
        )
      : [];
    const rolesToSet = validRoles.length > 0 ? validRoles : user.roles;
    const primaryRole = String(body.primaryRole || rolesToSet[0] || 'Player');
    const canAdminWorkspacePost = rolesToSet.some(
      (r: string) => r === 'SIDEQUEST Administrator' || r === 'SIDEQUEST Moderator'
    );
    const ALLOWED_WORKSPACES = new Set([
      'player',
      'server_os',
      'developer_workbench',
      'creator_hub',
      'community_os',
      'asset_studio',
      'managed_ops',
      ...(canAdminWorkspacePost ? ['admin'] : []),
    ]);
    const activeWorkspace =
      typeof body.activeWorkspace === 'string' && ALLOWED_WORKSPACES.has(body.activeWorkspace)
        ? body.activeWorkspace
        : canAdminWorkspacePost &&
            (primaryRole === 'SIDEQUEST Administrator' || primaryRole === 'SIDEQUEST Moderator')
          ? 'admin'
          : WORKSPACE_BY_ROLE[primaryRole] || 'player';

    let nextHandle = user.handle;
    if (typeof body.handle === 'string' && body.handle.trim()) {
      const cleaned = body.handle
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '')
        .slice(0, 24);
      if (cleaned.length >= 3) {
        const collision = await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.handle, cleaned), ne(users.id, user.id)))
          .limit(1);
        if (collision.length > 0) {
          return NextResponse.json(
            { error: `Handle @${cleaned} is already taken. Choose another.` },
            { status: 409 }
          );
        }
        nextHandle = cleaned;
      }
    }

    const [updatedUser] = await db
      .update(users)
      .set({
        displayName:
          typeof body.displayName === 'string' && body.displayName.trim()
            ? body.displayName.trim().slice(0, 60)
            : user.displayName,
        handle: nextHandle,
        playerPassSlug: `pass-${nextHandle}`,
        bio: typeof body.bio === 'string' ? body.bio.slice(0, 400) : user.bio,
        locale: body.locale === 'ar' || body.locale === 'en' ? body.locale : user.locale,
        roles: rolesToSet,
        activeWorkspace,
        frameworks: Array.isArray(body.frameworks) ? body.frameworks.slice(0, 10) : user.frameworks,
        languages: Array.isArray(body.languages) ? body.languages.slice(0, 8) : user.languages,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id))
      .returning();

    // Optional starter workspace creation chosen during sign-up
    const starterName = typeof body.starterWorkspaceName === 'string' ? body.starterWorkspaceName.trim() : '';
    let starterEntity: Record<string, unknown> | null = null;

    if (starterName) {
      const slugBase = starterName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30) || 'workspace';
      const suffix = Date.now().toString().slice(-4);

      if (rolesToSet.includes('Server Owner')) {
        const [org] = await db
          .insert(organizations)
          .values({
            name: `${starterName} Network`,
            slug: `${slugBase}-net-${suffix}`,
            type: 'server_network',
            ownerId: user.id,
            description: 'Registered via Server Owner onboarding.',
          })
          .returning();

        await db.insert(organizationMembers).values({
          organizationId: org.id,
          userId: user.id,
          role: 'Server Owner',
          permissions: ['manage_servers', 'manage_issues', 'manage_team'],
        });

        const generated = generatePrefixedSecret('sq_srv', 24);
        const maskedPrefix = `${generated.keyPrefix}...`;
        const [srv] = await db
          .insert(servers)
          .values({
            organizationId: org.id,
            ownerId: user.id,
            name: starterName.slice(0, 80),
            slug: `${slugBase}-${suffix}`,
            framework: Array.isArray(body.frameworks) && body.frameworks[0] ? String(body.frameworks[0]) : 'Qbox',
            language: Array.isArray(body.languages) && body.languages[0] ? String(body.languages[0]) : 'English',
            ingestKey: maskedPrefix,
          })
          .returning();

        await db.insert(fivemServerKeys).values({
          serverId: srv.id,
          keyPrefix: generated.keyPrefix,
          keyHash: generated.keyHash,
          label: 'Primary Server Key',
          status: 'active',
          createdByUserId: user.id,
        });

        starterEntity = {
          server: srv,
          organization: org,
          plaintextKeyOnce: generated.plaintext,
        };
      } else if (rolesToSet.includes('Community Owner')) {
        const [comm] = await db
          .insert(communities)
          .values({
            name: starterName.slice(0, 80),
            slug: `${slugBase}-${suffix}`,
            ownerId: user.id,
            language: Array.isArray(body.languages) && body.languages[0] ? String(body.languages[0]) : 'English',
            category: 'FiveM',
            memberCount: 1,
          })
          .returning();
        await db.insert(communityMembers).values({
          communityId: comm.id,
          userId: user.id,
          role: 'owner',
          status: 'active',
        });
        starterEntity = { community: comm };
      }
    }

    await recordAuditLog({
      actorUserId: user.id,
      action: 'ACCOUNT_REGISTERED_ROLES',
      targetType: 'user',
      targetId: String(user.id),
      metadata: { roles: rolesToSet, activeWorkspace },
    });

    return NextResponse.json({ user: updatedUser, starterEntity }, { status: 200 });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Registration onboarding POST failed', err);
    return NextResponse.json({ error: 'Failed to finalize registration profile' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }

  try {
    const body = await parseJsonBody<Record<string, any>>(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }
    if (Array.isArray(body.roles)) {
      const unauthorizedPriv = body.roles
        .map((r: unknown) => String(r))
        .filter(
          (r: string) =>
            (r === 'SIDEQUEST Administrator' || r === 'SIDEQUEST Moderator') &&
            !user.roles.includes(r)
        );
      if (unauthorizedPriv.length > 0) {
        return NextResponse.json(
          { error: 'Privileged platform roles cannot be self-assigned.' },
          { status: 403 }
        );
      }
    }
    const heldPrivPatch = user.roles.filter(
      (r: string) => r === 'SIDEQUEST Administrator' || r === 'SIDEQUEST Moderator'
    );
    const validRoles: string[] | undefined = Array.isArray(body.roles)
      ? Array.from(
          new Set([
            ...heldPrivPatch,
            ...body.roles
              .map((r: unknown) => String(r))
              .filter(
                (r: string) =>
                  (ALL_PLATFORM_ROLES as readonly string[]).includes(r) &&
                  r !== 'SIDEQUEST Administrator' &&
                  r !== 'SIDEQUEST Moderator'
              ),
          ])
        )
      : undefined;

    let nextHandle = user.handle;
    let nextPassSlug = user.playerPassSlug;
    if (typeof body.handle === 'string' && body.handle.trim() !== '') {
      const normalized = normalizeUserHandle(body.handle);
      if (!normalized) {
        return NextResponse.json(
          { error: 'Handle must be 3-24 characters using lowercase letters, numbers, or underscores.' },
          { status: 400 }
        );
      }
      if (normalized !== user.handle) {
        const collision = await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.handle, normalized), ne(users.id, user.id)))
          .limit(1);
        if (collision.length > 0) {
          return NextResponse.json({ error: `Handle @${normalized} is already taken.` }, { status: 409 });
        }
        nextHandle = normalized;
        nextPassSlug = `pass-${normalized}`;
      }
    }

    const nextAvatarColor =
      typeof body.avatarColor === 'string' && isValidHexColor(body.avatarColor)
        ? body.avatarColor.trim()
        : user.avatarColor;

    const nextPortfolioLinks = Array.isArray(body.portfolioLinks)
      ? sanitizePortfolioLinks(body.portfolioLinks)
      : user.portfolioLinks;

    const nextRoles = validRoles && validRoles.length > 0 ? validRoles : user.roles;
    const canAdminWorkspace = nextRoles.some(
      (r) => r === 'SIDEQUEST Administrator' || r === 'SIDEQUEST Moderator'
    );
    const ALLOWED_PATCH_WORKSPACES = new Set([
      'player',
      'server_os',
      'developer_workbench',
      'creator_hub',
      'community_os',
      'asset_studio',
      'managed_ops',
      ...(canAdminWorkspace ? ['admin'] : []),
    ]);
    const nextWorkspace =
      typeof body.activeWorkspace === 'string' && ALLOWED_PATCH_WORKSPACES.has(body.activeWorkspace)
        ? body.activeWorkspace
        : user.activeWorkspace;

    let nextOnboarding = user.onboardingState || { completedSteps: [], skipped: false };
    if (body.onboardingState && typeof body.onboardingState === 'object') {
      const ob = body.onboardingState as Record<string, unknown>;
      const requestedPrimaryRole = typeof ob.primaryRole === 'string' ? ob.primaryRole : '';
      if (
        (requestedPrimaryRole === 'SIDEQUEST Administrator' ||
          requestedPrimaryRole === 'SIDEQUEST Moderator') &&
        !user.roles.includes(requestedPrimaryRole)
      ) {
        return NextResponse.json(
          { error: 'Privileged platform roles cannot be self-assigned.' },
          { status: 403 }
        );
      }
      nextOnboarding = {
        completedSteps: Array.isArray(ob.completedSteps)
          ? Array.from(new Set(ob.completedSteps.map((s) => String(s).slice(0, 64)))).slice(0, 20)
          : nextOnboarding.completedSteps || [],
        skipped: typeof ob.skipped === 'boolean' ? ob.skipped : Boolean(nextOnboarding.skipped),
        primaryRole:
          requestedPrimaryRole &&
          (ALL_PLATFORM_ROLES as readonly string[]).includes(requestedPrimaryRole) &&
          ((requestedPrimaryRole !== 'SIDEQUEST Administrator' &&
            requestedPrimaryRole !== 'SIDEQUEST Moderator') ||
            user.roles.includes(requestedPrimaryRole))
            ? requestedPrimaryRole
            : nextOnboarding.primaryRole,
        updatedAt: new Date().toISOString(),
      };
    }

    const updated = await db
      .update(users)
      .set({
        displayName:
          typeof body.displayName === 'string' && body.displayName.trim()
            ? body.displayName.trim().slice(0, 60)
            : user.displayName,
        handle: nextHandle,
        playerPassSlug: nextPassSlug,
        avatarColor: nextAvatarColor,
        bio: typeof body.bio === 'string' ? body.bio.slice(0, 400) : user.bio,
        locale: body.locale === 'ar' || body.locale === 'en' ? body.locale : user.locale,
        theme: body.theme === 'light' || body.theme === 'dark' ? body.theme : user.theme,
        roles: nextRoles,
        activeWorkspace: nextWorkspace,
        interests: Array.isArray(body.interests) ? body.interests.slice(0, 12) : user.interests,
        skills: Array.isArray(body.skills) ? body.skills.slice(0, 15) : user.skills,
        frameworks: Array.isArray(body.frameworks) ? body.frameworks.slice(0, 10) : user.frameworks,
        languages: Array.isArray(body.languages) ? body.languages.slice(0, 8) : user.languages,
        portfolioLinks: nextPortfolioLinks,
        messagePrivacy: ['everyone', 'friends', 'followed', 'nobody'].includes(body.messagePrivacy)
          ? body.messagePrivacy
          : user.messagePrivacy,
        playerPassPublic: typeof body.playerPassPublic === 'boolean' ? body.playerPassPublic : user.playerPassPublic,
        playerPassPrivacy:
          body.playerPassPrivacy && typeof body.playerPassPrivacy === 'object'
            ? sanitizePlayerPassPrivacy(body.playerPassPrivacy, user.playerPassPrivacy)
            : user.playerPassPrivacy,
        twoFactorEnabled: typeof body.twoFactorEnabled === 'boolean' ? body.twoFactorEnabled : user.twoFactorEnabled,
        notificationPrefs:
          body.notificationPrefs && typeof body.notificationPrefs === 'object'
            ? body.notificationPrefs
            : user.notificationPrefs,
        safetyPrefs:
          body.safetyPrefs && typeof body.safetyPrefs === 'object'
            ? body.safetyPrefs
            : user.safetyPrefs,
        onboardingState: nextOnboarding,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id))
      .returning();

    await recordAuditLog({
      actorUserId: user.id,
      action: 'PROFILE_UPDATED',
      targetType: 'user',
      targetId: String(user.id),
      metadata: { updatedFields: Object.keys(body) },
    });

    return NextResponse.json({ user: updated[0] });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Update profile failed', err);
    return NextResponse.json({ error: 'Failed to update profile' }, { status: 500 });
  }
}

// DELETE /api/me — Self-service personal account deletion
export async function DELETE(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }

  try {
    if (user.supabaseUserId) {
      const { createSupabaseAdminClient } = await import('@/src/lib/supabase/server.ts');
      const sbAdmin = createSupabaseAdminClient();
      if (!sbAdmin) {
        return NextResponse.json(
          { error: 'Identity provider admin client is unavailable; account deletion aborted to prevent partial removal.' },
          { status: 503 }
        );
      }
      const { error: authDelError } = await sbAdmin.auth.admin.deleteUser(user.supabaseUserId);
      if (authDelError) {
        logRouteError('Supabase Auth user deletion failed', authDelError);
        return NextResponse.json(
          { error: 'Failed to delete identity provider account. Please try again later.' },
          { status: 502 }
        );
      }
    }
    await revokeSessionFromRequest(req);
    await db.transaction(async (tx) => {
      await tx.delete(authCredentials).where(eq(authCredentials.userId, user.id));
      await tx.delete(integrations).where(eq(integrations.userId, user.id));
      await tx.delete(credentials).where(eq(credentials.userId, user.id));
      await tx.delete(fivemServerKeys).where(eq(fivemServerKeys.createdByUserId, user.id));
      await tx.delete(obsConnections).where(eq(obsConnections.userId, user.id));
      await tx.delete(obsPairingSessions).where(eq(obsPairingSessions.userId, user.id));
      await tx.delete(blenderOauthCodes).where(eq(blenderOauthCodes.userId, user.id));
      await tx.delete(blenderSessions).where(eq(blenderSessions.userId, user.id));
      await tx.delete(youtubeConnections).where(eq(youtubeConnections.userId, user.id));
      await tx.delete(youtubeTranscripts).where(eq(youtubeTranscripts.userId, user.id));
      await tx.delete(foundingMembers).where(eq(foundingMembers.userId, user.id));
      await tx.delete(issueVotes).where(eq(issueVotes.userId, user.id));
      await tx.delete(resourceBenchmarks).where(eq(resourceBenchmarks.testedByUserId, user.id));
      await tx.delete(compatibilityTests).where(eq(compatibilityTests.testedByUserId, user.id));
      await tx.delete(moderationReports).where(eq(moderationReports.reporterId, user.id));
      await tx
        .update(moderationReports)
        .set({ reviewerId: null })
        .where(eq(moderationReports.reviewerId, user.id));

      const userRsvps = await tx
        .select({ eventId: eventRsvps.eventId })
        .from(eventRsvps)
        .where(eq(eventRsvps.userId, user.id));
      if (userRsvps.length > 0) {
        const eventIds = Array.from(new Set(userRsvps.map((r) => r.eventId)));
        await tx.delete(eventRsvps).where(eq(eventRsvps.userId, user.id));
        await tx
          .update(communityEvents)
          .set({ attendeeCount: sql`GREATEST(0, ${communityEvents.attendeeCount} - 1)` })
          .where(inArray(communityEvents.id, eventIds));
      }

      await tx.delete(follows).where(eq(follows.followerId, user.id));
      await tx
        .delete(friendships)
        .where(or(eq(friendships.requesterId, user.id), eq(friendships.addresseeId, user.id)));
      await tx.delete(notifications).where(eq(notifications.userId, user.id));
      await tx.delete(clipProjects).where(eq(clipProjects.ownerId, user.id));
      await tx.delete(postReactions).where(eq(postReactions.userId, user.id));
      await tx.delete(postComments).where(eq(postComments.authorId, user.id));
      await tx.delete(posts).where(eq(posts.authorId, user.id));
      await tx.delete(messages).where(eq(messages.senderId, user.id));
      await tx.delete(conversationMembers).where(eq(conversationMembers.userId, user.id));
      await tx.delete(conversations).where(eq(conversations.creatorId, user.id));
      await tx.delete(ticketReplies).where(eq(ticketReplies.authorId, user.id));
      await tx
        .update(tickets)
        .set({ assignedToId: null })
        .where(eq(tickets.assignedToId, user.id));
      await tx.delete(tickets).where(eq(tickets.requesterId, user.id));
      await tx
        .update(managedClients)
        .set({ clientUserId: null })
        .where(eq(managedClients.clientUserId, user.id));
      await tx
        .update(managedOperations)
        .set({ requestedByUserId: null })
        .where(eq(managedOperations.requestedByUserId, user.id));
      const ownedClients = await tx
        .select({ id: managedClients.id })
        .from(managedClients)
        .where(eq(managedClients.ownerId, user.id));
      if (ownedClients.length > 0) {
        await tx
          .delete(managedOperations)
          .where(inArray(managedOperations.clientId, ownedClients.map((c) => c.id)));
      }
      await tx.delete(managedClients).where(eq(managedClients.ownerId, user.id));
      await tx.delete(managedHostingPlans).where(eq(managedHostingPlans.ownerId, user.id));

      const ownedAssets = await tx
        .select({ id: assetProjects.id })
        .from(assetProjects)
        .where(eq(assetProjects.ownerId, user.id));
      const ownedAssetIds = ownedAssets.map((a) => a.id);
      if (ownedAssetIds.length > 0) {
        await tx
          .delete(blenderAssetVersions)
          .where(
            or(
              eq(blenderAssetVersions.uploadedByUserId, user.id),
              inArray(blenderAssetVersions.assetProjectId, ownedAssetIds)
            )
          );
      } else {
        await tx
          .delete(blenderAssetVersions)
          .where(eq(blenderAssetVersions.uploadedByUserId, user.id));
      }
      await tx.delete(assetProjects).where(eq(assetProjects.ownerId, user.id));
      await tx.delete(communityMembers).where(eq(communityMembers.userId, user.id));
      await tx.delete(organizationMembers).where(eq(organizationMembers.userId, user.id));

      await tx
        .update(campaignSubmissions)
        .set({ participantUserId: null })
        .where(eq(campaignSubmissions.participantUserId, user.id));
      await tx
        .update(campaignSubmissions)
        .set({ reviewedBy: null })
        .where(eq(campaignSubmissions.reviewedBy, user.id));
      await tx
        .update(fixVerifications)
        .set({ verifierUserId: null })
        .where(eq(fixVerifications.verifierUserId, user.id));
      await tx
        .update(issueComments)
        .set({ authorUserId: null })
        .where(eq(issueComments.authorUserId, user.id));
      await tx
        .update(issueHistory)
        .set({ actorUserId: null })
        .where(eq(issueHistory.actorUserId, user.id));
      await tx
        .update(issues)
        .set({ reporterUserId: null })
        .where(eq(issues.reporterUserId, user.id));
      await tx
        .update(issues)
        .set({ assignedStaffId: null })
        .where(eq(issues.assignedStaffId, user.id));
      await tx
        .update(issues)
        .set({ assignedDeveloperId: null })
        .where(eq(issues.assignedDeveloperId, user.id));
      await tx
        .update(auditLogs)
        .set({ actorUserId: null })
        .where(eq(auditLogs.actorUserId, user.id));
      await tx
        .update(eventsLog)
        .set({ actorId: null })
        .where(eq(eventsLog.actorId, user.id));
    });

    // Preserve user row anonymity if ON DELETE RESTRICT tables (e.g., billing/orders) reference them,
    // or delete cleanly when unreferenced. Kept outside the cleanup transaction so a 23503 FK error
    // does not abort the transaction before the anonymization fallback runs.
    try {
      await db.delete(users).where(eq(users.id, user.id));
    } catch {
      const anonSuffix = crypto.randomBytes(4).toString('hex');
      await db
        .update(users)
        .set({
          uid: `deleted_${anonSuffix}`,
          supabaseUserId: null,
          email: `deleted_${anonSuffix}@deleted.local`,
          emailVerified: false,
          accountStatus: 'deleted',
          roles: ['Player'],
          displayName: 'Deleted Account',
          handle: `deleted_${anonSuffix}`,
          bio: '',
          playerPassPublic: false,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id));
    }

    const proto =
      req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() ||
      req.nextUrl.protocol.replace(':', '').toLowerCase();
    const isHttps = proto === 'https';
    const res = NextResponse.json({ deleted: true });
    res.cookies.set('sq_session', '', {
      httpOnly: true,
      sameSite: isHttps ? 'none' : 'lax',
      secure: isHttps,
      ...(isHttps ? { partitioned: true } : {}),
      path: '/',
      maxAge: 0,
    });
    return res;
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Account deletion failed', err);
    return NextResponse.json({ error: 'Failed to delete account' }, { status: 500 });
  }
}
