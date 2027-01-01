import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { obsSessionShares, obsStreamSessions } from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import {
  createObsShareToken,
  hashObsShareToken,
  validateVodUrl,
} from '@/src/lib/obs-bridge-auth.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';

export const dynamic = 'force-dynamic';

const DEFAULT_SHARE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SHARE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const sessionId = Number(req.nextUrl.searchParams.get('sessionId') || 0);
  try {
    const conditions = [eq(obsSessionShares.ownerUserId, user.id)];
    if (Number.isSafeInteger(sessionId) && sessionId > 0) {
      conditions.push(eq(obsSessionShares.sessionId, sessionId));
    }
    const rows = await db
      .select({
        id: obsSessionShares.id,
        sessionId: obsSessionShares.sessionId,
        includeSceneNames: obsSessionShares.includeSceneNames,
        vodUrl: obsSessionShares.vodUrl,
        expiresAt: obsSessionShares.expiresAt,
        revokedAt: obsSessionShares.revokedAt,
        createdAt: obsSessionShares.createdAt,
      })
      .from(obsSessionShares)
      .where(and(...conditions))
      .orderBy(desc(obsSessionShares.createdAt))
      .limit(50);

    const nowMs = Date.now();
    const classified = rows.map((row) => {
      const status: 'active' | 'expired' | 'revoked' = row.revokedAt
        ? 'revoked'
        : new Date(row.expiresAt).getTime() <= nowMs
          ? 'expired'
          : 'active';
      return { ...row, status };
    });

    const activeShares = classified.filter((s) => s.status === 'active');
    const expiredShares = classified.filter((s) => s.status === 'expired');
    const revokedShares = classified.filter((s) => s.status === 'revoked');

    return NextResponse.json({
      shares: activeShares,
      activeShares,
      expiredShares,
      revokedShares,
    });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to list shares' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const rl = await checkEndpointRateLimit({
    operation: 'obs_shares_create',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 20,
    windowMs: 60 * 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429, headers: rateLimitHeaders(rl) });
  }

  const body = await parseJsonBody(req);
  if (!body) return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });

  const sessionId = Number(body.sessionId);
  if (!Number.isSafeInteger(sessionId) || sessionId <= 0) {
    return NextResponse.json({ error: 'Valid sessionId required' }, { status: 400 });
  }

  const vodCheck = validateVodUrl(body.vodUrl);
  if (!vodCheck.ok) {
    return NextResponse.json({ error: vodCheck.error }, { status: 400 });
  }

  try {
    const [session] = await db
      .select({ id: obsStreamSessions.id, userId: obsStreamSessions.userId })
      .from(obsStreamSessions)
      .where(and(eq(obsStreamSessions.id, sessionId), eq(obsStreamSessions.userId, user.id)))
      .limit(1);
    if (!session) {
      return NextResponse.json({ error: 'Stream session not found' }, { status: 404 });
    }

    const rawToken = createObsShareToken();
    const tokenHash = hashObsShareToken(rawToken);
    if (!tokenHash) {
      return NextResponse.json({ error: 'Failed to generate share token' }, { status: 500 });
    }
    const requestedDays = Number(body.expiryDays || 7);
    const ttlMs = Number.isFinite(requestedDays)
      ? Math.max(24 * 60 * 60 * 1000, Math.min(MAX_SHARE_TTL_MS, Math.round(requestedDays * 24 * 60 * 60 * 1000)))
      : DEFAULT_SHARE_TTL_MS;
    const expiresAt = new Date(Date.now() + ttlMs);

    const [created] = await db
      .insert(obsSessionShares)
      .values({
        sessionId: session.id,
        ownerUserId: user.id,
        tokenHash,
        includeSceneNames: body.includeSceneNames === true,
        vodUrl: vodCheck.url,
        expiresAt,
      })
      .returning({
        id: obsSessionShares.id,
        sessionId: obsSessionShares.sessionId,
        includeSceneNames: obsSessionShares.includeSceneNames,
        vodUrl: obsSessionShares.vodUrl,
        expiresAt: obsSessionShares.expiresAt,
        createdAt: obsSessionShares.createdAt,
      });

    // Return the raw share token ONCE; only its SHA-256 hash is stored in DB.
    const shareUrl = `${resolveRequestOrigin(req)}/s/obs/${rawToken}`;
    return NextResponse.json({ ok: true, share: created, shareUrl }, { status: 201 });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to create share link' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const shareId = Number(req.nextUrl.searchParams.get('id') || 0);
  if (!Number.isSafeInteger(shareId) || shareId <= 0) {
    return NextResponse.json({ error: 'Valid share id required' }, { status: 400 });
  }

  try {
    const [revoked] = await db
      .update(obsSessionShares)
      .set({ revokedAt: new Date() })
      .where(and(eq(obsSessionShares.id, shareId), eq(obsSessionShares.ownerUserId, user.id)))
      .returning({ id: obsSessionShares.id, revokedAt: obsSessionShares.revokedAt });
    if (!revoked) {
      return NextResponse.json({ error: 'Share link not found' }, { status: 404 });
    }
    return NextResponse.json({ ok: true, share: revoked });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to revoke share link' }, { status: 500 });
  }
}
