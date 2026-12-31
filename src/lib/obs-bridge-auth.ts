import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/src/db/index.ts';
import { obsConnections } from '@/src/db/schema.ts';
import { hashToken } from '@/src/lib/crypto-vault.ts';

export const OBS_MARKER_CATEGORIES = [
  'highlight',
  'funny',
  'bug',
  'question',
  'sponsor',
  'editor_note',
] as const;

export type ObsMarkerCategory = (typeof OBS_MARKER_CATEGORIES)[number];

export const OBS_MARKER_CATEGORY_SET = new Set<string>(OBS_MARKER_CATEGORIES);

const ALLOWED_VOD_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'twitch.tv',
  'www.twitch.tv',
  'm.twitch.tv',
  'clips.twitch.tv',
]);

export function cleanObsMarkerNote(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, 240);
}

export function cleanObsSceneName(value: unknown): string | null {
  const cleaned = String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || null;
}

export function isValidObsIdempotencyKey(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{16,80}$/.test(value);
}

export function createObsShareToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashObsShareToken(token: string): string | null {
  if (!/^[A-Za-z0-9_-]{32,80}$/.test(token)) return null;
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function safeHexEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Validates an optional VOD link strictly: HTTPS only, YouTube or Twitch hosts only.
 * Rejects javascript:, data:, http:, localhost, private IPs, and non-allowlisted domains.
 */
export function validateVodUrl(value: unknown): { ok: true; url: string | null } | { ok: false; error: string } {
  const raw = String(value ?? '').trim();
  if (!raw) return { ok: true, url: null };
  if (raw.length > 500) return { ok: false, error: 'VOD URL is too long' };
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: 'Invalid VOD URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'VOD URL must use HTTPS' };
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_VOD_HOSTS.has(host)) {
    return { ok: false, error: 'VOD URL must be on youtube.com, youtu.be, or twitch.tv' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'VOD URL must not contain credentials' };
  }
  return { ok: true, url: parsed.toString() };
}

export function formatMarkerOffset(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${m}:${String(sec).padStart(2, '0')}`;
}

export async function findBridgeByBearer(req: NextRequest) {
  const auth = req.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const rawToken = auth.slice('Bearer '.length).trim();
  if (!rawToken.startsWith('sq_obs_')) return null;
  const tokenHash = hashToken(rawToken);
  const [conn] = await db
    .select()
    .from(obsConnections)
    .where(eq(obsConnections.bridgeTokenHash, tokenHash))
    .limit(1);
  if (!conn || conn.status === 'disconnected') return null;
  return conn;
}
