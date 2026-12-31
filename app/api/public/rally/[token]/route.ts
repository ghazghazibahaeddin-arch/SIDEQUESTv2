import { NextRequest, NextResponse } from 'next/server';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { rallyBoards, rallyParticipants } from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import {
  RALLY_GUEST_COOKIE_NAME,
  RALLY_TEMPLATE_META,
  cleanText,
  getAllowedRolesFromContext,
  hashRallyGuestToken,
  hashRallyToken,
  type RallyTemplate,
} from '@/src/lib/rally.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';

export const dynamic = 'force-dynamic';

function buildGuestCookieValue(rawToken: string, expiresAt: Date): string {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  const isProd = process.env.NODE_ENV === 'production';
  return `${RALLY_GUEST_COOKIE_NAME}=${rawToken}; HttpOnly; SameSite=Lax; Path=/api/public/rally; Max-Age=${maxAge}${isProd ? '; Secure' : ''}`;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const { token } = await context.params;
  const tokenHash = hashRallyToken(token);
  if (!tokenHash) {
    return NextResponse.json({ error: 'Invalid rally link' }, { status: 404 });
  }

  try {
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

    if (!board) {
      return NextResponse.json({ error: 'Rally board not found' }, { status: 404 });
    }

    const effectiveStatus =
      board.status === 'open' && new Date(board.expiresAt).getTime() <= Date.now()
        ? 'expired'
        : board.status;

    const participants = await db
      .select({
        displayName: rallyParticipants.displayName,
        roleKey: rallyParticipants.roleKey,
        status: rallyParticipants.status,
        createdAt: rallyParticipants.createdAt,
        guestTokenHash: rallyParticipants.guestTokenHash,
        userId: rallyParticipants.userId,
      })
      .from(rallyParticipants)
      .where(and(eq(rallyParticipants.boardId, board.id), ne(rallyParticipants.status, 'left')))
      .orderBy(asc(rallyParticipants.createdAt))
      .limit(100);

    const rawGuestCookie = req.cookies.get(RALLY_GUEST_COOKIE_NAME)?.value || '';
    const guestHash = rawGuestCookie ? hashRallyGuestToken(rawGuestCookie) : null;
    const authUser = await verifyBearerUser(req).catch(() => null);

    const myEntry = participants.find(
      (p) =>
        (authUser && p.userId === authUser.id) ||
        (guestHash && p.guestTokenHash === guestHash)
    );

    const template = board.template as RallyTemplate;
    const meta = RALLY_TEMPLATE_META[template];
    const allowedRoles = getAllowedRolesFromContext(template, board.context);

    // Explicit safe public DTO — never return board.id, ownerUserId, guestTokenHash, or userId.
    return NextResponse.json({
      board: {
        template: board.template,
        title: board.title,
        description: board.description,
        actionLabel: board.actionLabel,
        context: board.context,
        startsAt: board.startsAt,
        expiresAt: board.expiresAt,
        maxParticipants: board.maxParticipants,
        status: effectiveStatus,
        allowedRoles,
        cta: { label: meta.ctaLabel, href: meta.ctaHref },
      },
      participants: participants.map((p) => ({
        displayName: p.displayName,
        roleKey: p.roleKey,
        status: p.status,
        joinedAt: p.createdAt,
      })),
      joinedCount: participants.filter((p) => p.status === 'joined').length,
      waitlistCount: participants.filter((p) => p.status === 'waitlist').length,
      me: myEntry
        ? { displayName: myEntry.displayName, roleKey: myEntry.roleKey, status: myEntry.status }
        : null,
    });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to load rally board' }, { status: 500 });
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const { token } = await context.params;
  const tokenHash = hashRallyToken(token);
  if (!tokenHash) {
    return NextResponse.json({ error: 'Invalid rally link' }, { status: 404 });
  }

  const rl = await checkEndpointRateLimit({
    operation: 'rally_public_join',
    ip: extractClientIp(req),
    deviceKey: `rally:${tokenHash.slice(0, 16)}`,
    maxRequests: 15,
    ipMaxRequests: 30,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a moment.' },
      { status: 429, headers: rateLimitHeaders(rl) }
    );
  }

  const body = await parseJsonBody(req);
  if (!body) return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });

  const action = String(body.action || 'join');
  if (action === 'report') {
    // Lightweight abuse report acknowledgement without storing raw visitor IP.
    return NextResponse.json({ ok: true, reported: true });
  }

  const authUser = await verifyBearerUser(req).catch(() => null);
  const existingCookie = req.cookies.get(RALLY_GUEST_COOKIE_NAME)?.value || '';
  const existingGuestHash = existingCookie ? hashRallyGuestToken(existingCookie) : null;

  try {
    const txResult = await db.transaction(async (tx) => {
      // Lock the board row to enforce maxParticipants strictly under concurrent joins.
      const [board] = await tx
        .select()
        .from(rallyBoards)
        .where(eq(rallyBoards.publicTokenHash, tokenHash))
        .for('update');

      if (!board) {
        return { error: 'Rally board not found', status: 404 as const };
      }

      if (action === 'leave') {
        if (!authUser && !existingGuestHash) {
          return { error: 'No active participation found', status: 403 as const };
        }
        const cond = authUser
          ? and(eq(rallyParticipants.boardId, board.id), eq(rallyParticipants.userId, authUser.id))
          : and(eq(rallyParticipants.boardId, board.id), eq(rallyParticipants.guestTokenHash, existingGuestHash!));
        await tx
          .update(rallyParticipants)
          .set({ status: 'left', updatedAt: new Date() })
          .where(cond);
        return { ok: true, left: true };
      }

      if (action !== 'join') {
        return { error: 'Unsupported action', status: 400 as const };
      }

      if (board.status !== 'open' || new Date(board.expiresAt).getTime() <= Date.now()) {
        return { error: 'This Rally board is closed or has expired.', status: 410 as const };
      }

      const displayName = cleanText(body.displayName, 40);
      if (displayName.length < 2) {
        return { error: 'Display name must be between 2 and 40 characters.', status: 400 as const };
      }

      const allowedRoles = getAllowedRolesFromContext(board.template as RallyTemplate, board.context);
      const roleKey = String(body.roleKey || '').trim().toLowerCase();
      if (!allowedRoles.includes(roleKey)) {
        return { error: 'Selected role is not allowed for this board.', status: 400 as const };
      }

      // Check existing participation for same authenticated user OR same guest cookie token on THIS board.
      if (authUser) {
        const [existing] = await tx
          .select()
          .from(rallyParticipants)
          .where(
            and(
              eq(rallyParticipants.boardId, board.id),
              eq(rallyParticipants.userId, authUser.id),
              ne(rallyParticipants.status, 'left')
            )
          )
          .limit(1);
        if (existing) {
          const [updated] = await tx
            .update(rallyParticipants)
            .set({ displayName, roleKey, updatedAt: new Date() })
            .where(eq(rallyParticipants.id, existing.id))
            .returning({
              displayName: rallyParticipants.displayName,
              roleKey: rallyParticipants.roleKey,
              status: rallyParticipants.status,
            });
          return { ok: true, updated: true, participant: updated };
        }
      } else if (existingGuestHash) {
        const [existing] = await tx
          .select()
          .from(rallyParticipants)
          .where(
            and(
              eq(rallyParticipants.boardId, board.id),
              eq(rallyParticipants.guestTokenHash, existingGuestHash),
              ne(rallyParticipants.status, 'left')
            )
          )
          .limit(1);
        if (existing) {
          const [updated] = await tx
            .update(rallyParticipants)
            .set({ displayName, roleKey, updatedAt: new Date() })
            .where(eq(rallyParticipants.id, existing.id))
            .returning({
              displayName: rallyParticipants.displayName,
              roleKey: rallyParticipants.roleKey,
              status: rallyParticipants.status,
            });
          return { ok: true, updated: true, participant: updated };
        }
      }

      const [{ joinedCount }] = await tx
        .select({ joinedCount: sql<number>`count(*)::int` })
        .from(rallyParticipants)
        .where(and(eq(rallyParticipants.boardId, board.id), eq(rallyParticipants.status, 'joined')));

      const nextStatus: 'joined' | 'waitlist' =
        joinedCount >= board.maxParticipants ? 'waitlist' : 'joined';

      let rawGuestTokenToSet: string | null = null;
      let guestHashToStore: string | null = existingGuestHash;
      if (!authUser && !guestHashToStore) {
        rawGuestTokenToSet = randomBytes(32).toString('base64url');
        guestHashToStore = hashRallyGuestToken(rawGuestTokenToSet);
      }

      const [inserted] = await tx
        .insert(rallyParticipants)
        .values({
          boardId: board.id,
          userId: authUser ? authUser.id : null,
          guestTokenHash: authUser ? null : guestHashToStore,
          displayName,
          roleKey,
          status: nextStatus,
        })
        .returning({
          displayName: rallyParticipants.displayName,
          roleKey: rallyParticipants.roleKey,
          status: rallyParticipants.status,
        });

      return {
        ok: true,
        joined: true,
        participant: inserted,
        setGuestCookie: rawGuestTokenToSet,
        boardExpiresAt: new Date(board.expiresAt),
      };
    });

    if ('error' in txResult) {
      return NextResponse.json({ error: txResult.error }, { status: txResult.status });
    }

    const res = NextResponse.json({
      ok: true,
      joined: 'joined' in txResult ? txResult.joined : false,
      updated: 'updated' in txResult ? txResult.updated : false,
      left: 'left' in txResult ? txResult.left : false,
      participant: 'participant' in txResult ? txResult.participant : null,
    });

    if ('setGuestCookie' in txResult && txResult.setGuestCookie && txResult.boardExpiresAt) {
      res.headers.append(
        'Set-Cookie',
        buildGuestCookieValue(txResult.setGuestCookie, txResult.boardExpiresAt)
      );
    }
    return res;
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to update participation' }, { status: 500 });
  }
}
