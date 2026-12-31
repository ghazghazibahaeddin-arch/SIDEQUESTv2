import { NextRequest } from 'next/server';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '../db/index.ts';
import { users, auditLogs, eventsLog } from '../db/schema.ts';
import { decodeSessionCookie } from './oauth.ts';
import { logRouteError } from './safe-log.ts';
import { createSupabaseServerClient, verifySupabaseAccessToken } from './supabase/server.ts';
import crypto from 'node:crypto';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { writeDurableAuditLog } from './security/audit.ts';

export type DbUser = typeof users.$inferSelect;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function slugifyHandle(input: string, uid: string): string {
  const base =
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '')
      .slice(0, 14) || 'player';
  const uidHash = crypto.createHash('sha256').update(uid).digest('hex').slice(0, 6);
  return `${base}_${uidHash}`;
}

export async function generateUniqueIssueRef(): Promise<string> {
  const { issues } = await import('../db/schema.ts');
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const randNum = crypto.randomInt(1050, 9950);
    const candidate = `SQ-${randNum}`;
    const existing = await db
      .select({ id: issues.id })
      .from(issues)
      .where(eq(issues.referenceCode, candidate))
      .limit(1);
    if (existing.length === 0) {
      return candidate;
    }
  }
  return `SQ-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

export async function getOrCreateUserFromToken(
  uid: string,
  email: string,
  name?: string,
  options?: { supabaseUserId?: string | null; emailVerified?: boolean }
): Promise<DbUser> {
  const existingByUid = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
  if (existingByUid.length > 0) {
    const found = existingByUid[0];
    if (
      (options?.supabaseUserId && !found.supabaseUserId && UUID_REGEX.test(options.supabaseUserId)) ||
      (options?.emailVerified && !found.emailVerified)
    ) {
      const [updated] = await db
        .update(users)
        .set({
          ...(options.supabaseUserId && !found.supabaseUserId && UUID_REGEX.test(options.supabaseUserId)
            ? { supabaseUserId: options.supabaseUserId }
            : {}),
          ...(options.emailVerified ? { emailVerified: true } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, found.id))
        .returning();
      return updated;
    }
    return found;
  }

  const displayName = name?.trim() || email.split('@')[0] || 'SIDEQUEST Member';
  let handle = slugifyHandle(displayName, uid);
  const handleConflict = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.handle, handle), ne(users.uid, uid)))
    .limit(1);
  if (handleConflict.length > 0) {
    handle = `${handle.slice(0, 18)}_${crypto.randomBytes(2).toString('hex')}`;
  }
  const playerPassSlug = `pass-${handle}`;
  const validSbUuid =
    options?.supabaseUserId && UUID_REGEX.test(options.supabaseUserId)
      ? options.supabaseUserId
      : null;

  const inserted = await db
    .insert(users)
    .values({
      uid,
      supabaseUserId: validSbUuid,
      email,
      emailVerified: Boolean(options?.emailVerified),
      displayName,
      handle,
      playerPassSlug,
      roles: ['Player'],
      activeWorkspace: 'player',
      interests: ['FiveM', 'Roleplay'],
      languages: ['English'],
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        email,
        ...(validSbUuid ? { supabaseUserId: validSbUuid } : {}),
        ...(options?.emailVerified ? { emailVerified: true } : {}),
        updatedAt: new Date(),
      },
    })
    .returning();

  return inserted[0];
}

export async function getOrCreateUserFromSupabase(authUser: SupabaseUser): Promise<DbUser> {
  const sbId = authUser.id;
  const email = (authUser.email || `${sbId}@users.sidequest.local`).trim();
  const emailVerified = Boolean(
    authUser.email_confirmed_at ||
      (typeof authUser.app_metadata?.provider === 'string' &&
        authUser.app_metadata.provider.length > 0 &&
        authUser.app_metadata.provider !== 'email')
  );
  const meta = (authUser.user_metadata || {}) as Record<string, unknown>;
  const displayName =
    typeof meta.display_name === 'string' && meta.display_name.trim()
      ? meta.display_name.trim()
      : typeof meta.full_name === 'string' && meta.full_name.trim()
      ? meta.full_name.trim()
      : typeof meta.name === 'string' && meta.name.trim()
      ? meta.name.trim()
      : undefined;

  if (UUID_REGEX.test(sbId)) {
    const bySb = await db
      .select()
      .from(users)
      .where(eq(users.supabaseUserId, sbId))
      .limit(1);
    if (bySb.length > 0) {
      if (emailVerified && !bySb[0].emailVerified) {
        const [updated] = await db
          .update(users)
          .set({ emailVerified: true, email, updatedAt: new Date() })
          .where(eq(users.id, bySb[0].id))
          .returning();
        return updated;
      }
      return bySb[0];
    }
  }

  // Match migrated/pre-existing verified email user when not yet bound to another Supabase ID
  if (emailVerified && authUser.email) {
    const byEmail = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${email.toLowerCase()}`)
      .limit(1);
    if (byEmail.length > 0 && !byEmail[0].supabaseUserId && byEmail[0].accountStatus === 'active') {
      const [linked] = await db
        .update(users)
        .set({
          supabaseUserId: UUID_REGEX.test(sbId) ? sbId : null,
          emailVerified: true,
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, byEmail[0].id), isNull(users.supabaseUserId)))
        .returning();
      if (linked) return linked;
    }
  }

  return getOrCreateUserFromToken(sbId, email, displayName, {
    supabaseUserId: UUID_REGEX.test(sbId) ? sbId : null,
    emailVerified,
  });
}

const REVOKED_JTI_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const REVOKED_JTI_MAX_ENTRIES = 5000;

function getRevokedJtiCache(): Map<string, number> {
  const g = globalThis as { __sqRevokedSessionJtis?: Map<string, number> };
  if (!g.__sqRevokedSessionJtis) {
    g.__sqRevokedSessionJtis = new Map();
  }
  return g.__sqRevokedSessionJtis;
}

function setBoundedRevokedJti(cache: Map<string, number>, jti: string, expMs: number) {
  const now = Date.now();
  if (cache.size >= 1000) {
    for (const [k, exp] of cache.entries()) {
      if (exp <= now) cache.delete(k);
    }
  }
  while (cache.size >= REVOKED_JTI_MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
  cache.set(jti, expMs);
}

export async function isSessionRevoked(jti?: string | null): Promise<boolean> {
  if (!jti) return false;
  const cache = getRevokedJtiCache();
  const cachedExp = cache.get(jti);
  if (cachedExp !== undefined) {
    if (cachedExp > Date.now()) {
      return true;
    }
    cache.delete(jti);
  }
  const existing = await db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(and(eq(auditLogs.action, 'SESSION_REVOKED'), eq(auditLogs.targetId, jti)))
    .limit(1);
  if (existing.length > 0) {
    setBoundedRevokedJti(cache, jti, Date.now() + REVOKED_JTI_TTL_MS);
    return true;
  }
  return false;
}

export async function revokeSessionFromRequest(req: NextRequest): Promise<boolean> {
  const candidates: string[] = [];
  const authHeader = req.headers.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token.startsWith('sq_session:')) {
      candidates.push(token.slice('sq_session:'.length).trim());
    }
  }
  const cookieToken = req.cookies.get('sq_session')?.value;
  if (cookieToken) {
    candidates.push(cookieToken);
  }

  let revokedAny = false;
  for (const raw of candidates) {
    const session = decodeSessionCookie(raw);
    if (!session?.jti) continue;
    const expMs = session.exp > Date.now() ? session.exp : Date.now() + REVOKED_JTI_TTL_MS;
    setBoundedRevokedJti(getRevokedJtiCache(), session.jti, expMs);
    await writeDurableAuditLog({
      actorUserId: session.userId,
      action: 'SESSION_REVOKED',
      targetType: 'oauth_session',
      targetId: session.jti,
      metadata: { provider: session.provider, exp: session.exp },
    });
    revokedAny = true;
  }

  try {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const { error } = await supabase.auth.signOut();
      if (!error) revokedAny = true;
    }
  } catch {
    // Ignore when called in synthetic non-cookie unit test contexts
  }

  return revokedAny;
}

export async function verifyBearerUserIncludeRestricted(req: NextRequest): Promise<DbUser | null> {
  if (!isDatabaseConfigured()) {
    return null;
  }

  try {
    const authHeader = req.headers.get('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (token.startsWith('sq_session:')) {
        const sessionToken = token.slice('sq_session:'.length).trim();
        const session = decodeSessionCookie(sessionToken);
        if (session && !(await isSessionRevoked(session.jti))) {
          const existing = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
          if (existing.length > 0) {
            return existing[0];
          }
        }
        return null;
      } else if (token) {
        const sbUser = await verifySupabaseAccessToken(token);
        if (sbUser) {
          return await getOrCreateUserFromSupabase(sbUser);
        }
        // Strict Bearer/cookie separation: never fall back to ambient session cookies
        // when the caller supplied an explicit Bearer credential that failed verification.
        return null;
      } else {
        return null;
      }
    }

    // Fallback 1: Supabase SSR Cookie Session
    try {
      const supabase = await createSupabaseServerClient();
      if (supabase) {
        const { data, error } = await supabase.auth.getUser();
        if (!error && data?.user) {
          return await getOrCreateUserFromSupabase(data.user);
        }
      }
    } catch {
      // Safe fallback when cookies() is unavailable outside Next request context
    }

    // Fallback 2: HMAC-signed sq_session cookie (Discord / GitHub / Twitch OAuth2)
    const sessionCookie = req.cookies.get('sq_session')?.value;
    if (sessionCookie) {
      const session = decodeSessionCookie(sessionCookie);
      if (session && !(await isSessionRevoked(session.jti))) {
        const existing = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
        if (existing.length > 0) {
          return existing[0];
        }
      }
    }
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return null;
    }
    throw err;
  }

  return null;
}

export async function verifyBearerUser(req: NextRequest): Promise<DbUser | null> {
  const user = await verifyBearerUserIncludeRestricted(req);
  if (!user) return null;
  if (user.accountStatus !== 'active') {
    return null;
  }
  return user;
}

export async function recordAuditLog(params: {
  actorUserId?: number | null;
  organizationId?: number | null;
  action: string;
  targetType: string;
  targetId: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    await db.insert(auditLogs).values({
      actorUserId: params.actorUserId ?? null,
      organizationId: params.organizationId ?? null,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      metadata: params.metadata ?? {},
    });
  } catch (err) {
    logRouteError('Audit log write failed', err);
  }
}

export async function emitPlatformEvent(params: {
  eventType:
    | 'PlayerReportCreated'
    | 'IssueGrouped'
    | 'IssueAssigned'
    | 'FixReleased'
    | 'FixVerified'
    | 'ResourceVersionDetected'
    | 'CompatibilityTestCompleted'
    | 'ServerIncidentCreated'
    | 'CommunityPostPublished'
    | 'MessageReceived'
    | 'CredentialIssued'
    | 'CredentialRevoked'
    | 'CampaignCompleted'
    | 'ResmonBenchmarkLogged'
    | 'ResourceAssetLinked';
  actorId?: number | null;
  entityType: string;
  entityId: string;
  payload?: Record<string, unknown>;
}) {
  try {
    await db.insert(eventsLog).values({
      eventType: params.eventType,
      actorId: params.actorId ?? null,
      entityType: params.entityType,
      entityId: params.entityId,
      payload: params.payload ?? {},
    });
  } catch (err) {
    logRouteError('Event bus write failed', err);
  }
}

export { ALL_PLATFORM_ROLES } from '../types/platform.ts';
