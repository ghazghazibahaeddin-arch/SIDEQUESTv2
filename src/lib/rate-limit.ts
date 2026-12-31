import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';
import { createPool, isDatabaseConfigured } from '../db/index.ts';
import { isStrictRuntime, readCleanSecretEnv, validateSidequestEnv } from './secrets.ts';

export type RateLimitBackend =
  | 'supabase_postgres'
  | 'custom_postgres'
  | 'memory_dev'
  | 'unavailable';

export type RateLimitSensitivity = 'sensitive' | 'standard';

export type RateLimitSubjectType = 'ip' | 'user' | 'device' | 'server_key' | 'composite';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  backend: RateLimitBackend;
  degraded: boolean;
  sensitivity: RateLimitSensitivity;
}

export interface RateLimitStoreAdapter {
  consumeRateLimit(params: {
    bucketKey: string;
    operation: string;
    subjectType: RateLimitSubjectType;
    subjectHash: string;
    maxRequests: number;
    windowMs: number;
  }): Promise<{
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
    currentCount?: number;
  }>;
}

export interface CheckRateLimitOptions {
  operation?: string;
  subjectType?: RateLimitSubjectType;
  sensitivity?: RateLimitSensitivity;
  store?: RateLimitStoreAdapter;
}

export interface EndpointRateLimitParams {
  operation: string;
  ip?: string | null;
  userId?: number | string | null;
  deviceKey?: string | null;
  maxRequests: number;
  ipMaxRequests?: number;
  windowMs: number;
  sensitivity?: RateLimitSensitivity;
  store?: RateLimitStoreAdapter;
}

interface DevBucketState {
  count: number;
  expiresAt: number;
}

const MEMORY_DEV_BUCKETS_KEY = '__sqRateLimitDevBuckets';
const WARNED_RATE_LIMIT_KEY = '__sqRateLimitWarnedKeys';

function getDevMemoryBuckets(): Map<string, DevBucketState> {
  const g = globalThis as Record<string, unknown>;
  if (!(g[MEMORY_DEV_BUCKETS_KEY] instanceof Map)) {
    g[MEMORY_DEV_BUCKETS_KEY] = new Map<string, DevBucketState>();
  }
  return g[MEMORY_DEV_BUCKETS_KEY] as Map<string, DevBucketState>;
}

const THROTTLED_LOG_KEY = '__sqRateLimitLogTimestamps';

function warnOnce(key: string, message: string) {
  const g = globalThis as Record<string, unknown>;
  if (!(g[WARNED_RATE_LIMIT_KEY] instanceof Set)) {
    g[WARNED_RATE_LIMIT_KEY] = new Set<string>();
  }
  const seen = g[WARNED_RATE_LIMIT_KEY] as Set<string>;
  if (!seen.has(key)) {
    seen.add(key);
    console.warn(message);
  }
}

function logThrottledOutage(key: string, level: 'warn' | 'error', message: string, intervalMs = 60_000) {
  const g = globalThis as Record<string, unknown>;
  if (!(g[THROTTLED_LOG_KEY] instanceof Map)) {
    g[THROTTLED_LOG_KEY] = new Map<string, number>();
  }
  const map = g[THROTTLED_LOG_KEY] as Map<string, number>;
  const now = Date.now();
  if (map.size > 500) {
    for (const [k, ts] of map.entries()) {
      if (now - ts >= intervalMs) map.delete(k);
    }
  }
  const prev = map.get(key) || 0;
  if (now - prev >= intervalMs) {
    map.set(key, now);
    if (level === 'error') {
      console.error(message);
    } else {
      console.warn(message);
    }
  }
}

const VALID_IPV4_RE =
  /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const VALID_IPV6_RE = /^[0-9a-f:]{2,45}$/i;

function normalizeValidatedIp(raw: string): string | null {
  const cleaned = raw.trim().replace(/^\[|\]$/g, '').replace(/^::ffff:/i, '').toLowerCase();
  if (!cleaned || cleaned.length > 45) return null;
  if (VALID_IPV4_RE.test(cleaned)) return cleaned;
  if (cleaned.includes(':') && VALID_IPV6_RE.test(cleaned)) return cleaned;
  return null;
}

/**
 * Extracts and normalizes the client IP address from reverse-proxy headers without storing plaintext IPs.
 *
 * Proxy deployment expectation:
 * - Behind Cloud Run / a single reverse proxy, set `TRUSTED_PROXY_HOPS=1` so the rightmost proxy-appended
 *   address in `X-Forwarded-For` is selected (ignoring attacker-spoofed leftmost entries).
 * - Behind a CDN + load balancer (e.g. Cloudflare -> Cloud Run), set `TRUSTED_PROXY_HOPS=2`.
 * - When `TRUSTED_PROXY_HOPS` is unset in production (`NODE_ENV=production` or `K_SERVICE`), this helper
 *   prefers a valid `X-Real-IP` header or the rightmost valid `X-Forwarded-For` hop rather than blindly
 *   trusting the leftmost client-supplied header.
 */
export function extractClientIp(
  req: Pick<NextRequest, 'headers'> | { headers: Headers }
): string {
  const rawForwarded = req.headers.get('x-forwarded-for');
  const rawRealIp = req.headers.get('x-real-ip') || '';
  const validRealIp = normalizeValidatedIp(rawRealIp);

  const rawHopEnv = Number(process.env.TRUSTED_PROXY_HOPS || '');
  const trustedProxyHops =
    Number.isInteger(rawHopEnv) && rawHopEnv > 0 && rawHopEnv <= 10 ? rawHopEnv : null;

  if (rawForwarded) {
    const hops = rawForwarded
      .split(',')
      .map((part) => normalizeValidatedIp(part))
      .filter((ip): ip is string => Boolean(ip));

    if (hops.length > 0) {
      if (trustedProxyHops !== null) {
        const idx = Math.max(0, hops.length - trustedProxyHops);
        return hops[idx];
      }
      if (validRealIp) {
        return validRealIp;
      }
      const behindManagedProxy =
        process.env.NODE_ENV === 'production' || Boolean(process.env.K_SERVICE);
      return behindManagedProxy ? hops[hops.length - 1] : hops[0];
    }
  }

  return validRealIp ?? 'unknown';
}

export const getClientIp = extractClientIp;

/**
 * Produces a deterministic cryptographic digest for rate-limit identifiers (IPs, user IDs, device tokens)
 * so raw IP addresses are never stored in PostgreSQL and counters match across all app instances.
 */
export function hashRateLimitIdentifier(rawIdentifier: string): string {
  const normalized = (rawIdentifier || 'unknown').trim().toLowerCase();
  const sessionSecret = readCleanSecretEnv('SESSION_SECRET');
  if (sessionSecret.length >= 16) {
    return crypto
      .createHmac('sha256', sessionSecret)
      .update(`sq:rl:v1:${normalized}`)
      .digest('hex');
  }
  return crypto.createHash('sha256').update(`sq:rl:v1:${normalized}`).digest('hex');
}

function checkLocalDevMemoryRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number,
  sensitivity: RateLimitSensitivity
): RateLimitResult {
  const now = Date.now();
  const buckets = getDevMemoryBuckets();

  if (buckets.size > 2000) {
    for (const [k, state] of buckets.entries()) {
      if (state.expiresAt <= now) {
        buckets.delete(k);
      }
    }
    while (buckets.size >= 5000) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  const safeMax = Math.max(1, maxRequests);
  const existing = buckets.get(bucketKey);

  if (!existing || existing.expiresAt <= now) {
    buckets.set(bucketKey, { count: 1, expiresAt: now + Math.max(1000, windowMs) });
    return {
      allowed: true,
      remaining: Math.max(0, safeMax - 1),
      retryAfterSeconds: 0,
      backend: 'memory_dev',
      degraded: false,
      sensitivity,
    };
  }

  const nextCount = Math.min(existing.count + 1, safeMax + 1);
  existing.count = nextCount;
  buckets.set(bucketKey, existing);

  if (nextCount > safeMax) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.expiresAt - now) / 1000));
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
      backend: 'memory_dev',
      degraded: false,
      sensitivity,
    };
  }

  return {
    allowed: true,
    remaining: Math.max(0, safeMax - nextCount),
    retryAfterSeconds: 0,
    backend: 'memory_dev',
    degraded: false,
    sensitivity,
  };
}

function isStrictDeploymentRuntime(): boolean {
  const envCheck = validateSidequestEnv();
  if (!envCheck.valid) return true;
  return isStrictRuntime();
}

function handleRateLimitOutage(params: {
  operation: string;
  sensitivity: RateLimitSensitivity;
  windowMs: number;
  reason: string;
}): RateLimitResult {
  const safeReason = String(params.reason || 'Database rate-limit query failed').replace(
    /postgres(?:ql)?:\/\/[^\s"']+/gi,
    '[REDACTED_DB_URL]'
  );

  if (params.sensitivity === 'sensitive') {
    logThrottledOutage(
      `sensitive:${params.operation}`,
      isStrictDeploymentRuntime() ? 'error' : 'warn',
      `[SIDEQUEST RATE LIMIT] Failing closed on sensitive operation "${params.operation}": ${safeReason}`
    );
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(5, Math.ceil(params.windowMs / 1000)),
      backend: 'unavailable',
      degraded: true,
      sensitivity: 'sensitive',
    };
  }

  // Non-sensitive ("standard") operations never silently bypass or fall back to in-memory
  // counters in Staging/Production; when the DB limiter errors transiently, log explicitly
  // and mark degraded without ever loosening sensitive operations.
  logThrottledOutage(
    `standard:${params.operation}`,
    'warn',
    `[SIDEQUEST RATE LIMIT] Degraded policy applied on standard operation "${params.operation}": ${safeReason}`
  );
  return {
    allowed: true,
    remaining: 0,
    retryAfterSeconds: 0,
    backend: 'unavailable',
    degraded: true,
    sensitivity: 'standard',
  };
}

export function getRateLimitBackendStatus(): {
  backend: RateLimitBackend;
  distributed: boolean;
  singleInstanceConstraint: boolean;
} {
  const envCheck = validateSidequestEnv();
  if (!envCheck.valid) {
    return { backend: 'unavailable', distributed: false, singleInstanceConstraint: true };
  }
  if (isDatabaseConfigured()) {
    return { backend: 'supabase_postgres', distributed: true, singleInstanceConstraint: false };
  }
  if (!isStrictDeploymentRuntime()) {
    return { backend: 'memory_dev', distributed: false, singleInstanceConstraint: true };
  }
  return { backend: 'unavailable', distributed: false, singleInstanceConstraint: true };
}

export function rateLimitHeaders(result: RateLimitResult): Record<string, string> {
  const headers: Record<string, string> = {
    'X-RateLimit-Remaining': String(Math.max(0, result.remaining)),
  };
  if (!result.allowed || result.retryAfterSeconds > 0) {
    headers['Retry-After'] = String(Math.max(1, result.retryAfterSeconds));
  }
  return headers;
}

async function consumeSingleBucket(params: {
  bucketKey: string;
  operation: string;
  subjectType: RateLimitSubjectType;
  subjectHash: string;
  maxRequests: number;
  windowMs: number;
  sensitivity: RateLimitSensitivity;
  store?: RateLimitStoreAdapter;
}): Promise<RateLimitResult> {
  const envCheck = validateSidequestEnv();
  if (!envCheck.valid) {
    return handleRateLimitOutage({
      operation: params.operation,
      sensitivity: 'sensitive',
      windowMs: params.windowMs,
      reason: envCheck.reason || 'Invalid SIDEQUEST_ENV configuration',
    });
  }

  if (params.store) {
    try {
      const res = await params.store.consumeRateLimit({
        bucketKey: params.bucketKey,
        operation: params.operation,
        subjectType: params.subjectType,
        subjectHash: params.subjectHash,
        maxRequests: params.maxRequests,
        windowMs: params.windowMs,
      });
      return {
        allowed: Boolean(res.allowed),
        remaining: Math.max(0, Number(res.remaining)),
        retryAfterSeconds: Math.max(0, Number(res.retryAfterSeconds)),
        backend: 'custom_postgres',
        degraded: false,
        sensitivity: params.sensitivity,
      };
    } catch (err) {
      return handleRateLimitOutage({
        operation: params.operation,
        sensitivity: params.sensitivity,
        windowMs: params.windowMs,
        reason: err instanceof Error ? err.message : 'Custom PostgreSQL rate-limit store failed',
      });
    }
  }

  if (isDatabaseConfigured()) {
    try {
      const pool = createPool();
      const queryRes = await pool.query<{
        allowed: boolean;
        remaining: number;
        retry_after_seconds: number;
      }>(
        `SELECT allowed, remaining, retry_after_seconds
         FROM public.consume_rate_limit(
           $1::text,
           $2::text,
           $3::text,
           $4::text,
           $5::integer,
           $6::bigint
         )`,
        [
          params.bucketKey,
          params.operation,
          params.subjectType,
          params.subjectHash,
          Math.trunc(Math.max(1, params.maxRequests)),
          Math.trunc(Math.max(1000, params.windowMs)),
        ]
      );
      const row = queryRes.rows[0];
      if (!row) {
        throw new Error('public.consume_rate_limit returned empty result');
      }
      return {
        allowed: Boolean(row.allowed),
        remaining: Math.max(0, Number(row.remaining)),
        retryAfterSeconds: Math.max(0, Number(row.retry_after_seconds)),
        backend: 'supabase_postgres',
        degraded: false,
        sensitivity: params.sensitivity,
      };
    } catch (err) {
      const pgCode =
        err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
          ? `[${(err as { code: string }).code}] `
          : '';
      return handleRateLimitOutage({
        operation: params.operation,
        sensitivity: params.sensitivity,
        windowMs: params.windowMs,
        reason: `${pgCode}${err instanceof Error ? err.message : 'Supabase PostgreSQL rate-limit query failed'}`,
      });
    }
  }

  if (!isStrictDeploymentRuntime()) {
    return checkLocalDevMemoryRateLimit(
      params.bucketKey,
      params.maxRequests,
      params.windowMs,
      params.sensitivity
    );
  }

  warnOnce(
    'strict-unconfigured',
    '[SIDEQUEST RATE LIMIT] DATABASE_URL is missing in Staging/Production; memory fallback is disabled.'
  );
  return handleRateLimitOutage({
    operation: params.operation,
    sensitivity: params.sensitivity,
    windowMs: params.windowMs,
    reason: 'DATABASE_URL is not configured in Staging/Production',
  });
}

/**
 * Checks a single rate-limit bucket backed by Supabase PostgreSQL (`public.consume_rate_limit`).
 * Raw identifiers in `bucketKey` are cryptographically hashed so plaintext IPs are never persisted.
 */
export async function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number,
  options?: CheckRateLimitOptions
): Promise<RateLimitResult> {
  const parts = bucketKey.split(':');
  const operation = (options?.operation || parts[0] || 'general').slice(0, 64);
  const subjectHash = hashRateLimitIdentifier(bucketKey);
  const canonicalBucket = `rl:v1:${operation}:${subjectHash}`;

  return consumeSingleBucket({
    bucketKey: canonicalBucket,
    operation,
    subjectType: options?.subjectType || 'composite',
    subjectHash,
    maxRequests,
    windowMs,
    sensitivity: options?.sensitivity || 'sensitive',
    store: options?.store,
  });
}

/**
 * Enforces independent rate limits across operation, hashed client IP, and authenticated user/device ID.
 * Because both IP and user/device dimensions are checked independently, changing user IDs cannot bypass the IP quota
 * and rotating IPs cannot bypass the user quota.
 */
export async function checkEndpointRateLimit(
  params: EndpointRateLimitParams
): Promise<RateLimitResult> {
  const sensitivity = params.sensitivity || 'sensitive';
  const checks: Array<Promise<RateLimitResult>> = [];

  if (params.ip && params.ip.trim()) {
    const ipHash = hashRateLimitIdentifier(`ip:${params.ip.trim().toLowerCase()}`);
    checks.push(
      consumeSingleBucket({
        bucketKey: `rl:v1:${params.operation}:ip:${ipHash}`,
        operation: params.operation,
        subjectType: 'ip',
        subjectHash: ipHash,
        maxRequests: params.ipMaxRequests ?? params.maxRequests,
        windowMs: params.windowMs,
        sensitivity,
        store: params.store,
      })
    );
  }

  if (params.userId !== undefined && params.userId !== null && String(params.userId).trim() !== '') {
    const userHash = hashRateLimitIdentifier(`user:${String(params.userId).trim()}`);
    checks.push(
      consumeSingleBucket({
        bucketKey: `rl:v1:${params.operation}:user:${userHash}`,
        operation: params.operation,
        subjectType: 'user',
        subjectHash: userHash,
        maxRequests: params.maxRequests,
        windowMs: params.windowMs,
        sensitivity,
        store: params.store,
      })
    );
  }

  if (params.deviceKey && params.deviceKey.trim()) {
    const devHash = hashRateLimitIdentifier(`device:${params.deviceKey.trim()}`);
    checks.push(
      consumeSingleBucket({
        bucketKey: `rl:v1:${params.operation}:device:${devHash}`,
        operation: params.operation,
        subjectType: 'device',
        subjectHash: devHash,
        maxRequests: params.maxRequests,
        windowMs: params.windowMs,
        sensitivity,
        store: params.store,
      })
    );
  }

  if (checks.length === 0) {
    const fallbackHash = hashRateLimitIdentifier('anonymous');
    checks.push(
      consumeSingleBucket({
        bucketKey: `rl:v1:${params.operation}:ip:${fallbackHash}`,
        operation: params.operation,
        subjectType: 'ip',
        subjectHash: fallbackHash,
        maxRequests: params.maxRequests,
        windowMs: params.windowMs,
        sensitivity,
        store: params.store,
      })
    );
  }

  const results = await Promise.all(checks);
  const blocked = results.filter((r) => !r.allowed);
  if (blocked.length > 0) {
    const maxRetry = Math.max(...blocked.map((b) => b.retryAfterSeconds));
    const degraded = blocked.some((b) => b.degraded);
    const unavailable = blocked.some((b) => b.backend === 'unavailable');
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, maxRetry),
      backend: unavailable ? 'unavailable' : blocked[0].backend,
      degraded,
      sensitivity,
    };
  }

  const minRemaining = Math.min(...results.map((r) => r.remaining));
  const anyDegraded = results.some((r) => r.degraded);
  return {
    allowed: true,
    remaining: Math.max(0, minRemaining),
    retryAfterSeconds: 0,
    backend: results[0].backend,
    degraded: anyDegraded,
    sensitivity,
  };
}
