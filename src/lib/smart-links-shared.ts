export const SMART_LINK_TYPES = [
  'server',
  'creator',
  'community',
  'developer',
  'project',
  'campaign',
  'event',
  'resolution',
  'video',
  'clip',
  'discord',
  'twitch',
  'youtube',
  'github',
  'fivem_resource',
  'dev_bundle',
  'bio',
  'custom',
] as const;

export type SmartLinkType = (typeof SMART_LINK_TYPES)[number];

export const ALLOWED_INTERNAL_PREFIXES = [
  '/',
  '/server/',
  '/creator/',
  '/community/',
  '/developer/',
  '/project/',
  '/campaign/',
  '/campaigns/',
  '/event/',
  '/resolution/',
  '/video/',
  '/invite/',
  '/pass/',
  '/status/',
  '/resources/collection',
  '/developer-products',
  '/fivem-studio',
  '/billing',
  '/privacy',
  '/terms',
  '/integrations',
  '/links',
  '/distribution',
  '/growth',
] as const;

export const ALLOWED_EXTERNAL_HOSTS = [
  'discord.gg',
  'discord.com',
  'www.discord.com',
  'twitch.tv',
  'www.twitch.tv',
  'clips.twitch.tv',
  'youtube.com',
  'www.youtube.com',
  'youtu.be',
  'm.youtube.com',
  'github.com',
  'www.github.com',
  'cfx.re',
  'forum.cfx.re',
  'docs.fivem.net',
  'whop.com',
  'www.whop.com',
  'networkofgta.ai.studio',
] as const;

const FORBIDDEN_QUERY_PARAM_RE = /(token|secret|password|apikey|api_key|access_token|refresh_token|code|auth|session|jwt|bearer|whop_key|cookie)/i;

export function normalizeSlug(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 60);
}

export function validateSafeRedirectUrl(rawInput: string): {
  ok: boolean;
  url: string | null;
  kind: 'internal' | 'external' | null;
  reason?: string;
} {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed || trimmed.length > 500) {
    return { ok: false, url: null, kind: null, reason: 'URL is empty or exceeds 500 characters.' };
  }

  if (/^(javascript|data|vbscript|file|blob):/i.test(trimmed) || trimmed.startsWith('//')) {
    return { ok: false, url: null, kind: null, reason: 'Disallowed URL scheme or protocol-relative redirect.' };
  }

  if (trimmed.startsWith('/')) {
    if (trimmed.includes('\\') || trimmed.includes('\r') || trimmed.includes('\n')) {
      return { ok: false, url: null, kind: null, reason: 'Invalid characters in internal path.' };
    }
    const [pathOnly, queryOnly = ''] = trimmed.split('?');
    if (queryOnly) {
      const sp = new URLSearchParams(queryOnly);
      for (const k of sp.keys()) {
        if (FORBIDDEN_QUERY_PARAM_RE.test(k)) {
          return { ok: false, url: null, kind: null, reason: `Sensitive parameter "${k}" cannot be placed in a Smart Link.` };
        }
      }
    }
    if (!ALLOWED_INTERNAL_PREFIXES.some((p) => pathOnly === p || pathOnly.startsWith(p))) {
      return { ok: false, url: null, kind: null, reason: 'Internal path is not in the Safe Redirect allowlist.' };
    }
    return { ok: true, url: trimmed, kind: 'internal' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, url: null, kind: null, reason: 'Invalid URL syntax.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, url: null, kind: null, reason: 'External Smart Links must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, url: null, kind: null, reason: 'Credentials are not allowed inside redirect URLs.' };
  }
  for (const k of parsed.searchParams.keys()) {
    if (FORBIDDEN_QUERY_PARAM_RE.test(k)) {
      return { ok: false, url: null, kind: null, reason: `Sensitive parameter "${k}" cannot be placed in a Smart Link or QR code.` };
    }
  }
  const host = parsed.hostname.toLowerCase();
  const isAllowedHost = ALLOWED_EXTERNAL_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  if (!isAllowedHost) {
    return {
      ok: false,
      url: null,
      kind: null,
      reason: `Host "${host}" is not on the SIDEQUEST Safe Redirect allowlist (Discord, Twitch, YouTube, GitHub, Cfx.re, FiveM Docs, Whop).`,
    };
  }
  return { ok: true, url: parsed.toString(), kind: 'external' };
}

export function classifyDeviceClass(userAgent: string | null | undefined): 'mobile' | 'desktop' | 'bot' | 'unknown' {
  const ua = String(userAgent || '').toLowerCase();
  if (!ua) return 'unknown';
  if (/bot|crawler|spider|discordbot|twitterbot|facebookexternalhit|slackbot|whatsapp/i.test(ua)) return 'bot';
  if (/iphone|ipad|ipod|android|mobile/i.test(ua)) return 'mobile';
  if (/windows|macintosh|linux|cros/i.test(ua)) return 'desktop';
  return 'unknown';
}

export function extractReferrerHost(referer: string | null | undefined): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).hostname.toLowerCase().slice(0, 100);
  } catch {
    return null;
  }
}
