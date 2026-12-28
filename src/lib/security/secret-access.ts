const SENSITIVE_KEY_RE =
  /(?:password|passwd|secret|token|api[_-]?key|ingest[_-]?key|webhook[_-]?url|license[_-]?key|encrypted[_-]?key[_-]?once|access[_-]?token|refresh[_-]?token|client[_-]?secret|service[_-]?role|private[_-]?key|bridge[_-]?token|session[_-]?cookie|authorization|cookie|hash$)/i;

/**
 * Projects only explicitly allowlisted keys from a record to prevent accidental
 * sensitive-column leakage from generic DB serialization.
 */
export function pickAllowlistedFields<T extends Record<string, unknown>, K extends keyof T>(
  source: T,
  allowedKeys: readonly K[]
): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const key of allowedKeys) {
    if (Object.prototype.hasOwnProperty.call(source, key)) {
      out[key] = source[key];
    }
  }
  return out;
}

/**
 * Recursively redacts secret/credential fields from structured metadata before logging or audit insertion.
 */
export function redactSensitiveFields(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value
      .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, '[REDACTED_DB_URL]')
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
      .replace(/SQDEV-[A-Z0-9-]+/g, '[REDACTED_LICENSE_KEY]');
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactSensitiveFields(item, depth + 1));
  }
  const src = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactSensitiveFields(v, depth + 1);
    }
  }
  return out;
}
