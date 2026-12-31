import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  fivemHeartbeats,
  issues,
  playerSquadInvites,
  playerSquadMembers,
  servers,
} from '@/src/db/schema.ts';
import { hashSquadToken, toPublicSquadDto } from '@/src/lib/player-squad.ts';
import { SquadPassClient } from '@/src/components/player/SquadPassClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Squad Ready Pass — SIDEQUEST',
  robots: { index: false, follow: false },
};

export default async function SquadPassPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (!isDatabaseConfigured()) notFound();
  const { token } = await params;
  let tokenHash: string;
  try {
    tokenHash = hashSquadToken(token);
  } catch {
    notFound();
  }

  const [invite] = await db
    .select()
    .from(playerSquadInvites)
    .where(eq(playerSquadInvites.tokenHash, tokenHash))
    .limit(1);
  if (!invite) notFound();

  const [server] = await db
    .select()
    .from(servers)
    .where(and(eq(servers.id, invite.serverId), eq(servers.publicStatusEnabled, true), eq(servers.isDemoData, false)))
    .limit(1);
  if (!server) notFound();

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

  const dto = toPublicSquadDto({
    invite,
    server,
    memberCount: count,
    latestHeartbeat: latestRealHeartbeat,
    publicIssues,
  });

  return <SquadPassClient token={token} initialSquad={dto} />;
}
