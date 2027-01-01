import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { integrations, twitchEventSubEvents } from '@/src/db/schema.ts';
import { readCleanSecretEnv } from '@/src/lib/secrets.ts';
import { TWITCH_EVENTSUB_HEADERS, verifyTwitchEventSubRequest } from '@/src/lib/twitch-eventsub.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import {
  readBoundedRawBody,
  resolveRequestId,
  SecurityError,
  securityErrorResponse,
} from '@/src/lib/security/index.ts';
import crypto from 'node:crypto';
import { and, eq, lt, or } from 'drizzle-orm';

export const dynamic = 'force-dynamic';
const MAX_EVENTSUB_BYTES = 512_000;
const EVENTSUB_LEASE_MS = 2 * 60_000;

export async function GET() {
  const configured = Boolean(readCleanSecretEnv('TWITCH_EVENTSUB_SECRET'));
  let lastEventReceivedAt: string | null = null;
  let verifiedEventsCount = 0;
  let subscriptionsObserved: string[] = [];
  if (isDatabaseConfigured()) {
    try {
      const rows = await db
        .select({
          receivedAt: twitchEventSubEvents.receivedAt,
          subscriptionType: twitchEventSubEvents.subscriptionType,
        })
        .from(twitchEventSubEvents)
        .limit(100);
      verifiedEventsCount = rows.length;
      if (rows.length > 0) {
        const sorted = [...rows].sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
        lastEventReceivedAt = sorted[0].receivedAt.toISOString();
        subscriptionsObserved = Array.from(new Set(rows.map((r) => r.subscriptionType)));
      }
    } catch (err) {
      if (classifyDatabaseSetupError(err) !== 'schema_missing') {
        logRouteError('Twitch EventSub status query failed', err);
      }
    }
  }
  const eventsubState = !configured
    ? 'not_configured'
    : verifiedEventsCount > 0
      ? 'delivery_verified'
      : 'secret_configured';
  return NextResponse.json({
    ok: true,
    eventsubConfigured: configured,
    eventsubState,
    endpointVerified: verifiedEventsCount > 0,
    lastEventReceivedAt,
    verifiedEventsCount,
    subscriptionsObserved,
    supportedSubscriptions: ['stream.online', 'stream.offline', 'channel.update'],
    verificationMethod: 'HMAC-SHA256 + 10m replay window + message-id deduplication + atomic lease',
  });
}

export async function POST(req: NextRequest) {
  const requestId = resolveRequestId(req);
  const secret = readCleanSecretEnv('TWITCH_EVENTSUB_SECRET');
  if (!secret) {
    return NextResponse.json(
      { error: 'TWITCH_EVENTSUB_SECRET is not configured on this server.' },
      { status: 503 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await readBoundedRawBody(req, MAX_EVENTSUB_BYTES, requestId);
  } catch (err) {
    if (err instanceof SecurityError) return securityErrorResponse(err, requestId);
    return NextResponse.json({ error: 'Unable to read request body.' }, { status: 400 });
  }
  const messageId = req.headers.get(TWITCH_EVENTSUB_HEADERS.messageId);
  const timestamp = req.headers.get(TWITCH_EVENTSUB_HEADERS.timestamp);
  const signature = req.headers.get(TWITCH_EVENTSUB_HEADERS.signature);
  const messageType = req.headers.get(TWITCH_EVENTSUB_HEADERS.messageType) || 'notification';

  const check = verifyTwitchEventSubRequest({ secret, messageId, timestamp, signature, rawBody });
  if (!check.ok) {
    return NextResponse.json({ error: check.reason || 'Invalid EventSub signature' }, { status: 403 });
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  // 1. Challenge verification handshake
  if (messageType === 'webhook_callback_verification') {
    const challenge = typeof payload.challenge === 'string' ? payload.challenge : '';
    if (!challenge) {
      return NextResponse.json({ error: 'Missing challenge value' }, { status: 400 });
    }
    return new NextResponse(challenge, {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  }

  const subscription = (payload.subscription || {}) as Record<string, unknown>;
  const condition = (subscription.condition && typeof subscription.condition === 'object'
    ? subscription.condition
    : {}) as Record<string, unknown>;
  const event = (payload.event || {}) as Record<string, unknown>;
  const subType = String(subscription.type || 'unknown');
  const rawBroadcasterId = event.broadcaster_user_id ?? condition.broadcaster_user_id ?? null;
  const broadcasterId = rawBroadcasterId ? String(rawBroadcasterId) : null;
  const cleanMsgId = String(messageId);
  const leaseOwner = `eventsub-${crypto.randomUUID()}`;
  const leaseExpiresAt = new Date(Date.now() + EVENTSUB_LEASE_MS);
  let claimedEventId: number | null = null;
  let claimedGeneration = 1;

  try {
    // 1. Insert as 'received' with initial lease_owner, lease_generation=1, lease_expires_at
    const insertedEvents = await db
      .insert(twitchEventSubEvents)
      .values({
        messageId: cleanMsgId,
        subscriptionType: subType,
        broadcasterUserId: broadcasterId,
        payload: {
          messageType,
          subscriptionStatus: subscription.status || null,
          title: typeof event.title === 'string' ? event.title.slice(0, 140) : null,
          categoryName: typeof event.category_name === 'string' ? event.category_name.slice(0, 80) : null,
        },
        status: 'received',
        leaseOwner,
        leaseGeneration: 1,
        leaseExpiresAt,
      })
      .onConflictDoNothing()
      .returning({
        id: twitchEventSubEvents.id,
        leaseGeneration: twitchEventSubEvents.leaseGeneration,
      });

    if (insertedEvents[0]) {
      claimedEventId = insertedEvents[0].id;
      claimedGeneration = insertedEvents[0].leaseGeneration;
    } else {
      const [existing] = await db
        .select({
          id: twitchEventSubEvents.id,
          status: twitchEventSubEvents.status,
          receivedAt: twitchEventSubEvents.receivedAt,
          leaseGeneration: twitchEventSubEvents.leaseGeneration,
          leaseExpiresAt: twitchEventSubEvents.leaseExpiresAt,
        })
        .from(twitchEventSubEvents)
        .where(eq(twitchEventSubEvents.messageId, cleanMsgId))
        .limit(1);
      if (!existing || existing.status === 'processed' || existing.status === 'revoked') {
        return NextResponse.json({ ok: true, duplicate: true });
      }
      const now = new Date();
      const staleCutoff = new Date(now.getTime() - 5 * 60_000);
      const leaseExpired = !existing.leaseExpiresAt || new Date(existing.leaseExpiresAt).getTime() <= now.getTime();
      const canRetry =
        existing.status === 'failed' ||
        (existing.status === 'received' &&
          (leaseExpired || (existing.receivedAt && new Date(existing.receivedAt).getTime() < staleCutoff.getTime())));
      if (!canRetry) {
        return NextResponse.json({ ok: true, duplicate: true });
      }
      const nextGeneration = Number(existing.leaseGeneration || 1) + 1;
      const [reclaimed] = await db
        .update(twitchEventSubEvents)
        .set({
          status: 'received',
          receivedAt: now,
          leaseOwner,
          leaseGeneration: nextGeneration,
          leaseExpiresAt,
        })
        .where(
          and(
            eq(twitchEventSubEvents.id, existing.id),
            eq(twitchEventSubEvents.status, existing.status),
            eq(twitchEventSubEvents.leaseGeneration, existing.leaseGeneration),
            or(
              eq(twitchEventSubEvents.status, 'failed'),
              lt(twitchEventSubEvents.leaseExpiresAt, now)
            )
          )
        )
        .returning({
          id: twitchEventSubEvents.id,
          leaseGeneration: twitchEventSubEvents.leaseGeneration,
        });
      if (!reclaimed) {
        return NextResponse.json({ ok: true, duplicate: true });
      }
      claimedEventId = reclaimed.id;
      claimedGeneration = reclaimed.leaseGeneration;
    }

    // 2. Apply integration update & mark terminal status atomically inside transaction, fenced by leaseOwner + leaseGeneration
    const finalStatus = messageType === 'revocation' ? 'revoked' : 'processed';
    const committed = await db.transaction(async (tx) => {
      const [stillOwned] = await tx
        .update(twitchEventSubEvents)
        .set({ status: finalStatus, leaseOwner: null, leaseExpiresAt: null })
        .where(
          and(
            eq(twitchEventSubEvents.id, claimedEventId!),
            eq(twitchEventSubEvents.leaseOwner, leaseOwner),
            eq(twitchEventSubEvents.leaseGeneration, claimedGeneration)
          )
        )
        .returning({ id: twitchEventSubEvents.id });
      if (!stillOwned) return false;

      if (broadcasterId) {
        const [intg] = await tx
          .select()
          .from(integrations)
          .where(
            and(
              eq(integrations.provider, 'Twitch OAuth'),
              eq(integrations.providerAccountId, broadcasterId)
            )
          )
          .limit(1);

        if (intg) {
          const nextConfig: Record<string, string> = { ...(intg.config || {}) };
          if (subType === 'stream.online' && messageType === 'notification') {
            nextConfig.streamLive = 'true';
            nextConfig.lastEventSubAt = new Date().toISOString();
          } else if (subType === 'stream.offline' && messageType === 'notification') {
            nextConfig.streamLive = 'false';
            nextConfig.viewerCount = '0';
            nextConfig.lastEventSubAt = new Date().toISOString();
          } else if (subType === 'channel.update' && messageType === 'notification') {
            if (typeof event.title === 'string') nextConfig.streamTitle = event.title.slice(0, 140);
            if (typeof event.category_name === 'string') nextConfig.gameName = event.category_name.slice(0, 80);
            nextConfig.lastEventSubAt = new Date().toISOString();
          } else if (messageType === 'revocation') {
            nextConfig.eventsubRevoked = 'true';
          }
          await tx
            .update(integrations)
            .set({ config: nextConfig, lastSyncAt: new Date() })
            .where(eq(integrations.id, intg.id));
        }
      }
      return true;
    });

    if (!committed) {
      return NextResponse.json({ ok: true, duplicate: true, leaseSuperseded: true });
    }

    return NextResponse.json({ ok: true, subscriptionType: subType, messageType, status: finalStatus });
  } catch (err) {
    if (claimedEventId !== null) {
      await db
        .update(twitchEventSubEvents)
        .set({ status: 'failed', leaseOwner: null, leaseExpiresAt: null })
        .where(
          and(
            eq(twitchEventSubEvents.id, claimedEventId),
            eq(twitchEventSubEvents.leaseOwner, leaseOwner),
            eq(twitchEventSubEvents.leaseGeneration, claimedGeneration)
          )
        )
        .catch(() => {});
    }
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ error: 'Database schema setup required', setupRequired: true }, { status: 503 });
    }
    logRouteError('Twitch EventSub POST failed', err);
    return NextResponse.json({ error: 'Failed to record EventSub event' }, { status: 500 });
  }
}
