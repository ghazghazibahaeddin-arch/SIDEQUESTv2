import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { and, asc, eq, ne } from 'drizzle-orm';
import { db, isDatabaseConfigured } from '@/src/db/index.ts';
import { rallyBoards, rallyParticipants } from '@/src/db/schema.ts';
import {
  RALLY_TEMPLATE_META,
  getAllowedRolesFromContext,
  hashRallyToken,
  type RallyTemplate,
} from '@/src/lib/rally.ts';
import { RallyBoardClient } from '@/src/components/rally/RallyBoardClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Rally Board — SIDEQUEST',
  robots: { index: false, follow: false },
};

function resolveEffectiveRallyStatus(status: string, expiresAt: Date): string {
  return status === 'open' && expiresAt.getTime() <= Date.now() ? 'expired' : status;
}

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

  const effectiveStatus = resolveEffectiveRallyStatus(board.status, new Date(board.expiresAt));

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
    .limit(100);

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
        allowedRoles,
        cta: { label: meta.ctaLabel, href: meta.ctaHref },
      }}
      initialParticipants={participants.map((p) => ({
        displayName: p.displayName,
        roleKey: p.roleKey,
        status: p.status,
        joinedAt: p.createdAt.toISOString(),
      }))}
      initialJoinedCount={participants.filter((p) => p.status === 'joined').length}
      initialWaitlistCount={participants.filter((p) => p.status === 'waitlist').length}
      initialMe={null}
    />
  );
}
