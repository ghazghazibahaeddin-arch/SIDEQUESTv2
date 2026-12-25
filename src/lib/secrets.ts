import crypto from 'node:crypto';

export type RuntimeEnvironmentMode = 'development' | 'test' | 'staging' | 'production';

export class SecretConfigurationError extends Error {
  public readonly secretName: string;
  public readonly statusCode = 503;

  constructor(secretName: string, message: string) {
    super(message);
    this.name = 'SecretConfigurationError';
    this.secretName = secretName;
  }
}

const WEAK_PLACEHOLDER_PATTERNS = [
  /^my_/i,
  /changeme/i,
  /placeholder/i,
  /replace[_-]?me/i,
  /^example/i,
  /^dev[-_]?secret/i,
  /^secret$/i,
  /^password$/i,
  /^123456(?:789(?:0)?)?$/,
  /^your[_-]/i,
];

/**
 * Trims whitespace and removes matching surrounding single/double quotes
 * if a user accidentally copied a quoted `.env` line into Secrets.
 */
export function stripWrappingQuotes(raw: string | undefined): string {
  let val = (raw || '').trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

export const DB_ENV_PRIORITY = [
  'SIDEQUEST_DATABASE_URL',
  'SUPABASE_POOLER_URL',
  'DATABASE_URL',
  'SUPABASE_DB_URL',
  'POSTGRES_URL',
] as const;

/**
 * Reads an environment variable, strips accidental surrounding single/double quotes,
 * trims whitespace, and returns empty string if the value is an obvious placeholder.
 */
export function readCleanSecretEnv(name: string): string {
  const val = stripWrappingQuotes(process.env[name]);
  if (!val) return '';
  for (const pat of WEAK_PLACEHOLDER_PATTERNS) {
    if (pat.test(val)) return '';
  }
  return val;
}

function getGlobalDevSecrets(): {
  session?: string;
  vault?: string;
  warnedSession?: boolean;
  warnedVault?: boolean;
} {
  const g = globalThis as {
    __sqDevSecrets?: {
      session?: string;
      vault?: string;
      warnedSession?: boolean;
      warnedVault?: boolean;
    };
  };
  if (!g.__sqDevSecrets) {
    g.__sqDevSecrets = {};
  }
  return g.__sqDevSecrets;
}

export const VALID_SIDEQUEST_ENVS = ['development', 'staging', 'production'] as const;
export type ValidSidequestEnv = (typeof VALID_SIDEQUEST_ENVS)[number];

export function validateSidequestEnv(): {
  valid: boolean;
  mode: RuntimeEnvironmentMode;
  explicitValue: string | null;
  reason?: string;
} {
  const rawExplicit = stripWrappingQuotes(process.env.SIDEQUEST_ENV);
  const explicit = rawExplicit.toLowerCase();
  const nodeEnv = stripWrappingQuotes(process.env.NODE_ENV).toLowerCase();

  if (explicit) {
    if (explicit === 'development' || explicit === 'staging' || explicit === 'production') {
      return { valid: true, mode: explicit, explicitValue: explicit };
    }
    return {
      valid: false,
      mode: nodeEnv === 'production' ? 'production' : nodeEnv === 'test' ? 'test' : 'development',
      explicitValue: rawExplicit,
      reason: `Invalid SIDEQUEST_ENV "${rawExplicit}". Allowed values: development, staging, production.`,
    };
  }

  if (nodeEnv === 'production') {
    const appUrl = stripWrappingQuotes(
      process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL
    ).toLowerCase();
    if (appUrl.includes('ais-pre-') || appUrl.includes('staging')) {
      return { valid: true, mode: 'staging', explicitValue: null };
    }
    return { valid: true, mode: 'production', explicitValue: null };
  }

  if (nodeEnv === 'test') {
    return { valid: true, mode: 'test', explicitValue: null };
  }

  return { valid: true, mode: 'development', explicitValue: null };
}

export function assertValidSidequestEnv(): ValidSidequestEnv | 'test' {
  const check = validateSidequestEnv();
  if (!check.valid) {
    throw new SecretConfigurationError('SIDEQUEST_ENV', check.reason || 'Invalid SIDEQUEST_ENV value.');
  }
  return check.mode;
}

export function getRuntimeEnvironmentMode(): RuntimeEnvironmentMode {
  return assertValidSidequestEnv();
}

export function isStrictRuntime(): boolean {
  if (stripWrappingQuotes(process.env.STRICT_SECRET_VALIDATION).toLowerCase() === 'true') return true;
  const mode = getRuntimeEnvironmentMode();
  return mode === 'staging' || mode === 'production';
}

export function validateSecretStrength(
  secretName: string,
  rawValue: string | undefined,
  options: { minLength?: number; requireHex64OrStrongPassphrase?: boolean } = {}
): { valid: boolean; value: string; reason?: string } {
  const value = stripWrappingQuotes(rawValue);
  const minLength = options.minLength ?? 32;

  if (!value) {
    return { valid: false, value: '', reason: `${secretName} is not set.` };
  }

  for (const pat of WEAK_PLACEHOLDER_PATTERNS) {
    if (pat.test(value)) {
      return { valid: false, value: '', reason: `${secretName} uses a placeholder or weak value.` };
    }
  }

  const isHex64 = /^[0-9a-fA-F]{64}$/.test(value);
  if (options.requireHex64OrStrongPassphrase && isHex64) {
    const distinctHexChars = new Set(value.toLowerCase()).size;
    if (distinctHexChars < 6) {
      return { valid: false, value: '', reason: `${secretName} hex key lacks sufficient entropy.` };
    }
    return { valid: true, value };
  }

  if (value.length < minLength) {
    return {
      valid: false,
      value: '',
      reason: `${secretName} must be at least ${minLength} characters long (received ${value.length}).`,
    };
  }

  const distinctChars = new Set(value).size;
  if (distinctChars < 8) {
    return { valid: false, value: '', reason: `${secretName} has insufficient character entropy.` };
  }

  return { valid: true, value };
}

/**
 * Resolves the dedicated HMAC signing secret for OAuth states and `sq_session` cookies.
 * - Staging / Production: requires persistent, strong `SESSION_SECRET` (>= 32 chars). Never falls back to `GEMINI_API_KEY` or ephemeral secrets.
 * - Local Dev / Test: uses `SESSION_SECRET` if configured, or a documented local-only process-ephemeral secret.
 */
export function getSessionSigningSecret(): string {
  const strict = isStrictRuntime();
  const raw = process.env.SESSION_SECRET;
  const check = validateSecretValueWithStrictness('SESSION_SECRET', raw, strict, false);
  if (check.valid) {
    return check.value;
  }

  if (strict) {
    throw new SecretConfigurationError(
      'SESSION_SECRET',
      check.reason || 'SESSION_SECRET must be configured with >= 32 characters in Staging/Production.'
    );
  }

  if (stripWrappingQuotes(raw)) {
    throw new SecretConfigurationError(
      'SESSION_SECRET',
      check.reason || 'Configured SESSION_SECRET failed strength validation.'
    );
  }

  const devStore = getGlobalDevSecrets();
  if (!devStore.session) {
    devStore.session = crypto.randomBytes(32).toString('hex');
  }
  if (!devStore.warnedSession && getRuntimeEnvironmentMode() === 'development') {
    devStore.warnedSession = true;
    console.warn(
      '[SIDEQUEST DEV] SESSION_SECRET is unset; using a local-only ephemeral development signing secret. Sessions will invalidate on restart.'
    );
  }
  return devStore.session;
}

/**
 * Resolves the dedicated AES-256-GCM encryption & upload grant secret.
 * - Staging / Production: requires persistent `INTEGRATION_ENCRYPTION_KEY` (64 hex chars or >= 32-char strong secret).
 *   Never silently generates a random key (which would permanently lose decryptability of stored tokens) and never falls back to `GEMINI_API_KEY`.
 * - Local Dev / Test: uses `INTEGRATION_ENCRYPTION_KEY` if configured, or a documented local-only dev secret.
 */
export function getIntegrationEncryptionSecret(): string {
  const strict = isStrictRuntime();
  const raw = process.env.INTEGRATION_ENCRYPTION_KEY;
  const check = validateSecretValueWithStrictness('INTEGRATION_ENCRYPTION_KEY', raw, strict, true);
  if (check.valid) {
    return check.value;
  }

  if (strict) {
    throw new SecretConfigurationError(
      'INTEGRATION_ENCRYPTION_KEY',
      check.reason ||
        'INTEGRATION_ENCRYPTION_KEY must be configured (64 hex chars or >= 32 chars) in Staging/Production.'
    );
  }

  if (stripWrappingQuotes(raw)) {
    throw new SecretConfigurationError(
      'INTEGRATION_ENCRYPTION_KEY',
      check.reason || 'Configured INTEGRATION_ENCRYPTION_KEY failed strength validation.'
    );
  }

  const devStore = getGlobalDevSecrets();
  if (!devStore.vault) {
    devStore.vault = crypto.randomBytes(32).toString('hex');
  }
  if (!devStore.warnedVault && getRuntimeEnvironmentMode() === 'development') {
    devStore.warnedVault = true;
    console.warn(
      '[SIDEQUEST DEV] INTEGRATION_ENCRYPTION_KEY is unset; using a local-only ephemeral development vault key.'
    );
  }
  return devStore.vault;
}

function validateSecretValueWithStrictness(
  name: string,
  raw: string | undefined,
  strict: boolean,
  requireHex64OrStrongPassphrase: boolean
) {
  return validateSecretStrength(name, raw, {
    minLength: strict ? 32 : 16,
    requireHex64OrStrongPassphrase,
  });
}

export function getSecretConfigurationStatus() {
  const envCheck = validateSidequestEnv();
  const mode = envCheck.mode;
  const strict =
    stripWrappingQuotes(process.env.STRICT_SECRET_VALIDATION).toLowerCase() === 'true' ||
    !envCheck.valid ||
    mode === 'staging' ||
    mode === 'production';
  const sessionCheck = validateSecretStrength('SESSION_SECRET', process.env.SESSION_SECRET, {
    minLength: 32,
  });
  const vaultCheck = validateSecretStrength(
    'INTEGRATION_ENCRYPTION_KEY',
    process.env.INTEGRATION_ENCRYPTION_KEY,
    { minLength: 32, requireHex64OrStrongPassphrase: true }
  );

  const rawSupabaseUrl = stripWrappingQuotes(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const supabaseUrlConfigured = Boolean(
    rawSupabaseUrl &&
      /^https?:\/\//i.test(rawSupabaseUrl) &&
      !WEAK_PLACEHOLDER_PATTERNS.some((p) => p.test(rawSupabaseUrl))
  );

  const rawSupabasePub = stripWrappingQuotes(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  const supabasePublishableKeyConfigured = Boolean(
    rawSupabasePub &&
      rawSupabasePub.length >= 20 &&
      !WEAK_PLACEHOLDER_PATTERNS.some((p) => p.test(rawSupabasePub))
  );

  const rawSupabaseSecret = stripWrappingQuotes(process.env.SUPABASE_SECRET_KEY);
  const supabaseSecretKeyConfigured = Boolean(
    rawSupabaseSecret &&
      rawSupabaseSecret.length >= 20 &&
      !WEAK_PLACEHOLDER_PATTERNS.some((p) => p.test(rawSupabaseSecret))
  );

  const databaseUrlConfigured = DB_ENV_PRIORITY.some((envName) => {
    const rawDbUrl = stripWrappingQuotes(process.env[envName]);
    if (!rawDbUrl) return false;
    const dbSchemeMatches = rawDbUrl.match(/postgres(?:ql)?:\/\//gi);
    if (!dbSchemeMatches || dbSchemeMatches.length !== 1) return false;
    if (
      rawDbUrl.includes('[YOUR-PASSWORD]') ||
      rawDbUrl.includes('YOUR_PASSWORD') ||
      WEAK_PLACEHOLDER_PATTERNS.some((p) => p.test(rawDbUrl))
    ) {
      return false;
    }
    try {
      const parsedDb = new URL(rawDbUrl);
      return Boolean(parsedDb.hostname) && !/postgres(?:ql)?:\/\//i.test(parsedDb.pathname);
    } catch {
      return false;
    }
  });

  const rawAppUrl = readCleanSecretEnv('APP_URL');
  let appUrlConfigured = false;
  if (rawAppUrl && /^https?:\/\//i.test(rawAppUrl)) {
    try {
      const parsedAppUrl = new URL(rawAppUrl);
      appUrlConfigured = Boolean(parsedAppUrl.hostname);
    } catch {
      appUrlConfigured = false;
    }
  }

  return {
    mode,
    strict,
    sidequestEnvValid: envCheck.valid,
    sidequestEnvExplicit: envCheck.explicitValue,
    sidequestEnvError: envCheck.reason || null,
    sessionSecretConfigured: sessionCheck.valid,
    integrationEncryptionKeyConfigured: vaultCheck.valid,
    supabaseUrlConfigured,
    supabasePublishableKeyConfigured,
    supabaseSecretKeyConfigured,
    databaseUrlConfigured,
    appUrlConfigured,
    geminiApiKeyConfigured: Boolean(readCleanSecretEnv('GEMINI_API_KEY')),
  };
}
