import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, asc, desc, eq, gte, notInArray, sql } from 'drizzle-orm';
import { db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  communities,
  communityEvents,
  fivemHeartbeats,
  fixVerifications,
  issues,
  servers,
} from '@/src/db/schema.ts';
import {
  isCommunityBoardPubliclyAccessible,
  PUBLIC_OPEN_ISSUE_EXCLUDED_STATUSES,
  resolveCommunityLinkedServerId,
  resolvePublicServerState,
  sanitizeDiscordInviteUrl,
} from '@/src/lib/community-board.ts';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Community Trust Board — SIDEQUEST',
};

export default async function CommunityTrustBoardPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  if (!isDatabaseConfigured()) notFound();
  const { slug } = await params;

  const [community] = await db
    .select()
    .from(communities)
    .where(and(eq(communities.slug, slug), eq(communities.visibility, 'public'), eq(communities.isDemoData, false)))
    .limit(1);

  if (!isCommunityBoardPubliclyAccessible(community)) notFound();

  const linkedServerId = resolveCommunityLinkedServerId(community.discordConfig as Record<string, unknown> | null);
  const [server] = linkedServerId
    ? await db
        .select()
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

  let runtime = resolvePublicServerState(null);
  let latestReal: typeof fivemHeartbeats.$inferSelect | null = null;
  let publicIssues: Array<{
    referenceCode: string;
    title: string;
    status: string;
    priority: string;
  }> = [];
  let releasedCount = 0;
  let playerVerifiedCount = 0;

  if (server) {
    const hbs = await db
      .select()
      .from(fivemHeartbeats)
      .where(eq(fivemHeartbeats.serverId, server.id))
      .orderBy(desc(fivemHeartbeats.receivedAt))
      .limit(5);
    latestReal =
      hbs.find((hb) => {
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

    publicIssues = await db
      .select({
        referenceCode: issues.referenceCode,
        title: issues.title,
        status: issues.status,
        priority: issues.priority,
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

    const [{ r }] = await db
      .select({ r: sql<number>`count(distinct ${fixVerifications.issueId})::int` })
      .from(fixVerifications)
      .where(and(eq(fixVerifications.serverId, server.id), eq(fixVerifications.verificationType, 'fix_released')));
    const [{ v }] = await db
      .select({ v: sql<number>`count(distinct ${fixVerifications.issueId})::int` })
      .from(fixVerifications)
      .where(
        and(eq(fixVerifications.serverId, server.id), eq(fixVerifications.verificationType, 'player_confirmed'))
      );
    releasedCount = r;
    playerVerifiedCount = v;
  }

  const [upcomingEvent] = await db
    .select({ id: communityEvents.id, title: communityEvents.title, startsAt: communityEvents.startsAt })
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

  const discordInviteUrl = sanitizeDiscordInviteUrl(community.discordConfig?.inviteUrl);

  return (
    <main className="min-h-screen bg-[#0B0F17] text-slate-100 py-10 px-4">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] uppercase text-blue-400">Community Trust Board</span>
            <span className="font-mono text-[11px] text-slate-400">
              {community.category} · {community.language} · {community.memberCount} members
            </span>
          </div>
          <h1 className="text-2xl font-bold text-white">{community.name}</h1>
          {community.description && <p className="text-sm text-slate-300">{community.description}</p>}
          {discordInviteUrl && (
            <div className="pt-2">
              <a
                href={discordInviteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
              >
                Join Discord Community
              </a>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-4 text-xs">
          <h2 className="text-sm font-semibold text-white">Linked FXServer Status</h2>
          {!server ? (
            <p className="text-slate-400">
              No FiveM server is explicitly linked to this community board yet.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800">
                  <span className="text-slate-500 block">Server</span>
                  <Link href={`/status/${server.slug}`} className="font-semibold text-blue-400 hover:underline">
                    {server.name}
                  </Link>
                  <span className="block text-slate-400 mt-0.5">{server.framework} · {server.region}</span>
                </div>
                <div className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800">
                  <span className="text-slate-500 block">Heartbeat State</span>
                  <span
                    className={`font-mono font-semibold ${
                      runtime.state === 'ONLINE'
                        ? 'text-emerald-400'
                        : runtime.state === 'DEGRADED'
                          ? 'text-amber-400'
                          : 'text-slate-400'
                    }`}
                  >
                    {runtime.state}
                  </span>
                  <span className="block text-slate-400 mt-0.5">{runtime.label}</span>
                </div>
                <div className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800">
                  <span className="text-slate-500 block">Players (last sample)</span>
                  <span className="font-mono font-semibold text-slate-200">
                    {runtime.state === 'ONLINE' && latestReal
                      ? `${latestReal.playerCount}/${latestReal.maxPlayers}`
                      : 'Unknown'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800">
                  <span className="text-slate-500 block">Fix Released (developer)</span>
                  <span className="font-mono text-base font-bold text-slate-200">{releasedCount}</span>
                </div>
                <div className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800">
                  <span className="text-slate-500 block">Player Verified Fixes</span>
                  <span className="font-mono text-base font-bold text-emerald-400">{playerVerifiedCount}</span>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-800">
                <h3 className="font-semibold text-slate-200">Top Public FIXLOOP Reports</h3>
                {publicIssues.length === 0 ? (
                  <p className="text-slate-400">No open public FIXLOOP issues reported.</p>
                ) : (
                  <ul className="divide-y divide-slate-800">
                    {publicIssues.map((iss) => (
                      <li key={iss.referenceCode} className="py-2 flex items-center justify-between gap-2">
                        <span className="truncate">
                          <span className="font-mono text-blue-400 mr-2">{iss.referenceCode}</span>
                          {iss.title}
                        </span>
                        <span className="font-mono text-[10px] uppercase text-slate-400 shrink-0">
                          {iss.status} · {iss.priority}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>

        {upcomingEvent && (
          <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 text-xs space-y-1">
            <p className="font-mono text-[11px] uppercase text-emerald-400">Upcoming Public Event</p>
            <p className="text-sm font-semibold text-white">{upcomingEvent.title}</p>
            <p className="text-slate-400">Starts: {upcomingEvent.startsAt.toISOString()}</p>
          </div>
        )}
      </div>
    </main>
  );
}
