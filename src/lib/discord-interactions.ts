import crypto from 'node:crypto';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const MAX_TIMESTAMP_SKEW_SEC = 5 * 60;

/**
 * Verifies Discord HTTP Interactions Ed25519 signature using native Node.js crypto.
 * Validates raw hex public key (32 bytes / 64 hex chars), signature (64 bytes / 128 hex chars),
 * and unix-second timestamp freshness window (+/- 5 minutes) to resist replay attacks.
 */
export function verifyDiscordInteractionSignature(params: {
  publicKeyHex: string;
  signatureHex: string | null | undefined;
  timestamp: string | null | undefined;
  rawBody: string;
  nowMs?: number;
}): { ok: boolean; reason?: string } {
  const pubHex = String(params.publicKeyHex || '').trim();
  const sigHex = String(params.signatureHex || '').trim();
  const ts = String(params.timestamp || '').trim();

  if (!/^[0-9a-fA-F]{64}$/.test(pubHex)) {
    return { ok: false, reason: 'Server DISCORD_PUBLIC_KEY is not a valid 32-byte hex key.' };
  }
  if (!sigHex || !ts) {
    return { ok: false, reason: 'Missing X-Signature-Ed25519 or X-Signature-Timestamp header.' };
  }
  if (!/^[0-9a-fA-F]{128}$/.test(sigHex)) {
    return { ok: false, reason: 'Malformed Ed25519 signature header.' };
  }
  if (!/^\d{9,12}$/.test(ts)) {
    return { ok: false, reason: 'Malformed Discord signature timestamp.' };
  }

  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const tsSec = Number(ts);
  if (!Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > MAX_TIMESTAMP_SKEW_SEC) {
    return { ok: false, reason: 'Stale Discord interaction timestamp.' };
  }

  try {
    const spkiDer = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(pubHex, 'hex')]);
    const keyObj = crypto.createPublicKey({ key: spkiDer, format: 'der', type: 'spki' });
    const message = Buffer.concat([Buffer.from(ts, 'utf8'), Buffer.from(params.rawBody, 'utf8')]);
    const signature = Buffer.from(sigHex, 'hex');
    const valid = crypto.verify(null, message, keyObj, signature);
    return valid ? { ok: true } : { ok: false, reason: 'Invalid Discord Ed25519 signature.' };
  } catch {
    return { ok: false, reason: 'Failed to verify Discord Ed25519 signature.' };
  }
}

/**
 * Checks whether a Discord interaction member permissions bitfield grants
 * ADMINISTRATOR (0x8) or MANAGE_GUILD (0x20).
 */
export function hasDiscordGuildManagerPermission(permissions: string | number | null | undefined): boolean {
  if (permissions === null || permissions === undefined || permissions === '') return false;
  try {
    const bits = BigInt(String(permissions).trim());
    const ADMIN = BigInt(0x8);
    const MANAGE_GUILD = BigInt(0x20);
    return (bits & ADMIN) === ADMIN || (bits & MANAGE_GUILD) === MANAGE_GUILD;
  } catch {
    return false;
  }
}
