import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import { db, isDatabaseConfigured } from '@/src/db/index.ts';
import { obsSessionMarkers, obsSessionShares, obsStreamSessions } from '@/src/db/schema.ts';
import { formatMarkerOffset, hashObsShareToken } from '@/src/lib/obs-bridge-auth.ts';
import { ObsShareClient } from '@/src/components/obs/ObsShareClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'OBS Moment Handoff — SIDEQUEST',
  robots: { index: false, follow: false },
};

export default async function ObsMomentSharePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (!isDatabaseConfigured()) notFound();
  const { token } = await params;
  const tokenHash = hashObsShareToken(token);
  if (!tokenHash) notFound();

  const [share] = await db
    .select({
      sessionId: obsSessionShares.sessionId,
      includeSceneNames: obsSessionShares.includeSceneNames,
      vodUrl: obsSessionShares.vodUrl,
      expiresAt: obsSessionShares.expiresAt,
    })
    .from(obsSessionShares)
    .where(
      and(
        eq(obsSessionShares.tokenHash, tokenHash),
        isNull(obsSessionShares.revokedAt),
        gt(obsSessionShares.expiresAt, new Date())
      )
    )
    .limit(1);

  if (!share) notFound();

  const [session] = await db
    .select({
      durationSec: obsStreamSessions.durationSec,
      startedAt: obsStreamSessions.startedAt,
      status: obsStreamSessions.status,
    })
    .from(obsStreamSessions)
    .where(eq(obsStreamSessions.id, share.sessionId))
    .limit(1);

  if (!session) notFound();

  // Explicit allowlisted DTO — never expose userId, connectionId, bridgeToken, or telemetry.
  const rows = await db
    .select({
      offsetSeconds: obsSessionMarkers.offsetSeconds,
      category: obsSessionMarkers.category,
      note: obsSessionMarkers.note,
      sceneName: obsSessionMarkers.sceneName,
    })
    .from(obsSessionMarkers)
    .where(eq(obsSessionMarkers.sessionId, share.sessionId))
    .orderBy(asc(obsSessionMarkers.offsetSeconds))
    .limit(200);

  const markers = rows.map((r) => ({
    offsetSeconds: r.offsetSeconds,
    timestamp: formatMarkerOffset(r.offsetSeconds),
    category: r.category,
    note: r.note,
    ...(share.includeSceneNames ? { sceneName: r.sceneName } : {}),
  }));

  const safeTitle = `OBS Moment Board (${new Date(session.startedAt).toISOString().slice(0, 10)})`;

  return (
    <ObsShareClient
      title={safeTitle}
      durationSec={session.durationSec}
      vodUrl={share.vodUrl}
      includeSceneNames={share.includeSceneNames}
      expiresAt={share.expiresAt.toISOString()}
      markers={markers}
    />
  );
}
