import crypto from 'node:crypto';

export const TWITCH_EVENTSUB_HEADERS = {
  messageId: 'twitch-eventsub-message-id',
  timestamp: 'twitch-eventsub-message-timestamp',
  signature: 'twitch-eventsub-message-signature',
  messageType: 'twitch-eventsub-message-type',
} as const;

export const MAX_EVENTSUB_AGE_MS = 10 * 60 * 1000;

export function computeTwitchEventSubSignature(params: {
  secret: string;
  messageId: string;
  timestamp: string;
  rawBody: string;
}): string {
  const hmac = crypto.createHmac('sha256', params.secret);
  hmac.update(params.messageId + params.timestamp + params.rawBody, 'utf8');
  return `sha256=${hmac.digest('hex')}`;
}

export function verifyTwitchEventSubRequest(params: {
  secret: string;
  messageId: string | null;
  timestamp: string | null;
  signature: string | null;
  rawBody: string;
  nowMs?: number;
}): { ok: boolean; reason?: string } {
  const { secret, messageId, timestamp, signature, rawBody } = params;
  if (!secret) {
    return { ok: false, reason: 'TWITCH_EVENTSUB_SECRET is not configured.' };
  }
  if (!messageId || !timestamp || !signature) {
    return { ok: false, reason: 'Missing required Twitch EventSub signature headers.' };
  }
  const tsMs = Date.parse(timestamp);
  if (!Number.isFinite(tsMs)) {
    return { ok: false, reason: 'Invalid EventSub timestamp header.' };
  }
  const now = params.nowMs ?? Date.now();
  if (Math.abs(now - tsMs) > MAX_EVENTSUB_AGE_MS) {
    return { ok: false, reason: 'EventSub message timestamp exceeded replay window (10m).' };
  }
  const expected = computeTwitchEventSubSignature({ secret, messageId, timestamp, rawBody });
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'EventSub HMAC-SHA256 signature mismatch.' };
  }
  return { ok: true };
}
