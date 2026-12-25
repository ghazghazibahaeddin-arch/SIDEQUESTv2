import dns from 'node:dns';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';
import { DB_ENV_PRIORITY, stripWrappingQuotes } from '../lib/secrets.ts';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // Ignore on runtimes that disallow changing DNS result order
}

declare global {
  var _postgresPool: Pool | undefined;
  var _postgresPoolConnectionString: string | undefined;
}

export class DatabaseConfigurationError extends Error {
  public readonly statusCode = 503;
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseConfigurationError';
  }
}

export type DatabaseUrlIssue =
  | 'unset'
  | 'placeholder_value'
  | 'has_env_assignment_prefix'
  | 'missing_scheme'
  | 'duplicated_uri'
  | 'invalid_uri_syntax';

function diagnoseSingleDatabaseUrl(
  rawInput: string | undefined,
  envName: string
): {
  configured: boolean;
  value: string;
  issue: DatabaseUrlIssue | null;
  hint: string | null;
} {
  const raw = stripWrappingQuotes(rawInput);
  if (!raw) {
    return {
      configured: false,
      value: '',
      issue: 'unset',
      hint: `${envName} is not set in AI Studio Secrets.`,
    };
  }
  if (/^(?:DATABASE_URL|SIDEQUEST_DATABASE_URL|SUPABASE_POOLER_URL|SUPABASE_DB_URL|POSTGRES_URL)\s*=/i.test(raw)) {
    return {
      configured: false,
      value: '',
      issue: 'has_env_assignment_prefix',
      hint: `Remove "${envName}=" from the value — paste only the postgresql://... URI.`,
    };
  }
  if (
    /^(my_|placeholder|changeme|example|your[_-])/i.test(raw) ||
    raw.includes('[YOUR-PASSWORD]') ||
    raw.includes('YOUR_PASSWORD')
  ) {
    return {
      configured: false,
      value: '',
      issue: 'placeholder_value',
      hint: 'Replace [YOUR-PASSWORD] (including the brackets [ ]) with your real Supabase database password.',
    };
  }
  if (!/^postgres(ql)?:\/\//i.test(raw)) {
    return {
      configured: false,
      value: '',
      issue: 'missing_scheme',
      hint: `${envName} must start with postgresql:// or postgres:// (copy the URI from Supabase Connect -> Session pooler).`,
    };
  }
  const schemeMatches = raw.match(/postgres(?:ql)?:\/\//gi);
  if (!schemeMatches || schemeMatches.length !== 1) {
    return {
      configured: false,
      value: '',
      issue: 'duplicated_uri',
      hint: `${envName} appears to have the connection string pasted twice. Paste it once only.`,
    };
  }
  try {
    const parsed = new URL(raw);
    if (!parsed.hostname || /postgres(?:ql)?:\/\//i.test(parsed.pathname)) {
      return {
        configured: false,
        value: '',
        issue: 'invalid_uri_syntax',
        hint: 'Invalid PostgreSQL URI syntax. Ensure the password has no unencoded @, #, /, ?, [ or ] characters.',
      };
    }
  } catch {
    return {
      configured: false,
      value: '',
      issue: 'invalid_uri_syntax',
      hint: 'Invalid PostgreSQL URI syntax. If your password contains special characters (@ # / ? [ ]), reset it in Supabase to letters and numbers only.',
    };
  }
  return { configured: true, value: raw, issue: null, hint: null };
}

export function diagnoseDatabaseUrl(): {
  configured: boolean;
  issue: DatabaseUrlIssue | null;
  hint: string | null;
} {
  for (const name of DB_ENV_PRIORITY) {
    const raw = stripWrappingQuotes(process.env[name]);
    if (!raw) continue;
    const res = diagnoseSingleDatabaseUrl(raw, name);
    if (res.configured) {
      return { configured: true, issue: null, hint: null };
    }
  }
  for (const name of DB_ENV_PRIORITY) {
    const raw = stripWrappingQuotes(process.env[name]);
    if (!raw) continue;
    const res = diagnoseSingleDatabaseUrl(raw, name);
    return { configured: false, issue: res.issue, hint: res.hint };
  }
  return {
    configured: false,
    issue: 'unset',
    hint: 'DATABASE_URL is not set in AI Studio Secrets.',
  };
}

export function getDatabaseUrl(): string {
  for (const name of DB_ENV_PRIORITY) {
    const raw = stripWrappingQuotes(process.env[name]);
    if (!raw) continue;
    const res = diagnoseSingleDatabaseUrl(raw, name);
    if (res.configured) {
      return res.value;
    }
  }
  return '';
}

export function isDatabaseConfigured(): boolean {
  return Boolean(getDatabaseUrl());
}

export type DatabaseSetupReason =
  | 'database_unconfigured'
  | 'schema_missing'
  | 'database_unreachable';

function collectErrorSignals(err: unknown, depth = 0): Array<{ name: string; code: string; message: string }> {
  if (!err || typeof err !== 'object' || depth > 4) return [];
  const e = err as {
    name?: string;
    message?: string;
    code?: string;
    cause?: unknown;
    errors?: unknown[];
  };
  const out = [
    {
      name: String(e.name || ''),
      code: String(e.code || ''),
      message: String(e.message || ''),
    },
  ];
  if (e.cause) {
    out.push(...collectErrorSignals(e.cause, depth + 1));
  }
  if (Array.isArray(e.errors)) {
    for (const inner of e.errors) {
      out.push(...collectErrorSignals(inner, depth + 1));
    }
  }
  return out;
}

export function classifyDatabaseSetupError(err: unknown): DatabaseSetupReason | null {
  if (!isDatabaseConfigured()) {
    return 'database_unconfigured';
  }
  const signals = collectErrorSignals(err);
  if (signals.length === 0) {
    return null;
  }

  for (const s of signals) {
    if (
      s.name === 'DatabaseConfigurationError' ||
      s.message.includes('DATABASE_URL is not configured')
    ) {
      return 'database_unconfigured';
    }
  }

  for (const s of signals) {
    if (
      s.code === '42P01' ||
      s.code === '42703' ||
      /relation\s+"[^"]+"\s+does not exist/i.test(s.message)
    ) {
      return 'schema_missing';
    }
  }

  for (const s of signals) {
    if (
      s.code === 'ECONNREFUSED' ||
      s.code === 'ENOTFOUND' ||
      s.code === 'ETIMEDOUT' ||
      s.code === 'ENETUNREACH' ||
      s.code === 'EHOSTUNREACH' ||
      s.code === 'EAI_AGAIN' ||
      s.code === 'ECONNRESET' ||
      s.code === '28P01' ||
      s.code === '28000' ||
      s.code === '3D000' ||
      s.code === 'XX000' ||
      s.code === '57P03' ||
      s.code === '08001' ||
      s.code === '08006' ||
      s.code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
      s.code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
      s.code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
      /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|EAI_AGAIN|Connection terminated|Tenant or user not found|password authentication failed|does not exist/i.test(
        s.message
      )
    ) {
      return 'database_unreachable';
    }
  }
  return null;
}

export function extractSafeSchemaMissingInfo(err: unknown): {
  code: string;
  hint: string;
} {
  const signals = collectErrorSignals(err);
  for (const s of signals) {
    if (s.code === '42P01' || /relation\s+"[^"]+"\s+does not exist/i.test(s.message)) {
      const relMatch = s.message.match(/relation\s+"([a-zA-Z0-9_."]+)"\s+does not exist/i);
      const relName = relMatch ? relMatch[1].replace(/"+/g, '') : null;
      return {
        code: '42P01',
        hint: relName
          ? `Missing table "${relName}". Run supabase/migrations/0001_initial_schema.sql through 0012_whop_7_plans_billing.sql in order in the Supabase SQL Editor.`
          : 'One or more required tables are missing. Run supabase/migrations/0001_initial_schema.sql through 0012_whop_7_plans_billing.sql in order in the Supabase SQL Editor.',
      };
    }
    if (s.code === '42703' || /column\s+[a-zA-Z0-9_."]+\s+does not exist/i.test(s.message)) {
      const colMatch = s.message.match(/column\s+([a-zA-Z0-9_."]+)\s+does not exist/i);
      const colName = colMatch ? colMatch[1].replace(/"+/g, '') : null;
      return {
        code: '42703',
        hint: colName
          ? `Missing column "${colName}". Run the latest supabase/migrations/0001_initial_schema.sql through 0012_whop_7_plans_billing.sql (and migrations/0001_qa_remediation.sql if older) in the Supabase SQL Editor.`
          : 'One or more required columns are missing. Run supabase/migrations/0001_initial_schema.sql through 0012_whop_7_plans_billing.sql in the Supabase SQL Editor.',
      };
    }
  }
  return {
    code: 'SCHEMA_MISSING',
    hint: 'Run supabase/migrations/0001_initial_schema.sql through 0012_whop_7_plans_billing.sql in order in the Supabase SQL Editor.',
  };
}

export function extractSafeDatabaseErrorInfo(
  err: unknown,
  connectionString?: string
): {
  code: string | null;
  hint: string;
} {
  let hostKind: 'localhost' | 'direct_supabase' | 'pooler_supabase' | 'other' = 'other';
  let port = '';
  if (connectionString) {
    try {
      const u = new URL(connectionString);
      const h = u.hostname.toLowerCase();
      port = u.port || '5432';
      if (h === 'localhost' || h === '127.0.0.1' || h === '::1') {
        hostKind = 'localhost';
      } else if (/^db\.[a-z0-9-]+\.supabase\.co$/i.test(h)) {
        hostKind = 'direct_supabase';
      } else if (h.endsWith('.pooler.supabase.com')) {
        hostKind = 'pooler_supabase';
      }
    } catch {
      // Ignore parse failure
    }
  }

  const signals = collectErrorSignals(err);
  for (const s of signals) {
    const code = s.code || null;
    const msg = s.message || '';
    if (code === 'ENETUNREACH' || code === 'EHOSTUNREACH' || /ENETUNREACH|EHOSTUNREACH/i.test(msg)) {
      return {
        code: code || 'ENETUNREACH',
        hint: 'Network unreachable (Supabase Direct connection uses IPv6). In Supabase Connect, switch DATABASE_URL to Session pooler (aws-0-...pooler.supabase.com:5432).',
      };
    }
    if (code === '28P01' || code === '28000' || /password authentication failed/i.test(msg)) {
      return {
        code: code || '28P01',
        hint: 'Database password authentication failed. Verify the password in DATABASE_URL matches Supabase Project Settings → Database.',
      };
    }
    if (code === 'XX000' || /Tenant or user not found/i.test(msg)) {
      return {
        code: code || 'XX000',
        hint: 'Supabase pooler user/project mismatch. Session pooler username must be postgres.<PROJECT_REF> (copy directly from Supabase Connect → Session pooler).',
      };
    }
    if (
      code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
      code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
      code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
    ) {
      return {
        code,
        hint: 'TLS certificate validation failed when connecting to PostgreSQL.',
      };
    }
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || /ENOTFOUND|EAI_AGAIN/i.test(msg)) {
      return {
        code: code || 'ENOTFOUND',
        hint: 'Database hostname could not be resolved. Check for typos in the DATABASE_URL host.',
      };
    }
    if (code === '3D000' || /database .* does not exist/i.test(msg)) {
      return {
        code: code || '3D000',
        hint: 'Target database name does not exist (expected /postgres on Supabase).',
      };
    }
    if (code === 'ETIMEDOUT' || code === 'ECONNREFUSED' || /ETIMEDOUT|ECONNREFUSED/i.test(msg)) {
      if (hostKind === 'localhost') {
        return {
          code: code || 'ECONNREFUSED',
          hint: `DATABASE_URL points to localhost:${port || '5432'}, where no PostgreSQL server is running. Replace it with your Supabase Connect → Session pooler URI.`,
        };
      }
      if (hostKind === 'direct_supabase') {
        return {
          code: code || 'ECONNREFUSED',
          hint: `DATABASE_URL uses Supabase Direct connection (db.*.supabase.co:${port || '5432'}), which is blocked/IPv6-only here. Switch to Supabase Connect → Session pooler (*.pooler.supabase.com:5432).`,
        };
      }
      if (hostKind === 'pooler_supabase') {
        return {
          code: code || 'ECONNREFUSED',
          hint: `Supabase Pooler refused connection on port ${port || '5432'}. Check that your Supabase project is Active (not Paused) and try port 5432 (Session pooler) or 6543.`,
        };
      }
      return {
        code: code || 'ECONNREFUSED',
        hint: `PostgreSQL host refused connection on port ${port || '5432'}. Verify DATABASE_URL is your Supabase Connect → Session pooler URI and the Supabase project is Active.`,
      };
    }
  }
  const first = signals[0];
  return {
    code: first?.code || null,
    hint: 'Could not reach PostgreSQL using DATABASE_URL. Verify host, port, username, and password from Supabase Connect → Session pooler.',
  };
}

function sanitizePgConnectionStringForPool(connectionString: string): string {
  try {
    const parsed = new URL(connectionString);
    // pg-connection-string overwrites explicit `ssl: { rejectUnauthorized: false }` when `sslmode`
    // is present in the URI and emits a noisy SECURITY WARNING to stderr.
    parsed.searchParams.delete('sslmode');
    parsed.searchParams.delete('uselibpqcompat');
    return parsed.toString();
  } catch {
    return connectionString;
  }
}

function isLocalDatabaseConnection(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

function buildUnconfiguredPool(): Pool {
  const base = Object.create(Pool.prototype) as Pool;
  return new Proxy(base, {
    get(target, prop) {
      if (prop === 'query' || prop === 'connect') {
        return async () => {
          throw new DatabaseConfigurationError(
            'Supabase PostgreSQL DATABASE_URL is not configured. Add DATABASE_URL in Secrets.'
          );
        };
      }
      if (prop === 'end') {
        return async () => {};
      }
      if (prop === 'on') {
        return () => buildUnconfiguredPool();
      }
      return Reflect.get(target, prop, target);
    },
  });
}

export const createPool = (): Pool => {
  const connectionString = getDatabaseUrl();
  if (!connectionString) {
    return buildUnconfiguredPool();
  }

  if (global._postgresPool && global._postgresPoolConnectionString !== connectionString) {
    const stale = global._postgresPool;
    global._postgresPool = undefined;
    global._postgresPoolConnectionString = undefined;
    void stale.end().catch(() => {});
  }

  if (!global._postgresPool) {
    const isLocal = isLocalDatabaseConnection(connectionString);
    const poolConnStr = isLocal
      ? connectionString
      : sanitizePgConnectionStringForPool(connectionString);
    global._postgresPool = new Pool({
      connectionString: poolConnStr,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 15000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
    });
    global._postgresPoolConnectionString = connectionString;

    global._postgresPool.on('error', (err: Error & { code?: string }) => {
      const msg = (err?.message || '').replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, '[REDACTED_DB_URL]');
      const code = err?.code || '';
      const isIdleDisconnect =
        msg.includes('Connection terminated unexpectedly') ||
        code === 'ECONNRESET' ||
        code === 'EPIPE' ||
        code === 'ETIMEDOUT' ||
        code === '57P01';
      if (isIdleDisconnect) {
        return;
      }
      console.error('[SIDEQUEST DB] Unexpected pool client error:', code || msg);
    });
  }
  return global._postgresPool;
};

const poolProxy = new Proxy(Object.create(Pool.prototype) as Pool, {
  get(_target, prop) {
    const active = createPool();
    const value = Reflect.get(active, prop, active);
    return typeof value === 'function' ? value.bind(active) : value;
  },
});

export const db = drizzle(poolProxy, { schema });
