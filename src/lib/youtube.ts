import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';
import { DEV_APP_URL, PRODUCTION_APP_URL, SHARED_APP_URL, resolveRequestOrigin } from './oauth.ts';
import { decryptSecret } from './crypto-vault.ts';
import { getSessionSigningSecret, readCleanSecretEnv, SecretConfigurationError } from './secrets.ts';
import type { YoutubeTranscriptCue } from '../types/platform.ts';

export const YOUTUBE_READONLY_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';

export const YOUTUBE_READONLY_AUTHORIZED_OPS = [
  'channels.list (own channel statistics & uploads playlist)',
  'playlistItems.list (own channel upload listing)',
  'videos.list (public video details & statistics)',
  'search.list (public YouTube catalog search)',
] as const;

export const YOUTUBE_READONLY_EXCLUDED_OPS = [
  'captions.download (requires youtube.force-ssl & explicit owner/editor permission — intentionally omitted; use creator-uploaded SRT/VTT)',
] as const;

export interface YoutubeOAuthState {
  userId: number;
  origin: string;
  redirectUri: string;
  exp: number;
  nonce: string;
}

function getYoutubeSigningKey(): string {
  return getSessionSigningSecret();
}

export function getYoutubeCredentials() {
  const clientId =
    readCleanSecretEnv('GOOGLE_YOUTUBE_CLIENT_ID') ||
    readCleanSecretEnv('YOUTUBE_CLIENT_ID');
  const clientSecret =
    readCleanSecretEnv('GOOGLE_YOUTUBE_CLIENT_SECRET') ||
    readCleanSecretEnv('YOUTUBE_CLIENT_SECRET');
  const redirectOverride =
    readCleanSecretEnv('GOOGLE_YOUTUBE_REDIRECT_URI') ||
    readCleanSecretEnv('YOUTUBE_REDIRECT_URI');
  const apiKey = readCleanSecretEnv('YOUTUBE_API_KEY');
  const missingEnvVars: string[] = [];
  if (!clientId) missingEnvVars.push('GOOGLE_YOUTUBE_CLIENT_ID');
  if (!clientSecret) missingEnvVars.push('GOOGLE_YOUTUBE_CLIENT_SECRET');

  return {
    clientId,
    clientSecret,
    redirectOverride,
    apiKey,
    oauthConfigured: Boolean(clientId && clientSecret),
    apiKeyConfigured: Boolean(apiKey),
    missingEnvVars,
    callbackUrls: {
      development: `${DEV_APP_URL}/auth/youtube/callback`,
      shared: `${SHARED_APP_URL}/auth/youtube/callback`,
      production: `${PRODUCTION_APP_URL}/auth/youtube/callback`,
    },
  };
}

export function resolveYoutubeRedirectUri(req: NextRequest): { origin: string; redirectUri: string } {
  const origin = resolveRequestOrigin(req);
  const { redirectOverride } = getYoutubeCredentials();
  if (redirectOverride && redirectOverride !== 'MY_APP_URL' && /^https?:\/\//i.test(redirectOverride)) {
    try {
      const parsed = new URL(redirectOverride);
      const isLocal =
        parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        parsed.hostname === '0.0.0.0' ||
        parsed.hostname === '[::1]';
      if (!isLocal && parsed.protocol === 'http:') {
        parsed.protocol = 'https:';
      }
      return { origin, redirectUri: parsed.toString() };
    } catch {
      // Fall through to canonical request origin callback
    }
  }
  return { origin, redirectUri: `${origin}/auth/youtube/callback` };
}

export function encodeYoutubeState(payload: YoutubeOAuthState): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getYoutubeSigningKey()).update(`yt:${body}`).digest('base64url');
  return `${body}.${sig}`;
}

export function decodeYoutubeState(token: string): YoutubeOAuthState | null {
  try {
    const [body, sig] = token.split('.');
    if (!body || !sig) return null;
    const expected = crypto.createHmac('sha256', getYoutubeSigningKey()).update(`yt:${body}`).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as YoutubeOAuthState;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch (err) {
    if (err instanceof SecretConfigurationError) {
      console.error('YouTube OAuth state verification failed due to missing SESSION_SECRET configuration.');
    }
    return null;
  }
}

export function buildYoutubeAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', YOUTUBE_READONLY_SCOPE);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', params.state);
  return url.toString();
}

export async function refreshYoutubeAccessToken(encryptedRefreshToken: string | null): Promise<{
  ok: boolean;
  accessToken?: string;
  expiresInSec?: number;
  error?: string;
}> {
  if (!encryptedRefreshToken) {
    return { ok: false, error: 'No Google refresh token is stored. Reconnect YouTube.' };
  }
  const creds = getYoutubeCredentials();
  if (!creds.oauthConfigured) {
    return { ok: false, error: 'Google YouTube OAuth client credentials are missing.' };
  }
  const refreshToken = decryptSecret(encryptedRefreshToken);
  if (!refreshToken) {
    return { ok: false, error: 'Stored refresh token is empty.' };
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    return {
      ok: false,
      error: String(json.error_description || json.error || `Token refresh failed (${res.status})`),
    };
  }
  return {
    ok: true,
    accessToken: String(json.access_token),
    expiresInSec: typeof json.expires_in === 'number' ? json.expires_in : 3600,
  };
}

export async function revokeGoogleToken(encryptedToken: string | null): Promise<void> {
  if (!encryptedToken) return;
  try {
    const token = decryptSecret(encryptedToken);
    if (!token) return;
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(6000),
      body: new URLSearchParams({ token }),
    });
  } catch {
    // Non-fatal: DB row will still be wiped on disconnect
  }
}

export async function fetchMyYoutubeChannel(accessToken: string) {
  const res = await fetch(
    'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,contentDetails&mine=true',
    { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8000) }
  );
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error?.message || `YouTube channels.list returned ${res.status}`);
  }
  const item = json?.items?.[0];
  if (!item) {
    throw new Error('No YouTube channel found on the authenticated Google account.');
  }
  return {
    channelId: String(item.id),
    channelTitle: String(item.snippet?.title || 'YouTube Channel'),
    channelCustomUrl: item.snippet?.customUrl ? String(item.snippet.customUrl) : null,
    thumbnailUrl: item.snippet?.thumbnails?.medium?.url || item.snippet?.thumbnails?.default?.url || null,
    subscriberCount: Number(item.statistics?.subscriberCount || 0),
    videoCount: Number(item.statistics?.videoCount || 0),
    uploadsPlaylistId: item.contentDetails?.relatedPlaylists?.uploads
      ? String(item.contentDetails.relatedPlaylists.uploads)
      : null,
  };
}

export interface YoutubeVideoSummary {
  videoId: string;
  title: string;
  description: string;
  publishedAt: string;
  thumbnailUrl: string;
  channelTitle: string;
  viewCount: number;
  likeCount: number;
  duration: string;
  watchUrl: string;
}

export async function fetchPlaylistVideos(params: {
  uploadsPlaylistId: string;
  accessToken?: string | null;
  apiKey?: string | null;
  maxResults?: number;
}): Promise<YoutubeVideoSummary[]> {
  const max = Math.min(20, Math.max(1, params.maxResults ?? 12));
  const listUrl = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
  listUrl.searchParams.set('part', 'snippet,contentDetails');
  listUrl.searchParams.set('playlistId', params.uploadsPlaylistId);
  listUrl.searchParams.set('maxResults', String(max));
  if (!params.accessToken && params.apiKey) {
    listUrl.searchParams.set('key', params.apiKey);
  }

  const listRes = await fetch(listUrl.toString(), {
    headers: params.accessToken ? { Authorization: `Bearer ${params.accessToken}` } : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const listJson = await listRes.json().catch(() => ({}));
  if (!listRes.ok) {
    throw new Error(listJson?.error?.message || `YouTube playlistItems.list returned ${listRes.status}`);
  }

  const items = Array.isArray(listJson.items) ? listJson.items : [];
  const videoIds = items
    .map((it: { contentDetails?: { videoId?: string } }) => it.contentDetails?.videoId)
    .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0);

  if (videoIds.length === 0) return [];

  const videosUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
  videosUrl.searchParams.set('part', 'snippet,statistics,contentDetails');
  videosUrl.searchParams.set('id', videoIds.join(','));
  if (!params.accessToken && params.apiKey) {
    videosUrl.searchParams.set('key', params.apiKey);
  }

  const videosRes = await fetch(videosUrl.toString(), {
    headers: params.accessToken ? { Authorization: `Bearer ${params.accessToken}` } : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const videosJson = await videosRes.json().catch(() => ({}));
  if (!videosRes.ok) {
    throw new Error(videosJson?.error?.message || `YouTube videos.list returned ${videosRes.status}`);
  }

  const rawVideos = Array.isArray(videosJson.items) ? videosJson.items : [];
  return rawVideos.map((v: Record<string, unknown>) => {
    const snippet = (v.snippet || {}) as Record<string, unknown>;
    const thumbs = (snippet.thumbnails || {}) as Record<string, { url?: string }>;
    const stats = (v.statistics || {}) as Record<string, unknown>;
    const contentDetails = (v.contentDetails || {}) as Record<string, unknown>;
    const vid = String(v.id || '');
    return {
      videoId: vid,
      title: String(snippet.title || 'Untitled Video'),
      description: String(snippet.description || '').slice(0, 260),
      publishedAt: String(snippet.publishedAt || ''),
      thumbnailUrl: String(thumbs.medium?.url || thumbs.default?.url || ''),
      channelTitle: String(snippet.channelTitle || ''),
      viewCount: Number(stats.viewCount || 0),
      likeCount: Number(stats.likeCount || 0),
      duration: String(contentDetails.duration || ''),
      watchUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`,
    };
  });
}

export async function searchYoutubeCatalog(params: {
  query: string;
  accessToken?: string | null;
  apiKey?: string | null;
  maxResults?: number;
}) {
  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('type', 'video');
  url.searchParams.set('q', params.query.trim());
  url.searchParams.set('maxResults', String(Math.min(12, Math.max(1, params.maxResults ?? 8))));
  if (!params.accessToken && params.apiKey) {
    url.searchParams.set('key', params.apiKey);
  }
  const res = await fetch(url.toString(), {
    headers: params.accessToken ? { Authorization: `Bearer ${params.accessToken}` } : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error?.message || `YouTube search.list returned ${res.status}`);
  }
  const items = Array.isArray(json.items) ? json.items : [];
  return items.map((item: { id?: { videoId?: string }; snippet?: Record<string, unknown> }) => {
    const vid = String(item.id?.videoId || '');
    const snippet = item.snippet || {};
    const thumbs = (snippet.thumbnails || {}) as Record<string, { url?: string }>;
    return {
      videoId: vid,
      title: String(snippet.title || 'Video'),
      description: String(snippet.description || '').slice(0, 220),
      publishedAt: String(snippet.publishedAt || ''),
      thumbnailUrl: String(thumbs.medium?.url || thumbs.default?.url || ''),
      channelTitle: String(snippet.channelTitle || ''),
      watchUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`,
    };
  });
}

function parseTimestampToSeconds(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) {
    return Math.max(0, parts[0] * 3600 + parts[1] * 60 + parts[2]);
  }
  if (parts.length === 2) {
    return Math.max(0, parts[0] * 60 + parts[1]);
  }
  return 0;
}

export function formatMmSs(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

/**
 * Parses creator-supplied SRT or WebVTT (.vtt) captions into indexed timestamp cues.
 * Strictly deterministic; never invents or fabricates transcripts.
 */
export function parseCaptionsToCues(rawText: string): YoutubeTranscriptCue[] {
  const normalized = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!normalized) return [];

  const blocks = normalized
    .replace(/^WEBVTT[^\n]*\n+/i, '')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const cues: YoutubeTranscriptCue[] = [];
  const timeRegex = /(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->\s*(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}/;

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => timeRegex.test(l));
    if (timeIdx === -1) continue;

    const timeLine = lines[timeIdx];
    const [startRaw, endRaw] = timeLine.split('-->').map((s) => s.trim().split(/\s+/)[0]);
    const startSec = Math.floor(parseTimestampToSeconds(startRaw));
    const endSec = Math.max(startSec + 1, Math.ceil(parseTimestampToSeconds(endRaw)));
    const textLines = lines
      .slice(timeIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!textLines) continue;

    cues.push({
      index: cues.length + 1,
      startSec,
      endSec,
      timecode: formatMmSs(startSec),
      text: textLines.slice(0, 600),
    });
  }

  return cues;
}

export function extractYoutubeVideoId(input: string): string | null {
  const raw = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const u = new URL(raw);
    if (u.hostname.includes('youtu.be')) {
      const seg = u.pathname.replace(/^\/+/, '').split('/')[0];
      return /^[A-Za-z0-9_-]{11}$/.test(seg) ? seg : null;
    }
    const v = u.searchParams.get('v');
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
    const parts = u.pathname.split('/').filter(Boolean);
    const embedIdx = parts.findIndex((p) => p === 'embed' || p === 'shorts' || p === 'live');
    if (embedIdx !== -1 && parts[embedIdx + 1] && /^[A-Za-z0-9_-]{11}$/.test(parts[embedIdx + 1])) {
      return parts[embedIdx + 1];
    }
  } catch {
    return null;
  }
  return null;
}

export function searchTranscriptCues(
  transcripts: { videoId: string; videoTitle: string; cues: YoutubeTranscriptCue[] }[],
  query: string
) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const matches: {
    videoId: string;
    videoTitle: string;
    timecode: string;
    startSec: number;
    text: string;
    watchUrl: string;
  }[] = [];

  for (const t of transcripts) {
    for (const cue of t.cues) {
      if (cue.text.toLowerCase().includes(q)) {
        matches.push({
          videoId: t.videoId,
          videoTitle: t.videoTitle,
          timecode: cue.timecode,
          startSec: cue.startSec,
          text: cue.text,
          watchUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(t.videoId)}&t=${cue.startSec}s`,
        });
      }
    }
  }
  return matches.slice(0, 60);
}
