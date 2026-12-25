const PLACEHOLDER_PREFIX_RE = /^(my_|placeholder|changeme|example|your[_-])/i;

function stripWrappingQuotes(raw: string | undefined): string {
  let val = (raw || '').trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

export function isCleanSupabaseUrl(raw: string | undefined): string {
  const val = stripWrappingQuotes(raw).replace(/\/+$/, '');
  if (!val || PLACEHOLDER_PREFIX_RE.test(val)) return '';
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

export function isCleanSupabaseKey(raw: string | undefined): string {
  const val = stripWrappingQuotes(raw);
  if (!val || PLACEHOLDER_PREFIX_RE.test(val) || val.length < 20) return '';
  return val;
}

export function getSupabasePublicConfig(): {
  url: string;
  publishableKey: string;
  configured: boolean;
  missingEnvVars: string[];
} {
  const url = isCleanSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const publishableKey = isCleanSupabaseKey(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  return {
    url,
    publishableKey,
    configured: Boolean(url && publishableKey),
    missingEnvVars: [
      ...(!url ? ['NEXT_PUBLIC_SUPABASE_URL'] : []),
      ...(!publishableKey ? ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'] : []),
    ],
  };
}
