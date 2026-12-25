import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { integrations, twitchEventSubEvents } from '@/src/db/schema.ts';
import { readCleanSecretEnv } from '@/src/lib/secrets.ts';
import { TWITCH_EVENTSUB_HEADERS, verifyTwitchEventSubRequest } from '@/src/lib/twitch-eventsub.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { and, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET() {
  const configured = Boolean(readCleanSecretEnv('TWITCH_EVENTSUB_SECRET'));
  return NextResponse.json({
    ok: true,
    eventsubConfigured: configured,
    supportedSubscriptions: ['stream.online', 'stream.offline', 'channel.update'],
    verificationMethod: 'HMAC-SHA256 + 10m replay window + message-id deduplication',
  });
}

export async function POST(req: NextRequest) {
  const secret = readCleanSecretEnv('TWITCH_EVENTSUB_SECRET');
  if (!secret) {
    return NextResponse.json(
      { error: 'TWITCH_EVENTSUB_SECRET is not configured on this server.' },
      { status: 503 }
    );
  }

  const rawBody = await req.text();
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
    return NextResponse.json({ ok: true, skipped: 'database_unconfigured' });
  }

  const subscription = (payload.subscription || {}) as Record<string, unknown>;
  const event = (payload.event || {}) as Record<string, unknown>;
  const subType = String(subscription.type || 'unknown');
  const broadcasterId = event.broadcaster_user_id ? String(event.broadcaster_user_id) : null;

  try {
    // Idempotency deduplication by Twitch message ID
    const [dup] = await db
      .select({ id: twitchEventSubEvents.id })
      .from(twitchEventSubEvents)
      .where(eq(twitchEventSubEvents.messageId, String(messageId)))
      .limit(1);
    if (dup) {
      return NextResponse.json({ ok: true, duplicate: true });
    }

    const insertedEvents = await db
      .insert(twitchEventSubEvents)
      .values({
        messageId: String(messageId),
        subscriptionType: subType,
        broadcasterUserId: broadcasterId,
        payload: {
          messageType,
          subscriptionStatus: subscription.status || null,
          title: typeof event.title === 'string' ? event.title.slice(0, 140) : null,
          categoryName: typeof event.category_name === 'string' ? event.category_name.slice(0, 80) : null,
        },
        status: messageType === 'revocation' ? 'revoked' : 'processed',
      })
      .onConflictDoNothing()
      .returning({ id: twitchEventSubEvents.id });
    if (insertedEvents.length === 0) {
      return NextResponse.json({ ok: true, duplicate: true });
    }

    if (broadcasterId) {
      const [intg] = await db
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
        await db
          .update(integrations)
          .set({ config: nextConfig, lastSyncAt: new Date() })
          .where(eq(integrations.id, intg.id));
      }
    }

    return NextResponse.json({ ok: true, subscriptionType: subType, messageType });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ ok: true, setupRequired: true });
    }
    logRouteError('Twitch EventSub POST failed', err);
    return NextResponse.json({ error: 'Failed to record EventSub event' }, { status: 500 });
  }
}
