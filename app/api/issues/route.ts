import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  assetCollaborators,
  assetProjects,
  blenderAssetVersions,
  issues,
  issueComments,
  issueHistory,
  fixVerifications,
  incidentClusters,
  notifications,
  resourceAssetLinks,
  resources,
  servers,
  users,
  issueVotes,
  issueWatchers,
} from '@/src/db/schema.ts';
import { verifyBearerUser, recordAuditLog, emitPlatformEvent, generateUniqueIssueRef } from '@/src/lib/auth.ts';
import { correlateIssueWithNetwork } from '@/src/lib/correlation.ts';
import { dispatchDiscordAutomationWebhook } from '@/src/lib/integrations.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import {
  canUserAccessIssue,
  canUserTriageIssue,
  canUserViewPrivateIssueComment,
  isGlobalModeratorOrAdmin,
  validateIssueSubmission,
  type IssueAccessScope,
} from '@/src/lib/issue-access.ts';
import {
  canViewAssetProject,
  FIXLOOP_PRIORITIES,
  FIXLOOP_STATUSES,
  FIX_VERIFICATION_TYPES,
  resolveUserAccessScope,
} from '@/src/lib/rbac.ts';
import { enforceQuotaGate } from '@/src/lib/billing/quota-store.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import {
  parseJsonBody,
  parsePositiveInt,
  sanitizeEvidenceItem,
  sanitizeEvidenceList,
  sanitizeHttpUrl,
} from '@/src/lib/validation.ts';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import crypto from 'node:crypto';

export const dynamic = 'force-dynamic';

async function getIssueAccessScope(userId: number | null | undefined): Promise<IssueAccessScope> {
  const scope = await resolveUserAccessScope(userId);
  return {
    ownedServerIds: scope.ownedServerIds,
    ownedResourceIds: scope.ownedResourceIds,
    managedAssetIds: scope.managedAssetIds,
    accessibleAssetIds: scope.accessibleAssetIds,
  };
}

function redactIssueForCaller<T extends { isAnonymous: boolean; reporterUserId: number | null; reporterLabel: string; trackingToken: string }>(
  issue: T,
  caller: { id: number; roles: string[] } | null,
  hasTokenAccess = false
): T {
  const isReporterOrMod = Boolean(
    hasTokenAccess ||
      (caller && (caller.id === issue.reporterUserId || isGlobalModeratorOrAdmin(caller.roles)))
  );
  return {
    ...issue,
    reporterUserId: issue.isAnonymous && !isReporterOrMod ? null : issue.reporterUserId,
    reporterLabel: issue.isAnonymous && !isReporterOrMod ? 'Anonymous Player' : issue.reporterLabel,
    trackingToken: hasTokenAccess || (caller && caller.id === issue.reporterUserId) ? issue.trackingToken : '',
  };
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token') || req.nextUrl.searchParams.get('trackingToken');
  const ref = req.nextUrl.searchParams.get('ref')?.toUpperCase();

  if (!isDatabaseConfigured()) {
    if (token || ref) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    return NextResponse.json({ issues: [], setupRequired: true });
  }

  try {
    const caller = await verifyBearerUser(req);
    const scope = await getIssueAccessScope(caller?.id);

    if (token || ref) {
      const matched = await db
        .select()
        .from(issues)
        .where(token ? eq(issues.trackingToken, token) : eq(issues.referenceCode, ref!))
        .limit(1);

      if (matched.length === 0) {
        return NextResponse.json({ error: 'Issue not found' }, { status: 404 });
      }
      const issue = matched[0];
      const hasTokenAccess = Boolean(token && token === issue.trackingToken);
      const canAccess = hasTokenAccess || canUserAccessIssue(caller, issue, scope);

      if (!canAccess) {
        return NextResponse.json({ error: 'Issue is private' }, { status: 403 });
      }

      const [comments, history, verifications] = await Promise.all([
        db.select().from(issueComments).where(eq(issueComments.issueId, issue.id)),
        db.select().from(issueHistory).where(eq(issueHistory.issueId, issue.id)).orderBy(desc(issueHistory.createdAt)),
        db.select().from(fixVerifications).where(eq(fixVerifications.issueId, issue.id)),
      ]);
      return NextResponse.json({
        issue: redactIssueForCaller(issue, caller, hasTokenAccess),
        comments: comments.filter((c) => canUserViewPrivateIssueComment(caller, c, issue, scope)),
        history,
        verifications,
      });
    }

    const isModCaller = Boolean(caller && isGlobalModeratorOrAdmin(caller.roles));
    const ownedSrvArr = Array.from(scope.ownedServerIds);
    const ownedResArr = Array.from(scope.ownedResourceIds);
    const accAssetArr = Array.from(scope.accessibleAssetIds ?? []);
    const visibilityWhere = !caller
      ? eq(issues.isPublic, true)
      : isModCaller
      ? undefined
      : or(
          eq(issues.isPublic, true),
          eq(issues.reporterUserId, caller.id),
          eq(issues.assignedStaffId, caller.id),
          eq(issues.assignedDeveloperId, caller.id),
          ...(ownedSrvArr.length > 0 ? [inArray(issues.serverId, ownedSrvArr)] : []),
          ...(ownedResArr.length > 0 ? [inArray(issues.resourceId, ownedResArr)] : []),
          ...(accAssetArr.length > 0 ? [inArray(issues.assetProjectId, accAssetArr)] : [])
        );

    const allIssues = visibilityWhere
      ? await db.select().from(issues).where(visibilityWhere).orderBy(desc(issues.createdAt)).limit(300)
      : await db.select().from(issues).orderBy(desc(issues.createdAt)).limit(300);

    return NextResponse.json({
      issues: allIssues
        .filter((i) => canUserAccessIssue(caller, i, scope))
        .map((i) => redactIssueForCaller(i, caller)),
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      if (token || ref) {
        return NextResponse.json(
          { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
          { status: 503 }
        );
      }
      return NextResponse.json({ issues: [], setupRequired: true });
    }
    logRouteError('Issues GET failed', err);
    return NextResponse.json({ error: 'Failed to load issues' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  try {
    const user = await verifyBearerUser(req);
    const rl = await checkEndpointRateLimit({
      operation: 'issues_post',
      ip: extractClientIp(req),
      userId: user?.id ?? null,
      maxRequests: 12,
      ipMaxRequests: 12,
      windowMs: 60_000,
      sensitivity: 'standard',
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many issue submissions. Please wait before submitting another report.' },
        { status: 429, headers: rateLimitHeaders(rl) }
      );
    }

    if (!user) {
      // Enforce daily ticket cap for unauthenticated reporters so logging out cannot bypass ticket quotas (#21)
      const anonDailyRl = await checkEndpointRateLimit({
        operation: 'issues_post_anon_daily',
        ip: extractClientIp(req),
        userId: null,
        maxRequests: 5,
        ipMaxRequests: 5,
        windowMs: 24 * 60 * 60 * 1000,
        sensitivity: 'standard',
      });
      if (!anonDailyRl.allowed) {
        return NextResponse.json(
          { error: 'Daily anonymous ticket limit (5/day) reached. Sign in to track and submit additional issues.' },
          { status: 429, headers: rateLimitHeaders(anonDailyRl) }
        );
      }
    }

    const body = await parseJsonBody<Record<string, any>>(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const title = String(body.title || '').trim();
    const description = String(body.description || '').trim();
    const category = String(body.category || 'Other issues').trim();
    const resourceVersion = String(body.resourceVersion || '').trim();
    const requestedPublic = body.isPublic === true;
    const publicPublishConsent = body.publicPublishConsent === true;

    const rawEvidenceStrings = Array.isArray(body.evidenceUrls)
      ? body.evidenceUrls.map((u: unknown) => String(u || '').trim()).filter(Boolean)
      : [];
    const hasInvalidEvidence = rawEvidenceStrings.some((u: string) => !sanitizeEvidenceItem(u));

    const validation = validateIssueSubmission({
      title,
      description,
      resourceVersion,
      isPublic: requestedPublic,
      publicPublishConsent,
    });
    if (hasInvalidEvidence) {
      validation.valid = false;
      validation.fieldErrors.evidenceUrls = 'Evidence links must be valid http:// or https:// URLs.';
    }
    if (!validation.valid) {
      const firstError = Object.values(validation.fieldErrors)[0] || 'Please fix the highlighted fields.';
      return NextResponse.json(
        { error: firstError, fieldErrors: validation.fieldErrors },
        { status: 400 }
      );
    }

    const referenceCode = await generateUniqueIssueRef();
    const trackingToken = `trk-${crypto.randomBytes(8).toString('hex')}`;
    const isAnonymous = Boolean(body.isAnonymous) || !user;
    const serverId = body.serverId ? parsePositiveInt(body.serverId) : null;
    let resourceId = body.resourceId ? parsePositiveInt(body.resourceId) : null;
    const assetProjectId = body.assetProjectId ? parsePositiveInt(body.assetProjectId) : null;
    const assetVersionId = body.assetVersionId ? parsePositiveInt(body.assetVersionId) : null;
    if (body.serverId && !serverId) {
      return NextResponse.json({ error: 'Invalid serverId' }, { status: 400 });
    }
    if (body.resourceId && !resourceId) {
      return NextResponse.json({ error: 'Invalid resourceId' }, { status: 400 });
    }
    if (body.assetProjectId && !assetProjectId) {
      return NextResponse.json({ error: 'Invalid assetProjectId' }, { status: 400 });
    }
    if (body.assetVersionId && !assetVersionId) {
      return NextResponse.json({ error: 'Invalid assetVersionId' }, { status: 400 });
    }
    let serverOwnerRow: { id: number; ownerId: number; name: string } | null = null;
    if (serverId) {
      const [srvCheck] = await db
        .select({ id: servers.id, ownerId: servers.ownerId, name: servers.name })
        .from(servers)
        .where(eq(servers.id, serverId))
        .limit(1);
      if (!srvCheck) {
        return NextResponse.json({ error: 'Referenced FiveM server not found' }, { status: 404 });
      }
      serverOwnerRow = srvCheck;
    }
    let resourceOwnerRow: { id: number; developerId: number; name: string } | null = null;
    if (resourceId) {
      const [resCheck] = await db
        .select({ id: resources.id, developerId: resources.developerId, name: resources.name })
        .from(resources)
        .where(eq(resources.id, resourceId))
        .limit(1);
      if (!resCheck) {
        return NextResponse.json({ error: 'Referenced FiveM resource not found' }, { status: 404 });
      }
      resourceOwnerRow = resCheck;
    } else if (typeof body.resourceName === 'string' && body.resourceName.trim()) {
      const cleanResName = body.resourceName.trim().slice(0, 80);
      const [matchedRes] = await db
        .select({ id: resources.id, developerId: resources.developerId, name: resources.name })
        .from(resources)
        .where(or(eq(resources.name, cleanResName), eq(resources.slug, cleanResName.toLowerCase())))
        .limit(1);
      if (matchedRes) {
        resourceId = matchedRes.id;
        resourceOwnerRow = matchedRes;
      }
    }

    let linkedAssetRow: typeof assetProjects.$inferSelect | null = null;
    if (assetProjectId) {
      const [assetCheck] = await db
        .select()
        .from(assetProjects)
        .where(eq(assetProjects.id, assetProjectId))
        .limit(1);
      if (!assetCheck || !(await canViewAssetProject(user?.id ?? null, assetCheck, user?.roles))) {
        return NextResponse.json({ error: 'Referenced 3D asset project not found or private' }, { status: 404 });
      }
      linkedAssetRow = assetCheck;
      if (assetVersionId) {
        const [verCheck] = await db
          .select({ id: blenderAssetVersions.id })
          .from(blenderAssetVersions)
          .where(and(eq(blenderAssetVersions.id, assetVersionId), eq(blenderAssetVersions.assetProjectId, assetProjectId)))
          .limit(1);
        if (!verCheck) {
          return NextResponse.json({ error: 'Referenced 3D asset version does not belong to that project' }, { status: 400 });
        }
      }
    }

    const evidenceUrls = sanitizeEvidenceList(body.evidenceUrls, 5);
    const isPublic = requestedPublic && publicPublishConsent;

    if (user) {
      const ticketQuota = await enforceQuotaGate({
        workspaceType: 'personal',
        workspaceId: user.id,
        actorUserId: user.id,
        metric: 'tickets',
        delta: 1,
        operationId: `fixloop_issue:${referenceCode}`,
        reason: `Create FIXLOOP issue ${referenceCode}`,
        notifyUserId: user.id,
        metadata: { referenceCode, serverId, resourceId },
      });
      if (!ticketQuota.allowed) {
        return NextResponse.json(ticketQuota.body, { status: ticketQuota.status });
      }
    }

    const inserted = await db
      .insert(issues)
      .values({
        referenceCode,
        trackingToken,
        serverId,
        resourceId,
        assetProjectId,
        assetVersionId,
        resourceName: String(body.resourceName || (linkedAssetRow ? linkedAssetRow.name : '')).slice(0, 80),
        resourceVersion: resourceVersion.slice(0, 32),
        framework: String(body.framework || 'QBCore').slice(0, 40),
        fivemArtifact: String(body.fivemArtifact || '').slice(0, 32),
        reporterUserId: user ? user.id : null,
        reporterLabel: isAnonymous
          ? 'Anonymous Player'
          : user?.displayName || String(body.reporterLabel || 'Player').slice(0, 80),
        isAnonymous,
        isPublic,
        publicPublishConsentAt: isPublic ? new Date() : null,
        category,
        title: title.slice(0, 140),
        description: description.slice(0, 3000),
        reproductionSteps: String(body.reproductionSteps || '').slice(0, 2000),
        mapLocation: String(body.mapLocation || '').slice(0, 120),
        errorSignature: String(body.errorSignature || '').slice(0, 300),
        evidenceUrls,
        priority: ['low', 'medium', 'high', 'critical'].includes(body.priority)
          ? body.priority
          : 'medium',
        status: 'New',
        sourceChannel: ['web', 'fivem_ingame', 'discord'].includes(body.sourceChannel)
          ? body.sourceChannel
          : 'web',
      })
      .returning();

    const createdIssue = inserted[0];

    const notifiedOnCreate = new Set<number>();
    if (linkedAssetRow) {
      const [collabs, resLinks] = await Promise.all([
        db
          .select({ userId: assetCollaborators.userId })
          .from(assetCollaborators)
          .where(eq(assetCollaborators.assetProjectId, linkedAssetRow.id)),
        db
          .select({ resourceId: resourceAssetLinks.resourceId })
          .from(resourceAssetLinks)
          .where(eq(resourceAssetLinks.assetProjectId, linkedAssetRow.id)),
      ]);
      const recipientIds = new Set<number>([linkedAssetRow.ownerId, ...collabs.map((c) => c.userId)]);
      if (resLinks.length > 0) {
        const resDevs = await db
          .select({ developerId: resources.developerId })
          .from(resources)
          .where(inArray(resources.id, resLinks.map((l) => l.resourceId)));
        for (const rd of resDevs) recipientIds.add(rd.developerId);
      }
      if (user) recipientIds.delete(user.id);
      if (recipientIds.size > 0) {
        await db.insert(notifications).values(
          Array.from(recipientIds).map((uid) => {
            notifiedOnCreate.add(uid);
            return {
              userId: uid,
              type: 'fixloop_asset_issue',
              title: `FIXLOOP ${createdIssue.referenceCode}: ${linkedAssetRow.name}`,
              body: createdIssue.title.slice(0, 160),
              linkPath: `/fixloop?issue=${createdIssue.referenceCode}`,
            };
          })
        );
      }
    }

    const issueStakeholderRows: {
      userId: number;
      type: string;
      title: string;
      body: string;
      linkPath: string;
    }[] = [];
    if (
      serverOwnerRow &&
      serverOwnerRow.ownerId !== user?.id &&
      !notifiedOnCreate.has(serverOwnerRow.ownerId)
    ) {
      notifiedOnCreate.add(serverOwnerRow.ownerId);
      issueStakeholderRows.push({
        userId: serverOwnerRow.ownerId,
        type: 'issue_reported',
        title: `FIXLOOP ${createdIssue.referenceCode}: ${serverOwnerRow.name}`,
        body: createdIssue.title.slice(0, 160),
        linkPath: `/fixloop?issue=${createdIssue.referenceCode}`,
      });
    }
    if (
      resourceOwnerRow &&
      resourceOwnerRow.developerId !== user?.id &&
      !notifiedOnCreate.has(resourceOwnerRow.developerId)
    ) {
      notifiedOnCreate.add(resourceOwnerRow.developerId);
      issueStakeholderRows.push({
        userId: resourceOwnerRow.developerId,
        type: 'issue_reported',
        title: `FIXLOOP ${createdIssue.referenceCode}: ${resourceOwnerRow.name}`,
        body: createdIssue.title.slice(0, 160),
        linkPath: `/fixloop?issue=${createdIssue.referenceCode}`,
      });
    }
    if (issueStakeholderRows.length > 0) {
      await db.insert(notifications).values(issueStakeholderRows);
    }

    await db.insert(issueHistory).values({
      issueId: createdIssue.id,
      actorUserId: user?.id ?? null,
      actorLabel: createdIssue.reporterLabel,
      fromStatus: 'New',
      toStatus: 'New',
      note: `Report created via ${createdIssue.sourceChannel}.`,
    });

    const correlation = await correlateIssueWithNetwork(createdIssue.id, {
      resourceName: createdIssue.resourceName || '',
      resourceVersion: createdIssue.resourceVersion || '',
      framework: createdIssue.framework || 'QBCore',
      fivemArtifact: createdIssue.fivemArtifact || '',
      category: createdIssue.category,
      errorSignature: createdIssue.errorSignature || '',
      title: createdIssue.title,
      isPublic: createdIssue.isPublic,
      serverId: createdIssue.serverId,
    });

    await emitPlatformEvent({
      eventType: 'PlayerReportCreated',
      actorId: user?.id ?? null,
      entityType: 'issue',
      entityId: createdIssue.referenceCode,
      payload: {
        category: createdIssue.category,
        serverId: createdIssue.serverId,
        clusterId: correlation.clusterId,
      },
    });

    if (correlation.clusterId) {
      await emitPlatformEvent({
        eventType: 'IssueGrouped',
        actorId: user?.id ?? null,
        entityType: 'incident_cluster',
        entityId: String(correlation.clusterId),
        payload: {
          issueRef: createdIssue.referenceCode,
          confidenceScore: correlation.confidenceScore,
          signalsUsed: correlation.signalsUsed,
        },
      });
    }

    if (createdIssue.priority === 'critical' || createdIssue.priority === 'high') {
      await dispatchDiscordAutomationWebhook({
        userId: user?.id ?? null,
        serverId: createdIssue.serverId,
        eventKey: 'fixloop_critical',
        title: `[${createdIssue.priority.toUpperCase()}] ${createdIssue.referenceCode}: ${createdIssue.title}`,
        description: createdIssue.description.slice(0, 400),
        color: createdIssue.priority === 'critical' ? 14431557 : 16098851,
        fields: [
          { name: 'Resource', value: createdIssue.resourceName || 'N/A', inline: true },
          { name: 'Framework', value: createdIssue.framework || 'N/A', inline: true },
          { name: 'Category', value: createdIssue.category, inline: true },
        ],
      });
    }

    return NextResponse.json(
      {
        issue: { ...createdIssue, clusterId: correlation.clusterId },
        correlation,
      },
      { status: 201 }
    );
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Create issue failed', err);
    return NextResponse.json({ error: 'Failed to submit issue' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  try {
    const user = await verifyBearerUser(req);
    const body = await parseJsonBody<Record<string, any>>(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    // Cluster workaround & fixStatus management (Global Moderators or verified Server/Resource owners)
    if (body.action === 'update_cluster') {
      if (!user) {
        return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      }
      const clusterId = parsePositiveInt(body.clusterId);
      if (!clusterId) {
        return NextResponse.json({ error: 'Valid clusterId required' }, { status: 400 });
      }
      const [existingCluster] = await db
        .select()
        .from(incidentClusters)
        .where(eq(incidentClusters.id, clusterId))
        .limit(1);
      if (!existingCluster) {
        return NextResponse.json({ error: 'Incident cluster not found' }, { status: 404 });
      }
      const clusterScope = await getIssueAccessScope(user.id);
      const isGlobalMod = isGlobalModeratorOrAdmin(user.roles);
      let isLinkedClusterOwner = false;
      if (!isGlobalMod) {
        if (existingCluster.serverId !== null && clusterScope.ownedServerIds.has(existingCluster.serverId)) {
          isLinkedClusterOwner = true;
        } else {
          const linkedIssues = await db
            .select({ serverId: issues.serverId, resourceId: issues.resourceId })
            .from(issues)
            .where(eq(issues.clusterId, clusterId))
            .limit(100);
          isLinkedClusterOwner = linkedIssues.some(
            (li) =>
              (li.serverId !== null && clusterScope.ownedServerIds.has(li.serverId)) ||
              (li.resourceId !== null && clusterScope.ownedResourceIds.has(li.resourceId))
          );
        }
      }
      if (!isGlobalMod && !isLinkedClusterOwner) {
        return NextResponse.json(
          { error: 'Cluster workarounds can only be published by owners of affected servers/resources or Platform Moderators.' },
          { status: 403 }
        );
      }
      const [updatedCluster] = await db
        .update(incidentClusters)
        .set({
          knownWorkaround:
            body.knownWorkaround !== undefined
              ? String(body.knownWorkaround).slice(0, 1200)
              : existingCluster.knownWorkaround,
          fixStatus:
            typeof body.fixStatus === 'string' && body.fixStatus.trim()
              ? body.fixStatus.trim().slice(0, 60)
              : existingCluster.fixStatus,
          updatedAt: new Date(),
        })
        .where(eq(incidentClusters.id, clusterId))
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'CLUSTER_UPDATED',
        targetType: 'incident_cluster',
        targetId: String(clusterId),
        metadata: { fixStatus: updatedCluster.fixStatus },
      });
      return NextResponse.json({ cluster: updatedCluster });
    }

    // Delete incident cluster (Global Moderators or owning server maintainer)
    if (body.action === 'delete_cluster') {
      if (!user) {
        return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      }
      const clusterId = parsePositiveInt(body.clusterId);
      if (!clusterId) {
        return NextResponse.json({ error: 'Valid clusterId required' }, { status: 400 });
      }
      const [existingCluster] = await db
        .select()
        .from(incidentClusters)
        .where(eq(incidentClusters.id, clusterId))
        .limit(1);
      if (!existingCluster) {
        return NextResponse.json({ error: 'Incident cluster not found' }, { status: 404 });
      }
      const clusterScope = await getIssueAccessScope(user.id);
      const canDeleteCluster =
        isGlobalModeratorOrAdmin(user.roles) ||
        (existingCluster.serverId !== null && clusterScope.ownedServerIds.has(existingCluster.serverId));
      if (!canDeleteCluster) {
        return NextResponse.json(
          { error: 'Only platform moderators or the owning server owner can delete this cluster.' },
          { status: 403 }
        );
      }
      await db.update(issues).set({ clusterId: null }).where(eq(issues.clusterId, clusterId));
      await db.update(fixVerifications).set({ clusterId: null }).where(eq(fixVerifications.clusterId, clusterId));
      await db.delete(incidentClusters).where(eq(incidentClusters.id, clusterId));
      await recordAuditLog({
        actorUserId: user.id,
        action: 'CLUSTER_DELETED',
        targetType: 'incident_cluster',
        targetId: String(clusterId),
      });
      return NextResponse.json({ deleted: true, clusterId });
    }

    // Edit issue fields (reporter or authorized triage staff/mod)
    if (body.action === 'edit_issue') {
      if (!user) {
        return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      }
      const issueId = parsePositiveInt(body.issueId);
      if (!issueId) {
        return NextResponse.json({ error: 'Valid issueId required' }, { status: 400 });
      }
      const [existingIssue] = await db.select().from(issues).where(eq(issues.id, issueId)).limit(1);
      if (!existingIssue) {
        return NextResponse.json({ error: 'Issue not found' }, { status: 404 });
      }
      const issueScope = await getIssueAccessScope(user.id);
      const canEdit =
        existingIssue.reporterUserId === user.id || canUserTriageIssue(user, existingIssue, issueScope);
      if (!canEdit) {
        return NextResponse.json({ error: 'Not authorized to edit this issue.' }, { status: 403 });
      }
      const nextTitle =
        typeof body.title === 'string' ? body.title.trim().slice(0, 180) : existingIssue.title;
      const nextDescription =
        typeof body.description === 'string'
          ? body.description.trim().slice(0, 4000)
          : existingIssue.description;
      if (nextTitle.length < 4 || nextDescription.length < 10) {
        return NextResponse.json(
          { error: 'Title (min 4 chars) and description (min 10 chars) are required.' },
          { status: 400 }
        );
      }
      const [updatedIssue] = await db
        .update(issues)
        .set({
          title: nextTitle,
          description: nextDescription,
          reproductionSteps:
            typeof body.reproductionSteps === 'string'
              ? body.reproductionSteps.trim().slice(0, 2000)
              : typeof body.reproSteps === 'string'
              ? body.reproSteps.trim().slice(0, 2000)
              : existingIssue.reproductionSteps,
          updatedAt: new Date(),
        })
        .where(eq(issues.id, issueId))
        .returning();
      await db.insert(issueHistory).values({
        issueId,
        actorUserId: user.id,
        actorLabel: user.displayName || user.handle || `User #${user.id}`,
        fromStatus: existingIssue.status,
        toStatus: existingIssue.status,
        note: 'Issue details updated.',
      });
      await recordAuditLog({
        actorUserId: user.id,
        action: 'ISSUE_EDITED',
        targetType: 'issue',
        targetId: existingIssue.referenceCode,
      });
      return NextResponse.json({ issue: updatedIssue });
    }

    // Delete issue & dependent rows (reporter or platform mod/admin)
    if (body.action === 'delete_issue') {
      if (!user) {
        return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      }
      const issueId = parsePositiveInt(body.issueId);
      if (!issueId) {
        return NextResponse.json({ error: 'Valid issueId required' }, { status: 400 });
      }
      const [existingIssue] = await db.select().from(issues).where(eq(issues.id, issueId)).limit(1);
      if (!existingIssue) {
        return NextResponse.json({ error: 'Issue not found' }, { status: 404 });
      }
      if (existingIssue.reporterUserId !== user.id && !isGlobalModeratorOrAdmin(user.roles)) {
        return NextResponse.json(
          { error: 'Only the issue reporter or platform moderators can delete this issue.' },
          { status: 403 }
        );
      }
      await db.delete(issueComments).where(eq(issueComments.issueId, issueId));
      await db.delete(issueHistory).where(eq(issueHistory.issueId, issueId));
      await db.delete(fixVerifications).where(eq(fixVerifications.issueId, issueId));
      await db.delete(issueVotes).where(eq(issueVotes.issueId, issueId));
      await db.delete(issues).where(eq(issues.id, issueId));
      await recordAuditLog({
        actorUserId: user.id,
        action: 'ISSUE_DELETED',
        targetType: 'issue',
        targetId: existingIssue.referenceCode,
      });
      return NextResponse.json({ deleted: true, issueId });
    }

    // Delete issue comment (comment author or platform mod/admin)
    if (body.action === 'delete_comment') {
      if (!user) {
        return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      }
      const commentId = parsePositiveInt(body.commentId);
      if (!commentId) {
        return NextResponse.json({ error: 'Valid commentId required' }, { status: 400 });
      }
      const [existingComment] = await db
        .select()
        .from(issueComments)
        .where(eq(issueComments.id, commentId))
        .limit(1);
      if (!existingComment) {
        return NextResponse.json({ error: 'Comment not found' }, { status: 404 });
      }
      if (existingComment.authorUserId !== user.id && !isGlobalModeratorOrAdmin(user.roles)) {
        return NextResponse.json(
          { error: 'Only the comment author or platform moderators can delete this comment.' },
          { status: 403 }
        );
      }
      await db.delete(issueComments).where(eq(issueComments.id, commentId));
      return NextResponse.json({ deleted: true, commentId });
    }

    // Bulk triage across selected issues (Privileged staff / devs / owners)
    if (body.action === 'bulk_triage') {
      if (!user) {
        return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
      }
      const isBulkAuthorized = user.roles.some((r) =>
        [
          'Server Owner',
          'Server Administrator',
          'Server Staff',
          'Developer',
          'Developer Team Member',
          'SIDEQUEST Moderator',
          'SIDEQUEST Administrator',
        ].includes(r)
      );
      if (!isBulkAuthorized) {
        return NextResponse.json(
          { error: 'Bulk triage requires Server Owner, Staff, or Developer role.' },
          { status: 403 }
        );
      }
      const rawIds: unknown[] = Array.isArray(body.issueIds) ? body.issueIds : [];
      const issueIds = Array.from(
        new Set(rawIds.map(parsePositiveInt).filter((n: number | null): n is number => n !== null))
      ).slice(0, 50);
      if (issueIds.length === 0) {
        return NextResponse.json({ error: 'Select at least one valid issue' }, { status: 400 });
      }
      const targetRows = await db.select().from(issues).where(inArray(issues.id, issueIds));
      if (targetRows.length === 0) {
        return NextResponse.json({ error: 'No matching issues found' }, { status: 404 });
      }
      const bulkScope = await getIssueAccessScope(user.id);
      const unauthorizedRow = targetRows.find((row) => !canUserTriageIssue(user, row, bulkScope));
      if (unauthorizedRow) {
        return NextResponse.json(
          { error: `Not authorized to triage private issue ${unauthorizedRow.referenceCode}.` },
          { status: 403 }
        );
      }

      let nextStatus: string | null = null;
      if (body.status !== undefined && body.status !== null && String(body.status).trim() !== '') {
        const candidateStatus = String(body.status).trim();
        if (!(FIXLOOP_STATUSES as readonly string[]).includes(candidateStatus)) {
          return NextResponse.json({ error: `Invalid FIXLOOP status: ${candidateStatus}` }, { status: 400 });
        }
        nextStatus = candidateStatus;
      }
      let nextPriority: string | null = null;
      if (body.priority !== undefined && body.priority !== null && String(body.priority).trim() !== '') {
        const candidatePriority = String(body.priority).trim();
        if (!(FIXLOOP_PRIORITIES as readonly string[]).includes(candidatePriority)) {
          return NextResponse.json({ error: `Invalid FIXLOOP priority: ${candidatePriority}` }, { status: 400 });
        }
        nextPriority = candidatePriority;
      }
      let assignedDeveloperId: number | null | undefined = undefined;
      if (body.assignedDeveloperId !== undefined) {
        if (body.assignedDeveloperId === null || body.assignedDeveloperId === '') {
          assignedDeveloperId = null;
        } else {
          const parsedDevId = parsePositiveInt(body.assignedDeveloperId);
          if (!parsedDevId) {
            return NextResponse.json({ error: 'Invalid assignedDeveloperId' }, { status: 400 });
          }
          const [devRow] = await db
            .select({ id: users.id })
            .from(users)
            .where(eq(users.id, parsedDevId))
            .limit(1);
          if (!devRow) {
            return NextResponse.json({ error: 'Assigned developer user not found' }, { status: 404 });
          }
          assignedDeveloperId = devRow.id;
        }
      }
      let clusterId: number | null | undefined = undefined;
      if (body.clusterId !== undefined) {
        if (body.clusterId === null || body.clusterId === '') {
          clusterId = null;
        } else {
          const parsedClusterId = parsePositiveInt(body.clusterId);
          if (!parsedClusterId) {
            return NextResponse.json({ error: 'Invalid clusterId' }, { status: 400 });
          }
          const [clusterRow] = await db
            .select({ id: incidentClusters.id })
            .from(incidentClusters)
            .where(eq(incidentClusters.id, parsedClusterId))
            .limit(1);
          if (!clusterRow) {
            return NextResponse.json({ error: 'Incident cluster not found' }, { status: 404 });
          }
          clusterId = clusterRow.id;
        }
      }

      const updatedRows = [];
      for (const row of targetRows) {
        const resolvedStatus = nextStatus || row.status;
        const [upd] = await db
          .update(issues)
          .set({
            status: resolvedStatus,
            priority: nextPriority || row.priority,
            assignedDeveloperId:
              assignedDeveloperId !== undefined ? assignedDeveloperId : row.assignedDeveloperId,
            clusterId: clusterId !== undefined ? clusterId : row.clusterId,
            updatedAt: new Date(),
          })
          .where(eq(issues.id, row.id))
          .returning();
        updatedRows.push(upd);

        if (resolvedStatus !== row.status || clusterId !== undefined || assignedDeveloperId !== undefined) {
          await db.insert(issueHistory).values({
            issueId: row.id,
            actorUserId: user.id,
            actorLabel: user.displayName,
            fromStatus: row.status,
            toStatus: resolvedStatus,
            note: String(body.note || `Bulk triage update (${resolvedStatus})`).slice(0, 240),
          });
          const bulkRecipients = new Set<number>();
          if (row.reporterUserId && row.reporterUserId !== user.id) bulkRecipients.add(row.reporterUserId);
          if (resolvedStatus !== row.status && row.assignedStaffId && row.assignedStaffId !== user.id) {
            bulkRecipients.add(row.assignedStaffId);
          }
          if (upd.assignedDeveloperId && upd.assignedDeveloperId !== user.id) {
            bulkRecipients.add(upd.assignedDeveloperId);
          }
          if (bulkRecipients.size > 0) {
            await db.insert(notifications).values(
              Array.from(bulkRecipients).map((uid) => ({
                userId: uid,
                type:
                  assignedDeveloperId !== undefined && uid === upd.assignedDeveloperId
                    ? 'issue_assigned'
                    : 'issue_update',
                title: `${row.referenceCode} updated to ${resolvedStatus}`,
                body: row.title.slice(0, 160),
                linkPath: `/fixloop?issue=${row.referenceCode}`,
              }))
            );
          }
        }
      }

      await recordAuditLog({
        actorUserId: user.id,
        action: 'ISSUES_BULK_TRIAGED',
        targetType: 'issue',
        targetId: issueIds.join(','),
        metadata: { count: updatedRows.length, status: nextStatus, priority: nextPriority },
      });

      return NextResponse.json({ updatedCount: updatedRows.length, issues: updatedRows });
    }

    const issueId = parsePositiveInt(body.issueId);

    if (!issueId) {
      return NextResponse.json({ error: 'Valid issueId required' }, { status: 400 });
    }

    if (body.action === 'toggle_vote' && !user) {
      return NextResponse.json({ error: 'Sign in to upvote and watch issue fixes.' }, { status: 401 });
    }

    const hasTrackingToken = typeof body.trackingToken === 'string' && body.trackingToken.trim().length > 0;
    if (!user && !hasTrackingToken) {
      return NextResponse.json({ error: 'Authentication or tracking token required' }, { status: 401 });
    }

    const existingRows = await db.select().from(issues).where(eq(issues.id, issueId)).limit(1);
    if (existingRows.length === 0) {
      return NextResponse.json({ error: 'Issue not found' }, { status: 404 });
    }
    const existing = existingRows[0];

    // Allow tracking-token holders (anonymous or player) to confirm/dispute fix or add info
    const isTokenHolder =
      typeof body.trackingToken === 'string' && body.trackingToken === existing.trackingToken;

    if (!user && !isTokenHolder) {
      return NextResponse.json({ error: 'Authentication or tracking token required' }, { status: 401 });
    }

    const userScope = await getIssueAccessScope(user?.id);
    if (!isTokenHolder && !canUserAccessIssue(user, existing, userScope)) {
      return NextResponse.json({ error: 'Issue is private' }, { status: 403 });
    }

    // 0. Toggle "I Have This Issue Too" Impact Vote OR separate Watchers subscription (Item 3)
    if (body.action === 'toggle_vote') {
      if (!user) {
        return NextResponse.json({ error: 'Sign in to upvote and watch issue fixes.' }, { status: 401 });
      }
      if (body.watchOnly === true) {
        const existingWatcher = await db
          .select({ id: issueWatchers.id })
          .from(issueWatchers)
          .where(and(eq(issueWatchers.issueId, issueId), eq(issueWatchers.userId, user.id)))
          .limit(1);

        let watching = false;
        if (existingWatcher.length > 0) {
          await db.delete(issueWatchers).where(eq(issueWatchers.id, existingWatcher[0].id));
          watching = false;
        } else {
          await db
            .insert(issueWatchers)
            .values({ issueId, userId: user.id })
            .onConflictDoNothing({ target: [issueWatchers.issueId, issueWatchers.userId] });
          watching = true;
        }

        const [existingVote, allVotesForIssue, allWatchersForIssue] = await Promise.all([
          db
            .select({ id: issueVotes.id })
            .from(issueVotes)
            .where(and(eq(issueVotes.issueId, issueId), eq(issueVotes.userId, user.id)))
            .limit(1),
          db.select({ id: issueVotes.id }).from(issueVotes).where(eq(issueVotes.issueId, issueId)),
          db.select({ id: issueWatchers.id }).from(issueWatchers).where(eq(issueWatchers.issueId, issueId)),
        ]);

        return NextResponse.json({
          voted: existingVote.length > 0,
          watchUpdates: watching,
          watching,
          voteCount: allVotesForIssue.length,
          watcherCount: allWatchersForIssue.length,
        });
      }

      const existingVote = await db
        .select()
        .from(issueVotes)
        .where(and(eq(issueVotes.issueId, issueId), eq(issueVotes.userId, user.id)))
        .limit(1);

      let voted = false;
      let watchUpdates = false;
      if (existingVote.length > 0) {
        await db.delete(issueVotes).where(eq(issueVotes.id, existingVote[0].id));
        voted = false;
        watchUpdates = false;
      } else {
        const wantWatch = body.watchUpdates !== false;
        await db.insert(issueVotes).values({
          issueId,
          userId: user.id,
          watchUpdates: wantWatch,
        });
        if (wantWatch) {
          await db
            .insert(issueWatchers)
            .values({ issueId, userId: user.id })
            .onConflictDoNothing({ target: [issueWatchers.issueId, issueWatchers.userId] });
        }
        voted = true;
        watchUpdates = wantWatch;
      }

      const [allVotesForIssue, allWatchersForIssue] = await Promise.all([
        db.select({ id: issueVotes.id }).from(issueVotes).where(eq(issueVotes.issueId, issueId)),
        db.select({ id: issueWatchers.id }).from(issueWatchers).where(eq(issueWatchers.issueId, issueId)),
      ]);
      return NextResponse.json({
        voted,
        watchUpdates,
        voteCount: allVotesForIssue.length,
        watcherCount: allWatchersForIssue.length,
      });
    }

    // 1. Add Comment
    if (body.action === 'comment' && typeof body.body === 'string' && body.body.trim()) {
      const canUsePrivateChannels = Boolean(
        user &&
          (isGlobalModeratorOrAdmin(user.roles) ||
            existing.assignedStaffId === user.id ||
            existing.assignedDeveloperId === user.id ||
            (existing.serverId !== null && userScope.ownedServerIds.has(existing.serverId)) ||
            (existing.resourceId !== null && userScope.ownedResourceIds.has(existing.resourceId)) ||
            (existing.assetProjectId !== null && Boolean(userScope.managedAssetIds?.has(existing.assetProjectId))))
      );
      const visibility =
        ['public', 'internal_note', 'developer_channel'].includes(body.visibility) &&
        (body.visibility === 'public' || canUsePrivateChannels)
          ? body.visibility
          : 'public';

      const comment = await db
        .insert(issueComments)
        .values({
          issueId,
          authorUserId: user?.id ?? null,
          authorLabel: user ? user.displayName : 'Reporter (via tracking link)',
          visibility,
          body: body.body.trim().slice(0, 2000),
        })
        .returning();

      return NextResponse.json({ comment: comment[0] });
    }

    // 2. Submit Fix Verification Step
    if (body.action === 'verify_fix') {
      const verificationType = String(body.verificationType || 'player_confirmed').trim();
      if (!(FIX_VERIFICATION_TYPES as readonly string[]).includes(verificationType)) {
        return NextResponse.json({ error: 'Invalid verificationType' }, { status: 400 });
      }
      const isOwningDev = Boolean(
        user &&
          (existing.assignedDeveloperId === user.id ||
            (existing.resourceId !== null && userScope.ownedResourceIds.has(existing.resourceId)))
      );
      const isOwningServerStaff = Boolean(
        user &&
          (existing.assignedStaffId === user.id ||
            (existing.serverId !== null && userScope.ownedServerIds.has(existing.serverId)))
      );
      const isReporterOrToken = Boolean(isTokenHolder || (user && existing.reporterUserId === user.id));
      let verifierRole: 'developer' | 'server_owner' | 'player' | 'independent' = 'player';
      if (isOwningDev && (body.verifierRole === 'developer' || !isOwningServerStaff)) {
        verifierRole = 'developer';
      } else if (isOwningServerStaff && (body.verifierRole === 'server_owner' || !isReporterOrToken)) {
        verifierRole = 'server_owner';
      } else if (user && isGlobalModeratorOrAdmin(user.roles)) {
        verifierRole = 'independent';
      } else if (isReporterOrToken) {
        verifierRole = 'player';
      } else if (user) {
        verifierRole = 'independent';
      }

      const canTransitionIssueStatus = Boolean(
        isTokenHolder ||
          (user && existing.reporterUserId === user.id) ||
          (user && canUserTriageIssue(user, existing, userScope))
      );

      // Restrict independent verification to authenticated eligible stakeholders & prevent duplicate notification spam (#32)
      if (!canTransitionIssueStatus && verificationType === 'independently_validated') {
        if (!user) {
          return NextResponse.json({ error: 'Authentication required to record independent verification.' }, { status: 401 });
        }
        const [[voterRow], [watcherRow]] = await Promise.all([
          db
            .select({ id: issueVotes.id })
            .from(issueVotes)
            .where(and(eq(issueVotes.issueId, issueId), eq(issueVotes.userId, user.id)))
            .limit(1),
          db
            .select({ id: issueWatchers.id })
            .from(issueWatchers)
            .where(and(eq(issueWatchers.issueId, issueId), eq(issueWatchers.userId, user.id)))
            .limit(1),
        ]);
        const hasAnyStake = Boolean(
          voterRow ||
            watcherRow ||
            isGlobalModeratorOrAdmin(user.roles) ||
            (existing.serverId !== null && userScope.ownedServerIds.has(existing.serverId)) ||
            (existing.resourceId !== null && userScope.ownedResourceIds.has(existing.resourceId))
        );
        if (!hasAnyStake) {
          return NextResponse.json(
            { error: 'Only affected reporters, issue watchers, linked server/resource owners, or moderators can submit independent verifications.' },
            { status: 403 }
          );
        }
      }

      if (user) {
        const [dupVerification] = await db
          .select({ id: fixVerifications.id })
          .from(fixVerifications)
          .where(
            and(
              eq(fixVerifications.issueId, issueId),
              eq(fixVerifications.verifierUserId, user.id),
              eq(fixVerifications.verificationType, verificationType)
            )
          )
          .limit(1);
        if (dupVerification) {
          return NextResponse.json(
            { error: 'You have already submitted this verification type for this issue.' },
            { status: 409 }
          );
        }
      }

      if (
        (verificationType === 'player_confirmed' || verificationType === 'fix_released' || verificationType === 'inconclusive') &&
        !canTransitionIssueStatus
      ) {
        return NextResponse.json(
          { error: 'Only the issue reporter, tracking-link holder, or linked server/resource triage staff can resolve or reopen this issue.' },
          { status: 403 }
        );
      }

      const verification = await db
        .insert(fixVerifications)
        .values({
          issueId,
          clusterId: existing.clusterId,
          verifierUserId: user?.id ?? null,
          verifierRole,
          serverId: body.serverId ? parsePositiveInt(body.serverId) ?? existing.serverId : existing.serverId,
          verificationType,
          environment: String(body.environment || `${existing.framework} / ${existing.resourceVersion}`),
          notes: String(body.notes || ''),
        })
        .returning();

      const nextStatus =
        canTransitionIssueStatus &&
        (verificationType === 'player_confirmed' || verificationType === 'independently_validated')
          ? 'Resolved'
          : canTransitionIssueStatus && verificationType === 'inconclusive'
          ? 'Reopened'
          : existing.status;

      await db
        .update(issues)
        .set({
          fixVerificationState: canTransitionIssueStatus ? verificationType : existing.fixVerificationState,
          status: nextStatus,
          updatedAt: new Date(),
        })
        .where(eq(issues.id, issueId));

      await db.insert(issueHistory).values({
        issueId,
        actorUserId: user?.id ?? null,
        actorLabel: user?.displayName || 'Reporter',
        fromStatus: existing.status,
        toStatus: nextStatus,
        note: `Fix verification recorded: ${verificationType}`,
      });

      await emitPlatformEvent({
        eventType: verificationType === 'fix_released' ? 'FixReleased' : 'FixVerified',
        actorId: user?.id ?? null,
        entityType: 'issue',
        entityId: existing.referenceCode,
        payload: { verificationType, verifierRole },
      });

      const verifyRecipients = new Set<number>();
      if (existing.reporterUserId) verifyRecipients.add(existing.reporterUserId);
      if (existing.assignedDeveloperId) verifyRecipients.add(existing.assignedDeveloperId);
      if (existing.assignedStaffId) verifyRecipients.add(existing.assignedStaffId);
      const [verifyWatchers, linkedSrvRow, linkedResRow] = await Promise.all([
        db
          .select({ userId: issueWatchers.userId })
          .from(issueWatchers)
          .where(eq(issueWatchers.issueId, issueId)),
        existing.serverId
          ? db.select({ ownerId: servers.ownerId }).from(servers).where(eq(servers.id, existing.serverId)).limit(1)
          : Promise.resolve([]),
        existing.resourceId
          ? db
              .select({ developerId: resources.developerId })
              .from(resources)
              .where(eq(resources.id, existing.resourceId))
              .limit(1)
          : Promise.resolve([]),
      ]);
      for (const w of verifyWatchers) verifyRecipients.add(w.userId);
      if (linkedSrvRow[0]?.ownerId) verifyRecipients.add(linkedSrvRow[0].ownerId);
      if (linkedResRow[0]?.developerId) verifyRecipients.add(linkedResRow[0].developerId);
      if (user) verifyRecipients.delete(user.id);
      if (verifyRecipients.size > 0) {
        const prettyType = verificationType.replace(/_/g, ' ');
        await db.insert(notifications).values(
          Array.from(verifyRecipients).map((uid) => ({
            userId: uid,
            type: 'issue_verified',
            title: `${existing.referenceCode}: ${prettyType}${nextStatus !== existing.status ? ` (${nextStatus})` : ''}`,
            body: existing.title.slice(0, 160),
            linkPath: `/fixloop?issue=${existing.referenceCode}`,
          }))
        );
      }

      return NextResponse.json({
        verification: verification[0],
        status: nextStatus,
        statusChanged: nextStatus !== existing.status,
      });
    }

    // 3. Status / Priority / Assignment / Visibility Update (strictly scoped)
    if (!user) {
      return NextResponse.json({ error: 'Authentication required for triage actions' }, { status: 401 });
    }

    const isTriageAuthorized = canUserTriageIssue(user, existing, userScope);
    if (!isTriageAuthorized) {
      return NextResponse.json(
        { error: 'Triage actions require server/resource ownership, assignee status, reporter ownership, or moderator role.' },
        { status: 403 }
      );
    }

    const requestedVisibility =
      typeof body.isPublic === 'boolean' ? body.isPublic : existing.isPublic;
    let nextConsentAt = existing.publicPublishConsentAt;
    if (requestedVisibility !== existing.isPublic) {
      const canChangeVisibility =
        existing.reporterUserId === user.id ||
        isGlobalModeratorOrAdmin(user.roles) ||
        (existing.serverId !== null && userScope.ownedServerIds.has(existing.serverId)) ||
        (existing.resourceId !== null && userScope.ownedResourceIds.has(existing.resourceId));
      if (!canChangeVisibility) {
        return NextResponse.json(
          { error: 'Only the reporter, linked server/resource owner, or platform moderator can change issue visibility.' },
          { status: 403 }
        );
      }
      if (requestedVisibility && body.publicPublishConsent !== true) {
        return NextResponse.json(
          { error: 'Publishing an issue publicly requires explicit confirmation that no private data is exposed.' },
          { status: 400 }
        );
      }
      nextConsentAt = requestedVisibility ? new Date() : existing.publicPublishConsentAt;
    }

    let nextStatus = existing.status;
    if (body.status !== undefined) {
      const candidateStatus = String(body.status).trim();
      if (!(FIXLOOP_STATUSES as readonly string[]).includes(candidateStatus)) {
        return NextResponse.json({ error: `Invalid FIXLOOP status: ${candidateStatus}` }, { status: 400 });
      }
      nextStatus = candidateStatus;
    }
    let nextPriority = existing.priority;
    if (body.priority !== undefined) {
      const candidatePriority = String(body.priority).trim();
      if (!(FIXLOOP_PRIORITIES as readonly string[]).includes(candidatePriority)) {
        return NextResponse.json({ error: `Invalid priority: ${candidatePriority}` }, { status: 400 });
      }
      nextPriority = candidatePriority;
    }
    const nextStaffId =
      body.assignedStaffId !== undefined
        ? body.assignedStaffId
          ? parsePositiveInt(body.assignedStaffId)
          : null
        : existing.assignedStaffId;
    const nextDevId =
      body.assignedDeveloperId !== undefined
        ? body.assignedDeveloperId
          ? parsePositiveInt(body.assignedDeveloperId)
          : null
        : existing.assignedDeveloperId;
    const nextDuplicateId =
      body.duplicateOfIssueId !== undefined
        ? body.duplicateOfIssueId
          ? parsePositiveInt(body.duplicateOfIssueId)
          : null
        : existing.duplicateOfIssueId;
    if (nextDuplicateId && nextDuplicateId === issueId) {
      return NextResponse.json({ error: 'An issue cannot be marked as a duplicate of itself.' }, { status: 400 });
    }
    const nextClusterId =
      body.clusterId !== undefined
        ? body.clusterId
          ? parsePositiveInt(body.clusterId)
          : null
        : existing.clusterId;

    const nextGithubUrl =
      body.githubIssueUrl !== undefined
        ? body.githubIssueUrl
          ? sanitizeHttpUrl(body.githubIssueUrl, 300)
          : null
        : existing.githubIssueUrl;

    let nextDeadline = existing.resolutionDeadline;
    if (body.resolutionDeadline !== undefined) {
      if (body.resolutionDeadline) {
        const parsedDeadline = new Date(body.resolutionDeadline);
        if (Number.isNaN(parsedDeadline.getTime())) {
          return NextResponse.json({ error: 'Invalid resolutionDeadline date' }, { status: 400 });
        }
        nextDeadline = parsedDeadline;
      } else {
        nextDeadline = null;
      }
    }

    const updated = await db
      .update(issues)
      .set({
        status: nextStatus,
        priority: nextPriority,
        assignedStaffId: nextStaffId,
        assignedDeveloperId: nextDevId,
        duplicateOfIssueId: nextDuplicateId,
        clusterId: nextClusterId,
        isPublic: requestedVisibility,
        publicPublishConsentAt: nextConsentAt,
        githubIssueUrl: nextGithubUrl,
        resolutionDeadline: nextDeadline,
        updatedAt: new Date(),
      })
      .where(eq(issues.id, issueId))
      .returning();

    if (requestedVisibility !== existing.isPublic) {
      await db.insert(issueHistory).values({
        issueId,
        actorUserId: user.id,
        actorLabel: user.displayName,
        fromStatus: existing.status,
        toStatus: nextStatus,
        note: `Visibility changed to ${requestedVisibility ? 'Public' : 'Private'}.`,
      });
      await recordAuditLog({
        actorUserId: user.id,
        action: 'ISSUE_VISIBILITY_CHANGED',
        targetType: 'issue',
        targetId: existing.referenceCode,
        metadata: { fromPublic: existing.isPublic, toPublic: requestedVisibility },
      });
    }

    if (nextStatus !== existing.status || body.note) {
      await db.insert(issueHistory).values({
        issueId,
        actorUserId: user.id,
        actorLabel: user.displayName,
        fromStatus: existing.status,
        toStatus: nextStatus,
        note: String(body.note || `Updated status to ${nextStatus}`),
      });
    }

    const assignedRecipients = new Set<number>();
    if (
      (nextStaffId && nextStaffId !== existing.assignedStaffId) ||
      (nextDevId && nextDevId !== existing.assignedDeveloperId)
    ) {
      await db.insert(issueHistory).values({
        issueId,
        actorUserId: user.id,
        actorLabel: user.displayName,
        fromStatus: existing.status,
        toStatus: nextStatus,
        note: 'Updated issue assignment.',
      });
      await emitPlatformEvent({
        eventType: 'IssueAssigned',
        actorId: user.id,
        entityType: 'issue',
        entityId: existing.referenceCode,
        payload: { assignedStaffId: nextStaffId, assignedDeveloperId: nextDevId },
      });
      if (nextStaffId && nextStaffId !== existing.assignedStaffId && nextStaffId !== user.id) {
        assignedRecipients.add(nextStaffId);
      }
      if (nextDevId && nextDevId !== existing.assignedDeveloperId && nextDevId !== user.id) {
        assignedRecipients.add(nextDevId);
      }
      if (assignedRecipients.size > 0) {
        await db.insert(notifications).values(
          Array.from(assignedRecipients).map((uid) => ({
            userId: uid,
            type: 'issue_assigned',
            title: `Assigned ${existing.referenceCode}`,
            body: existing.title.slice(0, 160),
            linkPath: `/fixloop?issue=${existing.referenceCode}`,
          }))
        );
      }
    }

    if (nextStatus !== existing.status) {
      const recipients = new Set<number>();
      if (existing.reporterUserId && existing.reporterUserId !== user.id) {
        recipients.add(existing.reporterUserId);
      }
      if (['Fix Released', 'Resolved', 'Awaiting Verification', 'Reopened'].includes(nextStatus)) {
        const [watchers, srvOwnerRows, resOwnerRows] = await Promise.all([
          db
            .select({ userId: issueWatchers.userId })
            .from(issueWatchers)
            .where(eq(issueWatchers.issueId, issueId)),
          existing.serverId
            ? db.select({ ownerId: servers.ownerId }).from(servers).where(eq(servers.id, existing.serverId)).limit(1)
            : Promise.resolve([]),
          existing.resourceId
            ? db
                .select({ developerId: resources.developerId })
                .from(resources)
                .where(eq(resources.id, existing.resourceId))
                .limit(1)
            : Promise.resolve([]),
        ]);
        for (const w of watchers) {
          if (w.userId !== user.id) recipients.add(w.userId);
        }
        if (srvOwnerRows[0]?.ownerId && srvOwnerRows[0].ownerId !== user.id) {
          recipients.add(srvOwnerRows[0].ownerId);
        }
        if (resOwnerRows[0]?.developerId && resOwnerRows[0].developerId !== user.id) {
          recipients.add(resOwnerRows[0].developerId);
        }
      }
      for (const uid of assignedRecipients) {
        recipients.delete(uid);
      }
      if (recipients.size > 0) {
        await db.insert(notifications).values(
          Array.from(recipients).map((uid) => ({
            userId: uid,
            type: 'issue_update',
            title: `${existing.referenceCode} updated to ${nextStatus}`,
            body: existing.title.slice(0, 160),
            linkPath: `/fixloop?issue=${existing.referenceCode}`,
          }))
        );
      }
    }

    await recordAuditLog({
      actorUserId: user.id,
      action: 'ISSUE_UPDATED',
      targetType: 'issue',
      targetId: existing.referenceCode,
      metadata: { fromStatus: existing.status, toStatus: nextStatus, priority: nextPriority },
    });

    return NextResponse.json({ issue: updated[0] });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Update issue failed', err);
    return NextResponse.json({ error: 'Failed to update issue' }, { status: 500 });
  }
}
