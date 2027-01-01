export const HEARTBEAT_FRESH_MS = Number(process.env.FIVEM_HEARTBEAT_FRESH_MS || 180_000);

/**
 * Single source of truth for statuses excluded from "open public issues"
 * across Community Trust Board API, SSR page, and Discord /sq board & /sq fixloop.
 */
export const PUBLIC_OPEN_ISSUE_EXCLUDED_STATUSES = ['Resolved', 'Duplicate', "Won't Fix"] as const;

export interface CommunityBoardConfigLike {
  visibility?: string | null;
  isDemoData?: boolean | null;
  discordConfig?: Record<string, unknown> | null;
}

/**
 * Canonical community-to-FXServer link resolver.
 * Never falls back to an owner's first server. Reads canonical `linkedServerId`
 * and rejects non-positive/non-integer values; legacy `serverId` is only read
 * when `linkedServerId` is explicitly undefined (migration compatibility).
 */
export function resolveCommunityLinkedServerId(
  discordConfig: Record<string, unknown> | null | undefined
): number | null {
  if (!discordConfig || typeof discordConfig !== 'object') return null;
  const hasCanonical = Object.prototype.hasOwnProperty.call(discordConfig, 'linkedServerId');
  const raw = hasCanonical ? discordConfig.linkedServerId : discordConfig.serverId;
  if (raw === null || raw === undefined || raw === '') return null;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
  return parsed;
}

/**
 * Strict gate for public Community Trust Board exposure (API, SSR, and Discord /sq board).
 * Explicitly requires `boardEnabled === true`, public visibility, and non-demo record.
 */
export function isCommunityBoardPubliclyAccessible(community: CommunityBoardConfigLike | null | undefined): boolean {
  if (!community) return false;
  if (community.visibility !== 'public') return false;
  if (community.isDemoData === true) return false;
  const cfg = community.discordConfig;
  if (!cfg || typeof cfg !== 'object') return false;
  return cfg.boardEnabled === true;
}

export interface PublicServerState {
  state: 'ONLINE' | 'DEGRADED' | 'STALE' | 'UNKNOWN';
  label: string;
  ageSeconds: number | null;
}

export function resolvePublicServerState(
  latest: {
    receivedAt: Date | string;
    status: string;
    errorMessage: string | null;
    metadata?: Record<string, unknown> | null;
  } | null,
  now = Date.now()
): PublicServerState {
  if (!latest) {
    return { state: 'UNKNOWN', label: 'No heartbeat received', ageSeconds: null };
  }
  // Never let an owner diagnostic ping masquerade as a real FXServer heartbeat.
  if (
    latest.metadata &&
    (latest.metadata.authSource === 'owner_diagnostic' || latest.metadata.source === 'owner_diagnostic')
  ) {
    return { state: 'UNKNOWN', label: 'No FXServer heartbeat received', ageSeconds: null };
  }
  const ageMs = now - new Date(latest.receivedAt).getTime();
  const ageSeconds = Math.max(0, Math.floor(ageMs / 1000));
  if (ageMs > HEARTBEAT_FRESH_MS) {
    const mins = Math.max(1, Math.floor(ageSeconds / 60));
    return {
      state: 'STALE',
      label: `Last heartbeat ${ageSeconds}s (${mins}m) ago`,
      ageSeconds,
    };
  }
  if (latest.status === 'error' || latest.errorMessage) {
    return {
      state: 'DEGRADED',
      label: 'Latest heartbeat reported an error',
      ageSeconds,
    };
  }
  return {
    state: 'ONLINE',
    label: 'Recent FXServer heartbeat received',
    ageSeconds,
  };
}

export function sanitizeDiscordInviteUrl(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    if (
      u.protocol === 'https:' &&
      (host === 'discord.gg' || host === 'discord.com' || host === 'www.discord.com')
    ) {
      return u.toString();
    }
  } catch {
    return null;
  }
  return null;
}

