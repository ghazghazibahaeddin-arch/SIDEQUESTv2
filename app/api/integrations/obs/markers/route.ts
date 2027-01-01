import { NextRequest, NextResponse } from 'next/server';
import { and, asc, desc, eq } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { obsConnections, obsSessionMarkers, obsStreamSessions } from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import {
  OBS_MARKER_CATEGORY_SET,
  cleanObsMarkerNote,
  cleanObsSceneName,
  findBridgeByBearer,
  isValidObsIdempotencyKey,
} from '@/src/lib/obs-bridge-auth.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';

export const dynamic = 'force-dynamic';

/**
 * GET /api/integrations/obs/markers?sessionId=<id>
 * Authenticated owner reads markers for their own OBS stream session(s).
 */
export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  try {
    const requestedSessionId = Number(req.nextUrl.searchParams.get('sessionId') || 0);
    const sessions = await db
      .select({
        id: obsStreamSessions.id,
        connectionId: obsStreamSessions.connectionId,
        startedAt: obsStreamSessions.startedAt,
        endedAt: obsStreamSessions.endedAt,
        durationSec: obsStreamSessions.durationSec,
        status: obsStreamSessions.status,
      })
      .from(obsStreamSessions)
      .where(eq(obsStreamSessions.userId, user.id))
      .orderBy(desc(obsStreamSessions.startedAt))
      .limit(15);

    const activeSessionId =
      Number.isSafeInteger(requestedSessionId) && requestedSessionId > 0
        ? requestedSessionId
        : sessions[0]?.id || 0;

    if (!activeSessionId) {
      return NextResponse.json({ sessions: [], selectedSessionId: null, markers: [] });
    }

    const ownsSession = sessions.some((s) => s.id === activeSessionId);
    if (!ownsSession) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    const markers = await db
      .select({
        id: obsSessionMarkers.id,
        sessionId: obsSessionMarkers.sessionId,
        offsetSeconds: obsSessionMarkers.offsetSeconds,
        category: obsSessionMarkers.category,
        note: obsSessionMarkers.note,
        sceneName: obsSessionMarkers.sceneName,
        createdAt: obsSessionMarkers.createdAt,
      })
      .from(obsSessionMarkers)
      .where(and(eq(obsSessionMarkers.sessionId, activeSessionId), eq(obsSessionMarkers.userId, user.id)))
      .orderBy(asc(obsSessionMarkers.offsetSeconds))
      .limit(200);

    return NextResponse.json({
      sessions,
      selectedSessionId: activeSessionId,
      markers,
    });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to load OBS markers' }, { status: 500 });
  }
}

/**
 * POST /api/integrations/obs/markers
 * Accepts either:
 * 1) OBS Bridge Bearer token (`sq_obs_...`) — strictly scoped to that connection's live session.
 * 2) Authenticated user session (web Moment Desk quick-mark button) — strictly scoped to owner's live session.
 * Always computes offsetSeconds from obs_stream_sessions.startedAt on the server.
 * Ignores any client-supplied userId, sessionId, or offsetSeconds.
 */
export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  try {
    const bridgeConn = await findBridgeByBearer(req);
    let conn = bridgeConn;
    let authSource: 'bridge' | 'web' = 'bridge';
    let webUserId: number | null = null;

    if (!conn) {
      const user = await verifyBearerUser(req);
      if (!user) {
        return NextResponse.json({ error: 'Valid OBS Bridge token or user session required' }, { status: 401 });
      }
      authSource = 'web';
      webUserId = user.id;
    }

    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const requestedSessionId = Number(body.sessionId || 0);
    const requestedConnectionId = Number(body.connectionId || 0);
    let explicitSession: typeof obsStreamSessions.$inferSelect | null = null;

    if (authSource === 'web' && webUserId !== null) {
      if (Number.isSafeInteger(requestedSessionId) && requestedSessionId > 0) {
        const [sess] = await db
          .select()
          .from(obsStreamSessions)
          .where(and(eq(obsStreamSessions.id, requestedSessionId), eq(obsStreamSessions.userId, webUserId)))
          .limit(1);
        if (!sess) {
          return NextResponse.json({ error: 'Selected OBS stream session not found' }, { status: 404 });
        }
        if (sess.status !== 'live') {
          return NextResponse.json(
            { error: 'Selected OBS stream session has already ended. Switch to an active live session.' },
            { status: 409 }
          );
        }
        if (
          Number.isSafeInteger(requestedConnectionId) &&
          requestedConnectionId > 0 &&
          sess.connectionId !== requestedConnectionId
        ) {
          return NextResponse.json(
            { error: 'Selected session does not belong to the specified OBS device.' },
            { status: 400 }
          );
        }
        explicitSession = sess;
        const [sessionConn] = await db
          .select()
          .from(obsConnections)
          .where(and(eq(obsConnections.id, sess.connectionId), eq(obsConnections.userId, webUserId)))
          .limit(1);
        if (!sessionConn) {
          return NextResponse.json({ error: 'OBS device for selected session not found' }, { status: 404 });
        }
        conn = sessionConn;
      } else if (Number.isSafeInteger(requestedConnectionId) && requestedConnectionId > 0) {
        const [targetConn] = await db
          .select()
          .from(obsConnections)
          .where(and(eq(obsConnections.id, requestedConnectionId), eq(obsConnections.userId, webUserId)))
          .limit(1);
        if (!targetConn) {
          return NextResponse.json({ error: 'Selected OBS Bridge device not found' }, { status: 404 });
        }
        conn = targetConn;
      } else {
        const [latestConn] = await db
          .select()
          .from(obsConnections)
          .where(and(eq(obsConnections.userId, webUserId), eq(obsConnections.status, 'connected')))
          .orderBy(desc(obsConnections.lastHeartbeatAt))
          .limit(1);
        if (!latestConn) {
          return NextResponse.json({ error: 'No connected OBS Bridge device found' }, { status: 409 });
        }
        conn = latestConn;
      }
    }

    if (!conn) {
      return NextResponse.json({ error: 'OBS connection unavailable' }, { status: 409 });
    }

    const rl = await checkEndpointRateLimit({
      operation: 'obs_markers_create',
      ip: extractClientIp(req),
      userId: conn.userId,
      deviceKey: `obs:${conn.id}`,
      maxRequests: 60,
      ipMaxRequests: 120,
      windowMs: 60_000,
      sensitivity: 'standard',
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded' },
        { status: 429, headers: rateLimitHeaders(rl) }
      );
    }

    const category = String(body.category || 'highlight');
    if (!OBS_MARKER_CATEGORY_SET.has(category)) {
      return NextResponse.json({ error: 'Unsupported marker category' }, { status: 400 });
    }

    const rawKey =
      typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim()
        : '';
    if (!isValidObsIdempotencyKey(rawKey)) {
      return NextResponse.json(
        { error: 'A valid client-generated idempotencyKey is required.' },
        { status: 400 }
      );
    }

    const session =
      explicitSession ||
      (
        await db
          .select()
          .from(obsStreamSessions)
          .where(
            and(
              eq(obsStreamSessions.connectionId, conn.id),
              eq(obsStreamSessions.userId, conn.userId),
              eq(obsStreamSessions.status, 'live')
            )
          )
          .orderBy(desc(obsStreamSessions.startedAt))
          .limit(1)
      )[0] ||
      null;

    if (!session) {
      return NextResponse.json({ error: 'No active OBS stream session' }, { status: 409 });
    }

    // Server-authoritative offset calculation; never trust client-provided offsetSeconds.
    const nowMs = Date.now();
    if (session.endedAt && nowMs > new Date(session.endedAt).getTime() + 5_000) {
      return NextResponse.json({ error: 'OBS stream session has already ended' }, { status: 409 });
    }
    const offsetSeconds = Math.max(0, Math.floor((nowMs - new Date(session.startedAt).getTime()) / 1000));
    const note = cleanObsMarkerNote(body.note);
    const sceneName = cleanObsSceneName(body.sceneName ?? conn.currentScene);

    // Idempotent insert: duplicate (connectionId, idempotencyKey) returns the existing marker without creating a second row.
    const inserted = await db
      .insert(obsSessionMarkers)
      .values({
        sessionId: session.id,
        connectionId: conn.id,
        userId: conn.userId,
        idempotencyKey: rawKey,
        offsetSeconds,
        category,
        note,
        sceneName,
      })
      .onConflictDoNothing({ target: [obsSessionMarkers.connectionId, obsSessionMarkers.idempotencyKey] })
      .returning({
        id: obsSessionMarkers.id,
        sessionId: obsSessionMarkers.sessionId,
        offsetSeconds: obsSessionMarkers.offsetSeconds,
        category: obsSessionMarkers.category,
        note: obsSessionMarkers.note,
        sceneName: obsSessionMarkers.sceneName,
        createdAt: obsSessionMarkers.createdAt,
      });

    if (inserted[0]) {
      return NextResponse.json({ ok: true, saved: true, deduplicated: false, marker: inserted[0] }, { status: 201 });
    }

    const [existing] = await db
      .select({
        id: obsSessionMarkers.id,
        sessionId: obsSessionMarkers.sessionId,
        offsetSeconds: obsSessionMarkers.offsetSeconds,
        category: obsSessionMarkers.category,
        note: obsSessionMarkers.note,
        sceneName: obsSessionMarkers.sceneName,
        createdAt: obsSessionMarkers.createdAt,
      })
      .from(obsSessionMarkers)
      .where(
        and(
          eq(obsSessionMarkers.connectionId, conn.id),
          eq(obsSessionMarkers.idempotencyKey, rawKey)
        )
      )
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: 'Failed to persist marker' }, { status: 500 });
    }
    return NextResponse.json({ ok: true, saved: true, deduplicated: true, marker: existing }, { status: 200 });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to save OBS marker' }, { status: 500 });
  }
}
