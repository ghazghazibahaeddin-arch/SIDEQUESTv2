import { NextRequest, NextResponse } from 'next/server';
import { and, asc, desc, eq, gte, notInArray, sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  communities,
  communityEvents,
  fivemHeartbeats,
  fixVerifications,
  issues,
  servers,
} from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import {
  isCommunityBoardPubliclyAccessible,
  PUBLIC_OPEN_ISSUE_EXCLUDED_STATUSES,
  resolveCommunityLinkedServerId,
  resolvePublicServerState,
  sanitizeDiscordInviteUrl,
} from '@/src/lib/community-board.ts';
import { canManageServerRow } from '@/src/lib/rbac.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';

export const dynamic = 'force-dynamic';

/**
 * GET /api/communities/board?slug=<communitySlug>
 * Shared public DTO for Community Trust Board & Discord embeds.
 * Never falls back to the owner's first server when linkedServerId is unset.
 */
export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const slug = String(req.nextUrl.searchParams.get('slug') || '').trim().toLowerCase();
  if (!slug || !/^[a-z0-9_-]{2,80}$/.test(slug)) {
    return NextResponse.json({ error: 'Valid community slug required' }, { status: 400 });
  }

  try {
    const [community] = await db
      .select({
        id: communities.id,
        name: communities.name,
        slug: communities.slug,
        description: communities.description,
        category: communities.category,
        language: communities.language,
        visibility: communities.visibility,
        discordConfig: communities.discordConfig,
        memberCount: communities.memberCount,
        isDemoData: communities.isDemoData,
      })
      .from(communities)
      .where(and(eq(communities.slug, slug), eq(communities.visibility, 'public'), eq(communities.isDemoData, false)))
      .limit(1);

    if (!isCommunityBoardPubliclyAccessible(community)) {
      return NextResponse.json({ error: 'Public community board not found or disabled' }, { status: 404 });
    }

    const linkedServerId = resolveCommunityLinkedServerId(community.discordConfig as Record<string, unknown> | null);
    const [server] = linkedServerId
      ? await db
          .select({
            id: servers.id,
            name: servers.name,
            slug: servers.slug,
            region: servers.region,
            language: servers.language,
            framework: servers.framework,
            cfxCode: servers.cfxCode,
          })
          .from(servers)
          .where(
            and(
              eq(servers.id, linkedServerId),
              eq(servers.publicStatusEnabled, true),
              eq(servers.isDemoData, false)
            )
          )
          .limit(1)
      : [undefined];

    let runtime: ReturnType<typeof resolvePublicServerState> = {
      state: 'UNKNOWN',
      label: 'No server linked',
      ageSeconds: null,
    };
    let lastHeartbeatAt: string | null = null;
    let playerCountAtLastHeartbeat: number | null = null;
    let maxPlayersAtLastHeartbeat: number | null = null;
    let publicIssues: Array<{
      referenceCode: string;
      title: string;
      status: string;
      priority: string;
      createdAt: Date;
    }> = [];
    let releasedFixesCount = 0;
    let playerVerifiedFixesCount = 0;

    if (server) {
      const recentHbs = await db
        .select()
        .from(fivemHeartbeats)
        .where(eq(fivemHeartbeats.serverId, server.id))
        .orderBy(desc(fivemHeartbeats.receivedAt))
        .limit(5);

      const latestReal =
        recentHbs.find((hb) => {
          const meta = hb.metadata && typeof hb.metadata === 'object' ? (hb.metadata as Record<string, unknown>) : {};
          return meta.authSource !== 'owner_diagnostic' && meta.source !== 'owner_diagnostic';
        }) || null;

      runtime = resolvePublicServerState(
        latestReal
          ? {
              receivedAt: latestReal.receivedAt,
              status: latestReal.status,
              errorMessage: latestReal.errorMessage,
              metadata: latestReal.metadata,
            }
          : null
      );
      if (latestReal) {
        lastHeartbeatAt = latestReal.receivedAt.toISOString();
        if (runtime.state === 'ONLINE' || runtime.state === 'DEGRADED') {
          playerCountAtLastHeartbeat = latestReal.playerCount;
          maxPlayersAtLastHeartbeat = latestReal.maxPlayers;
        }
      }

      publicIssues = await db
        .select({
          referenceCode: issues.referenceCode,
          title: issues.title,
          status: issues.status,
          priority: issues.priority,
          createdAt: issues.createdAt,
        })
        .from(issues)
        .where(
          and(
            eq(issues.serverId, server.id),
            eq(issues.isPublic, true),
            notInArray(issues.status, [...PUBLIC_OPEN_ISSUE_EXCLUDED_STATUSES])
          )
        )
        .orderBy(desc(issues.createdAt))
        .limit(3);

      const [{ released }] = await db
        .select({ released: sql<number>`count(distinct ${fixVerifications.issueId})::int` })
        .from(fixVerifications)
        .where(
          and(
            eq(fixVerifications.serverId, server.id),
            eq(fixVerifications.verificationType, 'fix_released')
          )
        );
      releasedFixesCount = released;

      const [{ verified }] = await db
        .select({ verified: sql<number>`count(distinct ${fixVerifications.issueId})::int` })
        .from(fixVerifications)
        .where(
          and(
            eq(fixVerifications.serverId, server.id),
            eq(fixVerifications.verificationType, 'player_confirmed')
          )
        );
      playerVerifiedFixesCount = verified;
    }

    const [upcomingEvent] = await db
      .select({
        id: communityEvents.id,
        title: communityEvents.title,
        startsAt: communityEvents.startsAt,
      })
      .from(communityEvents)
      .where(
        and(
          eq(communityEvents.communityId, community.id),
          eq(communityEvents.isPublished, true),
          eq(communityEvents.isDemoData, false),
          gte(communityEvents.startsAt, new Date())
        )
      )
      .orderBy(asc(communityEvents.startsAt))
      .limit(1);

    return NextResponse.json({
      community: {
        name: community.name,
        slug: community.slug,
        description: community.description,
        category: community.category,
        language: community.language,
        memberCount: community.memberCount,
        discordInviteUrl: sanitizeDiscordInviteUrl(community.discordConfig?.inviteUrl),
      },
      serverLinked: Boolean(server),
      server: server
        ? {
            name: server.name,
            slug: server.slug,
            region: server.region,
            language: server.language,
            framework: server.framework,
            cfxCode: server.cfxCode || null,
          }
        : null,
      runtime: {
        ...runtime,
        lastHeartbeatAt,
        playerCountAtLastHeartbeat,
        maxPlayersAtLastHeartbeat,
      },
      publicIssues,
      fixes: {
        releasedCount: releasedFixesCount,
        playerVerifiedCount: playerVerifiedFixesCount,
      },
      upcomingEvent: upcomingEvent
        ? {
            id: upcomingEvent.id,
            title: upcomingEvent.title,
            startsAt: upcomingEvent.startsAt.toISOString(),
          }
        : null,
    });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to load community board' }, { status: 500 });
  }
}

/**
 * POST /api/communities/board — community owner explicitly links or unlinks a FiveM server.
 * Always verifies BOTH community ownership AND canManageServerRow on the server side.
 */
export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const body = await parseJsonBody(req);
  if (!body) return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });

  const communityId = Number(body.communityId);
  if (!Number.isSafeInteger(communityId) || communityId <= 0) {
    return NextResponse.json({ error: 'Valid communityId required' }, { status: 400 });
  }

  try {
    const [community] = await db.select().from(communities).where(eq(communities.id, communityId)).limit(1);
    if (!community || community.ownerId !== user.id) {
      return NextResponse.json({ error: 'Community owner access required' }, { status: 403 });
    }

    // Unlink preserves all other Discord config fields.
    if (body.linkedServerId === null || body.linkedServerId === 0 || body.linkedServerId === '') {
      const nextConfig = {
        ...community.discordConfig,
        linkedServerId: null,
        boardUpdatedAt: new Date().toISOString(),
      };
      await db.update(communities).set({ discordConfig: nextConfig }).where(eq(communities.id, community.id));
      return NextResponse.json({ ok: true, linkedServerId: null });
    }

    const linkedServerId = Number(body.linkedServerId);
    if (!Number.isSafeInteger(linkedServerId) || linkedServerId <= 0) {
      return NextResponse.json({ error: 'Valid linkedServerId required' }, { status: 400 });
    }

    const [server] = await db.select().from(servers).where(eq(servers.id, linkedServerId)).limit(1);
    if (!server || !(await canManageServerRow(user.id, server))) {
      return NextResponse.json({ error: 'You cannot manage this server' }, { status: 403 });
    }

    const nextConfig = {
      ...community.discordConfig,
      linkedServerId: server.id,
      boardEnabled: body.boardEnabled !== false,
      boardUpdatedAt: new Date().toISOString(),
    };
    await db.update(communities).set({ discordConfig: nextConfig }).where(eq(communities.id, community.id));

    return NextResponse.json({
      ok: true,
      linkedServerId: server.id,
      boardEnabled: nextConfig.boardEnabled,
    });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to update community board link' }, { status: 500 });
  }
}
