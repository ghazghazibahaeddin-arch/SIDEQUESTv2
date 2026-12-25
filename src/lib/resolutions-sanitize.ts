const REDACTION_PATTERNS: Array<{ re: RegExp; replacement: string }> = [
  { re: /https?:\/\/(?:discord|discordapp|canary\.discord|ptb\.discord)\.com\/api\/webhooks\/[^\s"'<>]+/gi, replacement: '[REDACTED_DISCORD_WEBHOOK]' },
  { re: /postgres(?:ql)?:\/\/[^\s"'<>]+/gi, replacement: '[REDACTED_DATABASE_URL]' },
  { re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, replacement: '[REDACTED_EMAIL]' },
  { re: /\b(?:sk|pk|whop|ghp|gho|xoxb|sqk|sq_)[A-Za-z0-9_-]{12,}\b/gi, replacement: '[REDACTED_SECRET]' },
  { re: /Bearer\s+[A-Za-z0-9._-]+/gi, replacement: 'Bearer [REDACTED]' },
  { re: /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g, replacement: '[REDACTED_IP]' },
  { re: /[A-Za-z]:\\Users\\[^\\\s]+/gi, replacement: 'C:\\Users\\[USER]' },
];

export function sanitizePublicResolutionText(input: string | null | undefined, maxLen = 2500): string {
  let out = String(input || '').trim();
  for (const rule of REDACTION_PATTERNS) {
    out = out.replace(rule.re, rule.replacement);
  }
  return out.slice(0, maxLen);
}
