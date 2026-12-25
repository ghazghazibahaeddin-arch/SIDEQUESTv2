/**
 * Formats and logs operational errors cleanly as single-line redacted summaries
 * so server logs stay readable and never expose database URLs or Bearer secrets.
 */
export function formatSafeError(err: unknown): string {
  if (err === null || err === undefined) return 'Unknown error';
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
      ? err
      : typeof err === 'object' && 'message' in err
      ? String((err as { message?: unknown }).message || 'Unknown error')
      : String(err);

  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '').trim()
      : '';

  const sanitized = rawMessage
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, '[REDACTED_DB_URL]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);

  return code ? `[${code}] ${sanitized}` : sanitized || 'Unknown error';
}

export function logRouteError(context: string, err: unknown): void {
  console.error(`[SIDEQUEST] ${context}: ${formatSafeError(err)}`);
}
