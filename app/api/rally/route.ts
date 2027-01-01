import { NextRequest, NextResponse } from 'next/server';
import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { rallyBoards, rallyParticipants } from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import {
  RALLY_MAX_ACTIVE_BOARDS_PER_OWNER,
  RALLY_MAX_EXPIRY_DAYS,
  RALLY_MAX_PARTICIPANTS,
  RALLY_TEMPLATE_META,
  RALLY_TEMPLATE_SET,
  clampInt,
  cleanText,
  createRallyToken,
  hashRallyToken,
  type RallyTemplate,
  validateRallyContext,
} from '@/src/lib/rally.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';

export const dynamic = 'force-dynamic';

/**
 * GET /api/rally — authenticated owner lists their own Rally boards & participant counts.
 */
export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  try {
    const boards = await db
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
        createdAt: rallyBoards.createdAt,
      })
      .from(rallyBoards)
      .where(eq(rallyBoards.ownerUserId, user.id))
      .orderBy(desc(rallyBoards.createdAt))
      .limit(30);

    const enriched = await Promise.all(
      boards.map(async (b) => {
        const [{ joinedCount }] = await db
          .select({ joinedCount: sql<number>`count(*)::int` })
          .from(rallyParticipants)
          .where(and(eq(rallyParticipants.boardId, b.id), eq(rallyParticipants.status, 'joined')));
        const [{ waitlistCount }] = await db
          .select({ waitlistCount: sql<number>`count(*)::int` })
          .from(rallyParticipants)
          .where(and(eq(rallyParticipants.boardId, b.id), eq(rallyParticipants.status, 'waitlist')));
        const effectiveStatus =
          b.status === 'open' && new Date(b.expiresAt).getTime() <= Date.now() ? 'expired' : b.status;
        return { ...b, status: effectiveStatus, joinedCount, waitlistCount };
      })
    );

    const activeCount = enriched.filter((b) => b.status === 'open').length;
    return NextResponse.json({
      boards: enriched,
      activeCount,
      maxActive: RALLY_MAX_ACTIVE_BOARDS_PER_OWNER,
    });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to load rally boards' }, { status: 500 });
  }
}

/**
 * POST /api/rally — creates a free Rally board inside a transaction with pg_advisory_xact_lock
 * enforcing at most 3 active open boards per owner even under concurrent requests.
 */
export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const rl = await checkEndpointRateLimit({
    operation: 'rally_create',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 3,
    windowMs: 60 * 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded (max 3 new rally boards per hour).' },
      { status: 429, headers: rateLimitHeaders(rl) }
    );
  }

  const body = await parseJsonBody(req);
  if (!body || !RALLY_TEMPLATE_SET.has(String(body.template))) {
    return NextResponse.json({ error: 'Invalid rally template' }, { status: 400 });
  }
  const template = String(body.template) as RallyTemplate;
  const title = cleanText(body.title, 90);
  const description = cleanText(body.description, 800);
  if (title.length < 4) {
    return NextResponse.json({ error: 'Title must be at least 4 characters' }, { status: 400 });
  }

  const contextResult = validateRallyContext(template, body.context);
  if (!contextResult.ok) {
    return NextResponse.json({ error: contextResult.error }, { status: 400 });
  }

  const maxParticipants = clampInt(body.maxParticipants, 2, RALLY_MAX_PARTICIPANTS, 12);
  const actionLabel =
    cleanText(body.actionLabel, 40) || RALLY_TEMPLATE_META[template].defaultActionLabel;

  const maxExpiryMs = Date.now() + RALLY_MAX_EXPIRY_DAYS * 24 * 60 * 60 * 1000;
  let expiresAt = new Date(maxExpiryMs);
  if (body.expiresAt !== undefined && body.expiresAt !== null && String(body.expiresAt).trim() !== '') {
    const parsed = new Date(String(body.expiresAt));
    if (!Number.isFinite(parsed.getTime())) {
      return NextResponse.json({ error: 'Invalid expiresAt date format (ISO-8601 required).' }, { status: 400 });
    }
    if (parsed.getTime() <= Date.now() + 5 * 60_000) {
      return NextResponse.json({ error: 'expiresAt must be at least 5 minutes in the future.' }, { status: 400 });
    }
    expiresAt = new Date(Math.min(parsed.getTime(), maxExpiryMs));
  }

  let startsAt: Date | null = null;
  if (body.startsAt !== undefined && body.startsAt !== null && String(body.startsAt).trim() !== '') {
    const parsedStart = new Date(String(body.startsAt));
    if (!Number.isFinite(parsedStart.getTime())) {
      return NextResponse.json({ error: 'Invalid startsAt date format (ISO-8601 required).' }, { status: 400 });
    }
    startsAt = parsedStart;
  }

  if (startsAt && startsAt.getTime() >= expiresAt.getTime()) {
    return NextResponse.json(
      { error: 'startsAt must be earlier than expiresAt.' },
      { status: 400 }
    );
  }

  try {
    const result = await db.transaction(async (tx) => {
      // Advisory transaction lock keyed by owner user id to serialize active board count checks.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`rally_owner:${user.id}`}))`);

      const activeBoards = await tx
        .select({ id: rallyBoards.id, title: rallyBoards.title, expiresAt: rallyBoards.expiresAt })
        .from(rallyBoards)
        .where(
          and(
            eq(rallyBoards.ownerUserId, user.id),
            eq(rallyBoards.status, 'open'),
            gt(rallyBoards.expiresAt, new Date())
          )
        );

      if (activeBoards.length >= RALLY_MAX_ACTIVE_BOARDS_PER_OWNER) {
        return {
          error: `You can have up to ${RALLY_MAX_ACTIVE_BOARDS_PER_OWNER} active Rally boards at once.`,
          activeBoards,
          status: 409 as const,
        };
      }

      const rawToken = createRallyToken();
      const tokenHash = hashRallyToken(rawToken);
      if (!tokenHash) {
        return { error: 'Failed to generate rally token', status: 500 as const };
      }

      const [created] = await tx
        .insert(rallyBoards)
        .values({
          ownerUserId: user.id,
          publicTokenHash: tokenHash,
          template,
          templateVersion: 1,
          title,
          description,
          actionLabel,
          context: contextResult.context,
          startsAt,
          expiresAt,
          maxParticipants,
          status: 'open',
        })
        .returning({
          id: rallyBoards.id,
          template: rallyBoards.template,
          templateVersion: rallyBoards.templateVersion,
          title: rallyBoards.title,
          description: rallyBoards.description,
          actionLabel: rallyBoards.actionLabel,
          context: rallyBoards.context,
          startsAt: rallyBoards.startsAt,
          expiresAt: rallyBoards.expiresAt,
          maxParticipants: rallyBoards.maxParticipants,
          status: rallyBoards.status,
          createdAt: rallyBoards.createdAt,
        });

      return { created, rawToken };
    });

    if ('error' in result) {
      return NextResponse.json(
        { error: result.error, activeBoards: result.activeBoards || [] },
        { status: result.status }
      );
    }

    const shareUrl = `${resolveRequestOrigin(req)}/r/${result.rawToken}`;
    // Raw token is returned ONCE; only its SHA-256 hash is stored in DB.
    return NextResponse.json({ ok: true, board: result.created, shareUrl }, { status: 201 });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to create Rally board' }, { status: 500 });
  }
}

/**
 * PATCH /api/rally — owner closes their board or removes a participant.
 */
export async function PATCH(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const body = await parseJsonBody(req);
  if (!body) return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });

  const boardId = Number(body.boardId);
  if (!Number.isSafeInteger(boardId) || boardId <= 0) {
    return NextResponse.json({ error: 'Valid boardId required' }, { status: 400 });
  }

  try {
    const [board] = await db
      .select({ id: rallyBoards.id, ownerUserId: rallyBoards.ownerUserId })
      .from(rallyBoards)
      .where(and(eq(rallyBoards.id, boardId), eq(rallyBoards.ownerUserId, user.id)))
      .limit(1);
    if (!board) return NextResponse.json({ error: 'Rally board not found' }, { status: 404 });

    const action = String(body.action || '').trim();
    if (action === 'remove_participant') {
      const participantId = Number(body.participantId);
      if (!Number.isSafeInteger(participantId) || participantId <= 0) {
        return NextResponse.json({ error: 'Valid participantId required' }, { status: 400 });
      }
      const removeResult = await db.transaction(async (tx) => {
        const [removed] = await tx
          .update(rallyParticipants)
          .set({ status: 'left', updatedAt: new Date() })
          .where(
            and(
              eq(rallyParticipants.id, participantId),
              eq(rallyParticipants.boardId, board.id),
              sql`${rallyParticipants.status} <> 'left'`
            )
          )
          .returning({ id: rallyParticipants.id });
        if (!removed) return { notFound: true as const };

        // Item 19: Atomically promote the oldest waitlisted participant when a seat opens
        const [nextWaitlisted] = await tx
          .select({ id: rallyParticipants.id })
          .from(rallyParticipants)
          .where(and(eq(rallyParticipants.boardId, board.id), eq(rallyParticipants.status, 'waitlist')))
          .orderBy(asc(rallyParticipants.createdAt))
          .limit(1)
          .for('update', { skipLocked: true });

        let promotedId: number | null = null;
        if (nextWaitlisted) {
          const [promoted] = await tx
            .update(rallyParticipants)
            .set({ status: 'joined', updatedAt: new Date() })
            .where(eq(rallyParticipants.id, nextWaitlisted.id))
            .returning({ id: rallyParticipants.id });
          promotedId = promoted?.id ?? null;
        }
        return { removedId: removed.id, promotedId };
      });
      if ('notFound' in removeResult) {
        return NextResponse.json({ error: 'Active participant not found on this board' }, { status: 404 });
      }
      return NextResponse.json({
        ok: true,
        removedId: removeResult.removedId,
        promotedParticipantId: removeResult.promotedId,
      });
    }

    if (action === 'close') {
      const [updated] = await db
        .update(rallyBoards)
        .set({ status: 'closed', updatedAt: new Date() })
        .where(eq(rallyBoards.id, board.id))
        .returning({ id: rallyBoards.id, status: rallyBoards.status });
      return NextResponse.json({ ok: true, board: updated });
    }

    // Item 21: Never treat unknown actions as destructive close
    return NextResponse.json(
      { error: `Unknown action "${action || '(empty)'}". Allowed: close, remove_participant.`, code: 'UNKNOWN_ACTION' },
      { status: 400 }
    );
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to update Rally board' }, { status: 500 });
  }
}

/**
 * DELETE /api/rally?id=<boardId> — owner deletes board and cascades all participants.
 */
export async function DELETE(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const boardId = Number(req.nextUrl.searchParams.get('id') || 0);
  if (!Number.isSafeInteger(boardId) || boardId <= 0) {
    return NextResponse.json({ error: 'Valid board id required' }, { status: 400 });
  }
  try {
    const [deleted] = await db
      .delete(rallyBoards)
      .where(and(eq(rallyBoards.id, boardId), eq(rallyBoards.ownerUserId, user.id)))
      .returning({ id: rallyBoards.id });
    if (!deleted) return NextResponse.json({ error: 'Rally board not found' }, { status: 404 });
    return NextResponse.json({ ok: true, deletedId: deleted.id });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to delete Rally board' }, { status: 500 });
  }
}
