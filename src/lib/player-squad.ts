import { createHash, randomBytes } from 'node:crypto';
import type { fivemHeartbeats, playerSquadInvites, servers } from '@/src/db/schema.ts';

export const SQUAD_HEARTBEAT_FRESH_MS = Number(process.env.FIVEM_HEARTBEAT_FRESH_MS || 180_000);
export const SQUAD_DEFAULT_EXPIRY_HOURS = 12;
export const SQUAD_MAX_EXPIRY_HOURS = 24;

export function createSquadToken(): string {
  // 256-bit random token; only the SHA-256 hash is stored in PostgreSQL.
  return randomBytes(32).toString('base64url');
}

export function hashSquadToken(token: string): string {
  if (!/^[A-Za-z0-9_-]{40,50}$/.test(token)) {
    throw new Error('Invalid squad token format');
  }
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function safeSquadTitle(value: unknown): string {
  const title = String(value ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (title.length < 2 || title.length > 80) {
    throw new Error('Squad title must be between 2 and 80 characters');
  }
  return title;
}

export function toPublicSquadDto(input: {
  invite: Pick<
    typeof playerSquadInvites.$inferSelect,
    'title' | 'expiresAt' | 'maxMembers' | 'closedAt'
  >;
  server: Pick<
    typeof servers.$inferSelect,
    'name' | 'slug' | 'region' | 'language' | 'framework' | 'cfxCode' | 'discordUrl'
  >;
  memberCount: number;
  latestHeartbeat?: Pick<
    typeof fivemHeartbeats.$inferSelect,
    'receivedAt' | 'status' | 'playerCount' | 'errorMessage'
  > | null;
  publicIssues?: Array<{
    referenceCode: string;
    title: string;
    status: string;
    priority: string;
  }>;
  now?: number;
}) {
  const now = input.now ?? Date.now();
  const hb = input.latestHeartbeat || null;
  const ageSeconds = hb
    ? Math.max(0, Math.floor((now - new Date(hb.receivedAt).getTime()) / 1000))
    : null;
  const fresh = ageSeconds !== null && ageSeconds <= Math.floor(SQUAD_HEARTBEAT_FRESH_MS / 1000);
  const expired = Boolean(input.invite.closedAt) || new Date(input.invite.expiresAt).getTime() <= now;

  let safeDiscordUrl: string | null = null;
  if (input.server.discordUrl) {
    try {
      const u = new URL(input.server.discordUrl);
      if (u.protocol === 'https:' && (u.hostname === 'discord.gg' || u.hostname.endsWith('.discord.com') || u.hostname === 'discord.com')) {
        safeDiscordUrl = u.toString();
      }
    } catch {
      safeDiscordUrl = null;
    }
  }

  return {
    title: input.invite.title,
    expiresAt: new Date(input.invite.expiresAt).toISOString(),
    expired,
    memberCount: input.memberCount,
    maxMembers: input.invite.maxMembers,
    seatsRemaining: Math.max(0, input.invite.maxMembers - input.memberCount),
    joinLabel: 'Joined the squad',
    server: {
      name: input.server.name,
      slug: input.server.slug,
      region: input.server.region,
      language: input.server.language,
      framework: input.server.framework,
      publicStatusUrl: `/status/${input.server.slug}`,
      cfxCode: input.server.cfxCode || null,
      discordUrl: safeDiscordUrl,
    },
    runtime: {
      state: !hb ? 'UNKNOWN' : !fresh ? 'STALE' : hb.status === 'error' || hb.errorMessage ? 'DEGRADED' : 'RECENT_HEARTBEAT',
      lastHeartbeatAt: hb ? new Date(hb.receivedAt).toISOString() : null,
      ageSeconds,
      playerCountAtLastHeartbeat: fresh ? (hb?.playerCount ?? null) : null,
    },
    publicIssues: (input.publicIssues || []).slice(0, 3),
  };
}
