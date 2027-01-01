import { NextRequest, NextResponse } from 'next/server';
import { and, eq, sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { playerSquadInvites, playerSquadMembers, servers } from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import { hashSquadToken } from '@/src/lib/player-squad.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';

export const dynamic = 'force-dynamic';

/**
 * POST /api/player/squads/[token]/join
 * Authenticated RSVP only (no anonymous RSVP). Uses SELECT ... FOR UPDATE to prevent exceeding max_members.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Sign in to join this squad' }, { status: 401 });
  }

  const rl = await checkEndpointRateLimit({
    operation: 'player_squad_join',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 20,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429, headers: rateLimitHeaders(rl) });
  }

  const { token } = await context.params;
  let tokenHash: string;
  try {
    tokenHash = hashSquadToken(token);
  } catch {
    return NextResponse.json({ error: 'Invalid squad link' }, { status: 404 });
  }

  try {
    const result = await db.transaction(async (tx) => {
      const [invite] = await tx
        .select()
        .from(playerSquadInvites)
        .where(eq(playerSquadInvites.tokenHash, tokenHash))
        .for('update');

      if (!invite || invite.closedAt || new Date(invite.expiresAt).getTime() <= Date.now()) {
        return { error: 'This Squad Pass has expired or closed', status: 410 as const };
      }

      // Item 45: Re-verify linked server privacy & demo flags at join time inside the transaction
      const [srv] = await tx
        .select({
          id: servers.id,
          publicStatusEnabled: servers.publicStatusEnabled,
          isDemoData: servers.isDemoData,
        })
        .from(servers)
        .where(eq(servers.id, invite.serverId))
        .limit(1);
      if (!srv || !srv.publicStatusEnabled || srv.isDemoData) {
        return {
          error: 'This server is no longer public. Joining via this Squad Pass is disabled.',
          status: 403 as const,
        };
      }

      if (invite.hostUserId === user.id) {
        return { ok: true, alreadyJoined: true, statusLabel: 'Joined the squad' };
      }

      const [existing] = await tx
        .select({ id: playerSquadMembers.id })
        .from(playerSquadMembers)
        .where(and(eq(playerSquadMembers.squadId, invite.id), eq(playerSquadMembers.userId, user.id)))
        .limit(1);
      if (existing) {
        return { ok: true, alreadyJoined: true, statusLabel: 'Joined the squad' };
      }

      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(playerSquadMembers)
        .where(eq(playerSquadMembers.squadId, invite.id));
      if (count >= invite.maxMembers) {
        return { error: 'Squad is full', status: 409 as const };
      }

      await tx.insert(playerSquadMembers).values({ squadId: invite.id, userId: user.id });
      return { ok: true, joined: true, statusLabel: 'Joined the squad' };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json(result);
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to join squad' }, { status: 500 });
  }
}
