import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const RALLY_TEMPLATES = ['play', 'test', 'build', 'watch', 'help'] as const;
export type RallyTemplate = (typeof RALLY_TEMPLATES)[number];
export const RALLY_TEMPLATE_SET = new Set<string>(RALLY_TEMPLATES);

export const RALLY_MAX_ACTIVE_BOARDS_PER_OWNER = 3;
export const RALLY_MAX_PARTICIPANTS = 50;
export const RALLY_MAX_EXPIRY_DAYS = 14;
export const RALLY_GUEST_COOKIE_NAME = 'sq_rally_guest';

export function getRallyGuestCookieName(tokenHash: string): string {
  return `${RALLY_GUEST_COOKIE_NAME}_${tokenHash.slice(0, 12)}`;
}

export {
  resolveRallyRegistrationPhase,
  type RallyRegistrationPhase,
} from './rally-shared.ts';

export const RALLY_TEMPLATE_META: Record<
  RallyTemplate,
  {
    labelEn: string;
    labelAr: string;
    defaultActionLabel: string;
    defaultRoles: Array<{ key: string; label: string }>;
    ctaLabel: string;
    ctaHref: string;
  }
> = {
  play: {
    labelEn: 'Play Together',
    labelAr: 'اللعب معًا',
    defaultActionLabel: 'Join',
    defaultRoles: [
      { key: 'player', label: 'Player' },
      { key: 'squad_lead', label: 'Squad Lead' },
      { key: 'support', label: 'Support' },
    ],
    ctaLabel: 'Open Discover',
    ctaHref: '/?tab=discover',
  },
  test: {
    labelEn: 'Test a Fix',
    labelAr: 'اختبار إصلاح',
    defaultActionLabel: 'Join Test',
    defaultRoles: [
      { key: 'tester', label: 'Tester' },
      { key: 'reproducer', label: 'Reproducer' },
      { key: 'reviewer', label: 'Reviewer' },
    ],
    ctaLabel: 'Open FIXLOOP',
    ctaHref: '/?tab=fixloop',
  },
  build: {
    labelEn: 'Review a Build',
    labelAr: 'مراجعة بناء / أصل',
    defaultActionLabel: 'Join Review',
    defaultRoles: [
      { key: 'reviewer', label: 'Reviewer' },
      { key: 'qa_tester', label: 'QA Tester' },
      { key: 'helper', label: 'Helper' },
    ],
    ctaLabel: 'Open Studios',
    ctaHref: '/?tab=creators',
  },
  watch: {
    labelEn: 'Watch Together',
    labelAr: 'المشاهدة معًا',
    defaultActionLabel: 'Join Watch',
    defaultRoles: [
      { key: 'viewer', label: 'Viewer' },
      { key: 'moderator', label: 'Moderator' },
      { key: 'editor', label: 'Editor' },
    ],
    ctaLabel: 'Open Creator Studio',
    ctaHref: '/?tab=creators',
  },
  help: {
    labelEn: 'Ask for Help',
    labelAr: 'طلب مساعدة',
    defaultActionLabel: 'Offer Help',
    defaultRoles: [
      { key: 'helper', label: 'Helper' },
      { key: 'reviewer', label: 'Reviewer' },
      { key: 'tester', label: 'Tester' },
    ],
    ctaLabel: 'Open Messages',
    ctaHref: '/?tab=messages',
  },
};

export const ALL_ALLOWED_RALLY_ROLES = new Set([
  'player',
  'squad_lead',
  'support',
  'tester',
  'reproducer',
  'reviewer',
  'qa_tester',
  'viewer',
  'moderator',
  'editor',
  'helper',
]);

export type RallyContext =
  | { template: 'play'; game?: string; serverSlug?: string; region?: string; voiceRequired?: boolean; roles?: string[] }
  | { template: 'test'; issueRef?: string; resourceName?: string; expectedResult?: string; steps?: string[]; roles?: string[] }
  | { template: 'build'; projectPublicUrl?: string; reviewFocus?: string[]; roles?: string[] }
  | { template: 'watch'; streamUrl?: string; platform?: 'twitch' | 'youtube' | 'other'; roles?: string[] }
  | { template: 'help'; topic?: string; errorSummary?: string; helpType?: string; roles?: string[] };

export function cleanText(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, max);
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function createRallyToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashRallyToken(token: string): string | null {
  if (!/^[A-Za-z0-9_-]{32,80}$/.test(token)) return null;
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function hashRallyGuestToken(token: string): string | null {
  if (!/^[A-Za-z0-9_-]{32,80}$/.test(token)) return null;
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function timingSafeHexMatch(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function isSafeExternalHttpsUrl(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  if (!raw || raw.length > 400) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^169\.254\./.test(host)
  ) {
    return null;
  }
  return parsed.toString();
}

export function sanitizeRolesInput(template: RallyTemplate, raw: unknown): string[] {
  const defaults = RALLY_TEMPLATE_META[template].defaultRoles.map((r) => r.key);
  if (!Array.isArray(raw) || raw.length === 0) return defaults;
  const cleaned = Array.from(
    new Set(
      raw
        .map((r) => String(r ?? '').trim().toLowerCase().replace(/[^a-z0-9_]/g, ''))
        .filter((r) => ALL_ALLOWED_RALLY_ROLES.has(r))
    )
  ).slice(0, 8);
  return cleaned.length > 0 ? cleaned : defaults;
}

export function validateRallyContext(
  template: RallyTemplate,
  raw: unknown
): { ok: true; context: RallyContext } | { ok: false; error: string } {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  if (input.template !== undefined && input.template !== template) {
    return { ok: false, error: 'Context template does not match rally template' };
  }

  // Reject keys that could smuggle secrets or internal tokens.
  const forbiddenKeys = ['token', 'accessToken', 'discordToken', 'githubToken', 'password', 'secret', 'ip', 'ipAddress'];
  for (const key of Object.keys(input)) {
    if (forbiddenKeys.includes(key)) {
      return { ok: false, error: `Forbidden context field: ${key}` };
    }
  }

  const roles = sanitizeRolesInput(template, input.roles);

  switch (template) {
    case 'play': {
      const serverSlug = input.serverSlug ? cleanText(input.serverSlug, 60).replace(/[^a-zA-Z0-9_-]/g, '') : undefined;
      return {
        ok: true,
        context: {
          template: 'play',
          ...(input.game ? { game: cleanText(input.game, 60) } : {}),
          ...(serverSlug ? { serverSlug } : {}),
          ...(input.region ? { region: cleanText(input.region, 24) } : {}),
          ...(typeof input.voiceRequired === 'boolean' ? { voiceRequired: input.voiceRequired } : {}),
          roles,
        },
      };
    }
    case 'test': {
      const issueRef = input.issueRef ? cleanText(input.issueRef, 40).replace(/[^a-zA-Z0-9_-]/g, '') : undefined;
      const steps = Array.isArray(input.steps)
        ? input.steps.map((s) => cleanText(s, 140)).filter(Boolean).slice(0, 8)
        : undefined;
      return {
        ok: true,
        context: {
          template: 'test',
          ...(issueRef ? { issueRef } : {}),
          ...(input.resourceName ? { resourceName: cleanText(input.resourceName, 80) } : {}),
          ...(input.expectedResult ? { expectedResult: cleanText(input.expectedResult, 240) } : {}),
          ...(steps && steps.length ? { steps } : {}),
          roles,
        },
      };
    }
    case 'build': {
      let projectPublicUrl: string | undefined;
      if (input.projectPublicUrl !== undefined && String(input.projectPublicUrl).trim() !== '') {
        const safe = isSafeExternalHttpsUrl(input.projectPublicUrl);
        if (!safe) return { ok: false, error: 'projectPublicUrl must be a valid public HTTPS URL' };
        projectPublicUrl = safe;
      }
      const reviewFocus = Array.isArray(input.reviewFocus)
        ? input.reviewFocus.map((s) => cleanText(s, 80)).filter(Boolean).slice(0, 8)
        : undefined;
      return {
        ok: true,
        context: {
          template: 'build',
          ...(projectPublicUrl ? { projectPublicUrl } : {}),
          ...(reviewFocus && reviewFocus.length ? { reviewFocus } : {}),
          roles,
        },
      };
    }
    case 'watch': {
      let streamUrl: string | undefined;
      if (input.streamUrl !== undefined && String(input.streamUrl).trim() !== '') {
        const safe = isSafeExternalHttpsUrl(input.streamUrl);
        if (!safe) return { ok: false, error: 'streamUrl must be a valid public HTTPS URL' };
        streamUrl = safe;
      }
      const platform =
        input.platform === 'twitch' || input.platform === 'youtube' || input.platform === 'other'
          ? input.platform
          : undefined;
      return {
        ok: true,
        context: {
          template: 'watch',
          ...(streamUrl ? { streamUrl } : {}),
          ...(platform ? { platform } : {}),
          roles,
        },
      };
    }
    case 'help': {
      return {
        ok: true,
        context: {
          template: 'help',
          ...(input.topic ? { topic: cleanText(input.topic, 80) } : {}),
          ...(input.errorSummary ? { errorSummary: cleanText(input.errorSummary, 240) } : {}),
          ...(input.helpType ? { helpType: cleanText(input.helpType, 40) } : {}),
          roles,
        },
      };
    }
  }
}

export function getAllowedRolesFromContext(template: RallyTemplate, context: unknown): string[] {
  if (context && typeof context === 'object' && Array.isArray((context as Record<string, unknown>).roles)) {
    const valid = ((context as Record<string, unknown>).roles as unknown[])
      .map((r) => String(r))
      .filter((r) => ALL_ALLOWED_RALLY_ROLES.has(r));
    if (valid.length > 0) return valid;
  }
  return RALLY_TEMPLATE_META[template].defaultRoles.map((r) => r.key);
}
