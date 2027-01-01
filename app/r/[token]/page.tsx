import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { and, asc, eq, ne, or, sql } from 'drizzle-orm';
import { db, isDatabaseConfigured } from '@/src/db/index.ts';
import { rallyBoards, rallyParticipants } from '@/src/db/schema.ts';
import {
  RALLY_GUEST_COOKIE_NAME,
  RALLY_TEMPLATE_META,
  getAllowedRolesFromContext,
  getRallyGuestCookieName,
  hashRallyGuestToken,
  hashRallyToken,
  resolveRallyRegistrationPhase,
  type RallyTemplate,
} from '@/src/lib/rally.ts';
import { RallyBoardClient } from '@/src/components/rally/RallyBoardClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Rally Board — SIDEQUEST',
  robots: { index: false, follow: false },
};

const INITIAL_PARTICIPANTS_LIMIT = 50;

export default async function PublicRallyBoardPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (!isDatabaseConfigured()) notFound();
  const { token } = await params;
  const tokenHash = hashRallyToken(token);
  if (!tokenHash) notFound();

  const [board] = await db
    .select({
      id: rallyBoards.id,
      template: rallyBoards.template,
      title: rallyBoards.title,
      description: rallyBoards.description,
      actionLabel: rallyBoards.actionLabel,
      context: rallyBoards.context,
      startsAt: rallyBoards.startsAt,
      expiresAt: rallyBoards.expiresAt,
      maxParticipants: rallyBoards.maxParticipants,
      status: rallyBoards.status,
    })
    .from(rallyBoards)
    .where(eq(rallyBoards.publicTokenHash, tokenHash))
    .limit(1);

  if (!board) notFound();

  const { effectiveStatus, phase } = resolveRallyRegistrationPhase(
    board.status,
    board.startsAt,
    board.expiresAt
  );

  const [countRow] = await db
    .select({
      joinedCount: sql<number>`count(*) filter (where ${rallyParticipants.status} = 'joined')::int`,
      waitlistCount: sql<number>`count(*) filter (where ${rallyParticipants.status} = 'waitlist')::int`,
    })
    .from(rallyParticipants)
    .where(and(eq(rallyParticipants.boardId, board.id), ne(rallyParticipants.status, 'left')));

  const joinedCount = countRow?.joinedCount ?? 0;
  const waitlistCount = countRow?.waitlistCount ?? 0;
  const totalParticipants = joinedCount + waitlistCount;

  const participants = await db
    .select({
      displayName: rallyParticipants.displayName,
      roleKey: rallyParticipants.roleKey,
      status: rallyParticipants.status,
      createdAt: rallyParticipants.createdAt,
    })
    .from(rallyParticipants)
    .where(and(eq(rallyParticipants.boardId, board.id), ne(rallyParticipants.status, 'left')))
    .orderBy(asc(rallyParticipants.createdAt))
    .limit(INITIAL_PARTICIPANTS_LIMIT);

  const cookieStore = await cookies();
  const scopedCookie = cookieStore.get(getRallyGuestCookieName(tokenHash))?.value || '';
  const legacyCookie = cookieStore.get(RALLY_GUEST_COOKIE_NAME)?.value || '';
  const guestHashes = Array.from(
    new Set(
      [scopedCookie, legacyCookie]
        .map((c) => (c ? hashRallyGuestToken(c) : null))
        .filter((h): h is string => Boolean(h))
    )
  );

  let initialMe: { displayName: string; roleKey: string; status: string } | null = null;
  if (guestHashes.length > 0) {
    const guestCond =
      guestHashes.length === 1
        ? eq(rallyParticipants.guestTokenHash, guestHashes[0])
        : or(...guestHashes.map((h) => eq(rallyParticipants.guestTokenHash, h)))!;
    const [myRow] = await db
      .select({
        displayName: rallyParticipants.displayName,
        roleKey: rallyParticipants.roleKey,
        status: rallyParticipants.status,
      })
      .from(rallyParticipants)
      .where(and(eq(rallyParticipants.boardId, board.id), ne(rallyParticipants.status, 'left'), guestCond))
      .limit(1);
    if (myRow) initialMe = myRow;
  }

  const template = board.template as RallyTemplate;
  const meta = RALLY_TEMPLATE_META[template];
  const allowedRoles = getAllowedRolesFromContext(template, board.context);

  return (
    <RallyBoardClient
      token={token}
      initialBoard={{
        template: board.template,
        title: board.title,
        description: board.description,
        actionLabel: board.actionLabel,
        context: (board.context && typeof board.context === 'object' ? board.context : {}) as Record<string, unknown>,
        startsAt: board.startsAt ? board.startsAt.toISOString() : null,
        expiresAt: board.expiresAt.toISOString(),
        maxParticipants: board.maxParticipants,
        status: effectiveStatus,
        phase,
        allowedRoles,
        cta: { label: meta.ctaLabel, href: meta.ctaHref },
      }}
      initialParticipants={participants.map((p) => ({
        displayName: p.displayName,
        roleKey: p.roleKey,
        status: p.status,
        joinedAt: p.createdAt.toISOString(),
      }))}
      initialJoinedCount={joinedCount}
      initialWaitlistCount={waitlistCount}
      initialTotalCount={totalParticipants}
      initialMe={initialMe}
    />
  );
}
