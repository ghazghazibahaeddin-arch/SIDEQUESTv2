import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  campaigns,
  communities,
  communityEvents,
  compatibilityTests,
  fixVerifications,
  issueHistory,
  issues,
  posts,
  resourceReleases,
  resources,
  servers,
  users,
} from '@/src/db/schema.ts';
import {
  normalizeActivityItems,
  type ActivityCategory,
  type ActivityFeedItem,
} from '@/src/lib/activity.ts';
import {
  isOpenPublicResource,
  isPublicActiveCampaign,
  isPublicCommunity,
} from '@/src/lib/resource-access-scope.ts';
import { desc, eq, inArray } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const emptyActivityPayload = () => ({
    items: [],
    counts: {
      all: 0,
      issues: 0,
      releases: 0,
      compatibility: 0,
      community: 0,
      servers: 0,
      campaigns: 0,
    },
    generatedAt: new Date().toISOString(),
    setupRequired: true,
  });

  if (!isDatabaseConfigured()) {
    return NextResponse.json(emptyActivityPayload());
  }

  try {
    const sp = req.nextUrl.searchParams;
    const category = (sp.get('category') || 'all') as ActivityCategory;
    const query = sp.get('q') || '';
    const rawLimit = Number(sp.get('limit') || 30);
    const limit = Math.min(80, Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 30));

    const [
      allServers,
      allResources,
      allReleases,
      allTests,
      allIssues,
      allIssueHistory,
      allVerifications,
      allPosts,
      allEvents,
      allCampaigns,
      allCommunities,
    ] = await Promise.all([
      db.select().from(servers).orderBy(desc(servers.createdAt)).limit(20),
      db.select().from(resources).where(eq(resources.visibility, 'public')).limit(150),
      db.select().from(resourceReleases).orderBy(desc(resourceReleases.createdAt)).limit(25),
      db.select().from(compatibilityTests).orderBy(desc(compatibilityTests.testedAt)).limit(25),
      db.select().from(issues).orderBy(desc(issues.createdAt)).limit(40),
      db.select().from(issueHistory).orderBy(desc(issueHistory.createdAt)).limit(40),
      db.select().from(fixVerifications).orderBy(desc(fixVerifications.createdAt)).limit(30),
      db.select().from(posts).orderBy(desc(posts.createdAt)).limit(30),
      db.select().from(communityEvents).orderBy(desc(communityEvents.createdAt)).limit(20),
      db.select().from(campaigns).orderBy(desc(campaigns.createdAt)).limit(20),
      db
        .select({ id: communities.id, visibility: communities.visibility })
        .from(communities)
        .where(eq(communities.visibility, 'public'))
        .limit(200),
    ]);

    const referencedUserIds = Array.from(
      new Set(
        [
          ...allReleases.map((r) => r.publishedByUserId),
          ...allTests.map((t) => t.testedByUserId),
          ...allPosts.map((p) => p.authorId),
          ...allEvents.map((e) => e.creatorId),
          ...allServers.map((s) => s.ownerId),
          ...allCampaigns.map((c) => c.creatorId),
        ].filter((id): id is number => typeof id === 'number' && id > 0)
      )
    );
    const neededUsers =
      referencedUserIds.length > 0
        ? await db
            .select({
              id: users.id,
              displayName: users.displayName,
              handle: users.handle,
            })
            .from(users)
            .where(inArray(users.id, referencedUserIds))
            .limit(250)
        : [];

    const userMap = new Map(neededUsers.map((u) => [u.id, u]));
    const serverMap = new Map(allServers.map((s) => [s.id, s]));
    const resourceMap = new Map(allResources.map((r) => [r.id, r]));
    const publicResourceIds = new Set(
      allResources.filter((r) => isOpenPublicResource(r)).map((r) => r.id)
    );
    const publicCommunityIds = new Set(
      allCommunities.filter((c) => isPublicCommunity(c)).map((c) => c.id)
    );
    const publicIssueMap = new Map(allIssues.filter((i) => i.isPublic).map((i) => [i.id, i]));

    const rawItems: ActivityFeedItem[] = [];

    // 1. Public FIXLOOP Issues Reported
    for (const issue of allIssues) {
      if (!issue.isPublic) continue;
      const srv = issue.serverId ? serverMap.get(issue.serverId) : null;
      rawItems.push({
        id: `issue-${issue.id}`,
        category: 'issues',
        eventType: 'issue_reported',
        title: `${issue.referenceCode}: ${issue.title}`,
        summary: `${issue.category} · Priority ${issue.priority}${
          srv ? ` on ${srv.name}` : ''
        }${issue.resourceName ? ` · ${issue.resourceName}` : ''}`,
        actorLabel: issue.isAnonymous ? 'Anonymous Player' : issue.reporterLabel,
        entityType: 'Issue',
        entityId: String(issue.id),
        tabTarget: 'fixloop',
        statusBadge: issue.status,
        createdAt: issue.createdAt.toISOString(),
      });
    }

    // 2. Auditable Status Transitions on Public Issues
    for (const h of allIssueHistory) {
      const issue = publicIssueMap.get(h.issueId);
      if (!issue) continue;
      rawItems.push({
        id: `issue-history-${h.id}`,
        category: 'issues',
        eventType: 'issue_transition',
        title: `${issue.referenceCode} moved to ${h.toStatus}`,
        summary: `${h.fromStatus} → ${h.toStatus}${h.note ? ` · ${h.note}` : ''}`,
        actorLabel: h.actorLabel,
        entityType: 'Issue Transition',
        entityId: String(issue.id),
        tabTarget: 'fixloop',
        statusBadge: h.toStatus,
        createdAt: h.createdAt.toISOString(),
      });
    }

    // 3. Multi-Party Fix Verifications on Public Issues
    for (const v of allVerifications) {
      const issue = publicIssueMap.get(v.issueId);
      if (!issue) continue;
      rawItems.push({
        id: `fix-verify-${v.id}`,
        category: 'issues',
        eventType: 'fix_verified',
        title: `Verification on ${issue.referenceCode}: ${v.verificationType.replace(/_/g, ' ')}`,
        summary: v.notes || v.environment || issue.title,
        actorLabel: v.verifierRole.replace(/_/g, ' '),
        entityType: 'Fix Verification',
        entityId: String(issue.id),
        tabTarget: 'fixloop',
        statusBadge: v.verificationType.replace(/_/g, ' '),
        createdAt: v.createdAt.toISOString(),
      });
    }

    // 4. Developer Resource Releases (strictly public, free, non-gated resources only)
    for (const rel of allReleases) {
      if (!publicResourceIds.has(rel.resourceId)) continue;
      const res = resourceMap.get(rel.resourceId);
      const author = userMap.get(rel.publishedByUserId);
      rawItems.push({
        id: `release-${rel.id}`,
        category: 'releases',
        eventType: 'resource_release',
        title: `${res?.name || 'Resource'} v${rel.version} (${rel.channel})`,
        summary: rel.releaseNotes,
        actorLabel: author ? `${author.displayName}` : 'Resource Maintainer',
        entityType: 'Release',
        entityId: String(rel.id),
        tabTarget: 'developers',
        href: res ? `/embed/resource/${res.slug}` : undefined,
        statusBadge: rel.channel,
        createdAt: rel.createdAt.toISOString(),
      });
    }

    // 5. Compatibility Lab Test Runs (strictly public, free, non-gated resources only)
    for (const testRun of allTests) {
      if (!publicResourceIds.has(testRun.resourceId)) continue;
      const res = resourceMap.get(testRun.resourceId);
      const tester = userMap.get(testRun.testedByUserId);
      rawItems.push({
        id: `compat-${testRun.id}`,
        category: 'releases',
        eventType: 'compatibility_test',
        title: `Compatibility QA: ${res?.name || 'Resource'} on ${testRun.framework}`,
        summary: `${testRun.status} · Artifact ${testRun.fivemArtifact} · ${testRun.testScenario}`,
        actorLabel: tester ? tester.displayName : 'QA Verifier',
        entityType: 'QA Run',
        entityId: String(testRun.id),
        tabTarget: 'developers',
        statusBadge: testRun.status,
        createdAt: testRun.testedAt.toISOString(),
      });
    }

    // 6. Public Social Hub Discussions
    for (const post of allPosts) {
      if (post.visibility !== 'public') continue;
      const author = userMap.get(post.authorId);
      rawItems.push({
        id: `post-${post.id}`,
        category: 'social',
        eventType: 'social_post',
        title: post.title || post.content.slice(0, 72),
        summary: post.content,
        actorLabel: author ? `${author.displayName} (@${author.handle})` : 'Community Member',
        entityType: post.postType.replace(/_/g, ' '),
        entityId: String(post.id),
        tabTarget: 'social',
        statusBadge: `${post.reactionCount} reactions`,
        createdAt: post.createdAt.toISOString(),
      });
    }

    // 7. Community Events (strictly global or explicitly public communities)
    for (const ev of allEvents) {
      if (ev.communityId && !publicCommunityIds.has(ev.communityId)) continue;
      const creator = userMap.get(ev.creatorId);
      rawItems.push({
        id: `event-${ev.id}`,
        category: 'social',
        eventType: 'community_event',
        title: `Event: ${ev.title}`,
        summary: `${ev.eventType} · ${ev.attendeeCount} registered`,
        actorLabel: creator ? creator.displayName : 'Community Host',
        entityType: 'Event',
        entityId: String(ev.id),
        tabTarget: 'communities',
        statusBadge: ev.eventType,
        createdAt: ev.createdAt.toISOString(),
      });
    }

    // 8. Server Status / Registration Events (strictly publicStatusEnabled === true; telemetry gated on publicDiagnosticsOptIn)
    for (const srv of allServers) {
      if (srv.publicStatusEnabled !== true) continue;
      const owner = userMap.get(srv.ownerId);
      const telemetryText = srv.publicDiagnosticsOptIn === true
        ? ` · CPU ${srv.cpuUsage}% / ${srv.networkLatencyMs}ms`
        : '';
      rawItems.push({
        id: `server-${srv.id}`,
        category: 'servers',
        eventType: 'server_telemetry',
        title: `${srv.name} — ${srv.availability}`,
        summary: `${srv.framework} · ${srv.language} · ${srv.region}${telemetryText}`,
        actorLabel: owner ? owner.displayName : 'Server Ops',
        entityType: 'Server',
        entityId: String(srv.id),
        tabTarget: 'servers',
        href: `/status/${srv.slug}`,
        statusBadge: srv.availability,
        createdAt: (srv.lastDiagnosticAt || srv.createdAt).toISOString(),
      });
    }

    // 9. Creator Campaigns (strictly active and within start/end window)
    for (const camp of allCampaigns) {
      if (!isPublicActiveCampaign(camp)) continue;
      const creator = userMap.get(camp.creatorId);
      rawItems.push({
        id: `campaign-${camp.id}`,
        category: 'campaigns',
        eventType: 'creator_campaign',
        title: `Campaign: ${camp.title}`,
        summary: `${camp.visitCount} visits · ${camp.shareCount} shares · ${camp.description}`,
        actorLabel: creator ? creator.displayName : 'Creator',
        entityType: 'Campaign',
        entityId: String(camp.id),
        tabTarget: 'creators',
        href: `/campaigns/${camp.slug}`,
        statusBadge: camp.status,
        createdAt: camp.createdAt.toISOString(),
      });
    }

    const normalized = normalizeActivityItems(rawItems, {
      category,
      query,
      limit,
    });

    return NextResponse.json({
      items: normalized.items,
      counts: normalized.counts,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(emptyActivityPayload());
    }
    console.error('Activity API GET error:', err);
    return NextResponse.json({ error: 'Failed to load activity feed' }, { status: 500 });
  }
}
