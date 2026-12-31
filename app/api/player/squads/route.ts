import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { playerSquadInvites, playerSquadMembers, servers } from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import {
  SQUAD_DEFAULT_EXPIRY_HOURS,
  SQUAD_MAX_EXPIRY_HOURS,
  createSquadToken,
  hashSquadToken,
  safeSquadTitle,
} from '@/src/lib/player-squad.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';

export const dynamic = 'force-dynamic';

/**
 * GET /api/player/squads — host lists their own Squad Ready Pass invites.
 */
export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  try {
    const invites = await db
      .select({
        id: playerSquadInvites.id,
        serverId: playerSquadInvites.serverId,
        title: playerSquadInvites.title,
        maxMembers: playerSquadInvites.maxMembers,
        expiresAt: playerSquadInvites.expiresAt,
        closedAt: playerSquadInvites.closedAt,
        createdAt: playerSquadInvites.createdAt,
      })
      .from(playerSquadInvites)
      .where(eq(playerSquadInvites.hostUserId, user.id))
      .orderBy(desc(playerSquadInvites.createdAt))
      .limit(20);

    const withCounts = await Promise.all(
      invites.map(async (inv) => {
        const [{ count }] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(playerSquadMembers)
          .where(eq(playerSquadMembers.squadId, inv.id));
        const expired = Boolean(inv.closedAt) || new Date(inv.expiresAt).getTime() <= Date.now();
        return { ...inv, memberCount: count, expired };
      })
    );

    return NextResponse.json({ invites: withCounts });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to load squad invites' }, { status: 500 });
  }
}

/**
 * POST /api/player/squads — free for any authenticated Player.
 * Only allowed for servers with publicStatusEnabled = true && isDemoData = false.
 * Stores SHA-256(token) only; default expiry 12h, max 24h; host auto-joins inside transaction.
 */
export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const rl = await checkEndpointRateLimit({
    operation: 'player_squad_create',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 10,
    windowMs: 60 * 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429, headers: rateLimitHeaders(rl) });
  }

  const body = await parseJsonBody(req);
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });

  const serverId = Number(body.serverId);
  if (!Number.isSafeInteger(serverId) || serverId <= 0) {
    return NextResponse.json({ error: 'Valid serverId required' }, { status: 400 });
  }

  try {
    const [server] = await db
      .select({
        id: servers.id,
        slug: servers.slug,
        name: servers.name,
        publicStatusEnabled: servers.publicStatusEnabled,
        isDemoData: servers.isDemoData,
      })
      .from(servers)
      .where(and(eq(servers.id, serverId), eq(servers.publicStatusEnabled, true), eq(servers.isDemoData, false)))
      .limit(1);

    if (!server) {
      return NextResponse.json({ error: 'This server has no public Squad Pass access' }, { status: 404 });
    }

    let title: string;
    try {
      title = safeSquadTitle(body.title || `Play together on ${server.name}`);
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Invalid squad title' },
        { status: 400 }
      );
    }

    const maxMembers = Math.max(2, Math.min(8, Math.trunc(Number(body.maxMembers) || 4)));
    const requestedHours = Number(body.expiryHours || SQUAD_DEFAULT_EXPIRY_HOURS);
    const expiryHours = Number.isFinite(requestedHours)
      ? Math.max(1, Math.min(SQUAD_MAX_EXPIRY_HOURS, requestedHours))
      : SQUAD_DEFAULT_EXPIRY_HOURS;
    const expiresAt = new Date(Date.now() + expiryHours * 60 * 60 * 1000);

    const token = createSquadToken();
    const tokenHash = hashSquadToken(token);

    const invite = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(playerSquadInvites)
        .values({
          tokenHash,
          serverId: server.id,
          hostUserId: user.id,
          title,
          maxMembers,
          expiresAt,
        })
        .returning({
          id: playerSquadInvites.id,
          expiresAt: playerSquadInvites.expiresAt,
          maxMembers: playerSquadInvites.maxMembers,
          title: playerSquadInvites.title,
        });

      await tx.insert(playerSquadMembers).values({ squadId: created.id, userId: user.id });
      return created;
    });

    return NextResponse.json(
      {
        ok: true,
        invite: {
          title: invite.title,
          expiresAt: invite.expiresAt,
          maxMembers: invite.maxMembers,
        },
        shareUrl: `${resolveRequestOrigin(req)}/squad/${token}`,
      },
      { status: 201 }
    );
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to create Squad Pass' }, { status: 500 });
  }
}
