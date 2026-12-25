const crypto = require('node:crypto');

const ALLOWED_OPERATIONS = new Set([
  'health_check',
  'restart',
  'backup',
  'deploy',
  'rollback',
  'maintenance_notice',
]);

const DEFAULT_MAX_AGE_SEC = 300;

function computeSignature(secret, timestampSec, deliveryId, rawBody) {
  const digest = crypto
    .createHmac('sha256', String(secret || ''))
    .update(`${timestampSec}.${deliveryId}.${rawBody}`)
    .digest('hex');
  return `sha256=${digest}`;
}

function timingSafeEqualsHex(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

class DeliveryReplayCache {
  constructor(ttlMs = DEFAULT_MAX_AGE_SEC * 1000) {
    this.ttlMs = ttlMs;
    this.seen = new Map();
  }

  hasAndRecord(deliveryId, nowMs = Date.now()) {
    for (const [id, exp] of this.seen.entries()) {
      if (exp <= nowMs) this.seen.delete(id);
    }
    if (this.seen.has(deliveryId)) {
      return true;
    }
    this.seen.set(deliveryId, nowMs + this.ttlMs);
    return false;
  }
}

function verifyAgentRequest({ headers, rawBody, secret, replayCache, nowMs = Date.now() }) {
  if (!secret || String(secret).length < 32) {
    return { ok: false, status: 503, error: 'SIDEQUEST_AGENT_SECRET is not configured (>= 32 chars).' };
  }

  const signature = headers['x-sidequest-signature'];
  const timestampRaw = headers['x-sidequest-timestamp'];
  const deliveryId = headers['x-sidequest-delivery-id'];

  if (
    typeof signature !== 'string' ||
    typeof timestampRaw !== 'string' ||
    typeof deliveryId !== 'string' ||
    !signature.startsWith('sha256=') ||
    !deliveryId.trim()
  ) {
    return { ok: false, status: 401, error: 'Missing required SIDEQUEST HMAC signature headers.' };
  }

  const tsNum = Number(timestampRaw);
  const nowSec = Math.floor(nowMs / 1000);
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > DEFAULT_MAX_AGE_SEC) {
    return { ok: false, status: 401, error: 'Webhook timestamp expired or outside replay window.' };
  }

  const expected = computeSignature(secret, timestampRaw, deliveryId.trim(), rawBody);
  if (!timingSafeEqualsHex(signature, expected)) {
    return { ok: false, status: 401, error: 'Invalid webhook HMAC signature.' };
  }

  if (replayCache && replayCache.hasAndRecord(deliveryId.trim(), nowMs)) {
    return { ok: false, status: 409, error: 'Duplicate webhook delivery ID rejected.' };
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { ok: false, status: 400, error: 'Malformed JSON body.' };
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, status: 400, error: 'Payload must be a JSON object.' };
  }

  const operation = String(payload.operation || '').trim().toLowerCase();
  if (!ALLOWED_OPERATIONS.has(operation)) {
    return {
      ok: false,
      status: 400,
      error: `Disallowed operation "${operation}". Allowed: ${Array.from(ALLOWED_OPERATIONS).join(', ')}.`,
    };
  }

  return { ok: true, status: 200, operation, payload, deliveryId: deliveryId.trim() };
}

module.exports = {
  ALLOWED_OPERATIONS,
  DEFAULT_MAX_AGE_SEC,
  DeliveryReplayCache,
  computeSignature,
  verifyAgentRequest,
};
