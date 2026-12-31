import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  fivemHeartbeats,
  issues,
  playerSquadInvites,
  playerSquadMembers,
  servers,
} from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import { hashSquadToken, toPublicSquadDto } from '@/src/lib/player-squad.ts';

export const dynamic = 'force-dynamic';

/**
 * GET /api/player/squads/[token] — public allowlisted DTO for viewing a Squad Ready Pass.
 */
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const { token } = await context.params;
  let tokenHash: string;
  try {
    tokenHash = hashSquadToken(token);
  } catch {
    return NextResponse.json({ error: 'Invalid squad link' }, { status: 404 });
  }

  try {
    const [invite] = await db
      .select()
      .from(playerSquadInvites)
      .where(eq(playerSquadInvites.tokenHash, tokenHash))
      .limit(1);
    if (!invite) {
      return NextResponse.json({ error: 'Squad Pass not found' }, { status: 404 });
    }

    const [server] = await db
      .select()
      .from(servers)
      .where(and(eq(servers.id, invite.serverId), eq(servers.publicStatusEnabled, true), eq(servers.isDemoData, false)))
      .limit(1);
    if (!server) {
      return NextResponse.json({ error: 'Server is no longer publicly available' }, { status: 404 });
    }

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(playerSquadMembers)
      .where(eq(playerSquadMembers.squadId, invite.id));

    const recentHeartbeats = await db
      .select()
      .from(fivemHeartbeats)
      .where(eq(fivemHeartbeats.serverId, server.id))
      .orderBy(desc(fivemHeartbeats.receivedAt))
      .limit(5);

    const latestRealHeartbeat =
      recentHeartbeats.find((hb) => {
        const meta = hb.metadata && typeof hb.metadata === 'object' ? (hb.metadata as Record<string, unknown>) : {};
        return meta.authSource !== 'owner_diagnostic' && meta.source !== 'owner_diagnostic';
      }) || null;

    const publicIssues = await db
      .select({
        referenceCode: issues.referenceCode,
        title: issues.title,
        status: issues.status,
        priority: issues.priority,
      })
      .from(issues)
      .where(and(eq(issues.serverId, server.id), eq(issues.isPublic, true)))
      .orderBy(desc(issues.createdAt))
      .limit(3);

    return NextResponse.json({
      squad: toPublicSquadDto({
        invite,
        server,
        memberCount: count,
        latestHeartbeat: latestRealHeartbeat,
        publicIssues,
      }),
    });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to load Squad Pass' }, { status: 500 });
  }
}

/**
 * DELETE /api/player/squads/[token] — host closes their Squad Pass.
 */
export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const { token } = await context.params;
  let tokenHash: string;
  try {
    tokenHash = hashSquadToken(token);
  } catch {
    return NextResponse.json({ error: 'Invalid squad link' }, { status: 404 });
  }

  try {
    const [closed] = await db
      .update(playerSquadInvites)
      .set({ closedAt: new Date() })
      .where(and(eq(playerSquadInvites.tokenHash, tokenHash), eq(playerSquadInvites.hostUserId, user.id)))
      .returning({ id: playerSquadInvites.id, closedAt: playerSquadInvites.closedAt });
    if (!closed) return NextResponse.json({ error: 'Squad Pass not found or unauthorized' }, { status: 404 });
    return NextResponse.json({ ok: true, closedAt: closed.closedAt });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to close Squad Pass' }, { status: 500 });
  }
}
