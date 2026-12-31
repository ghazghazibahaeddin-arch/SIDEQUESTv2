import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { sanitizeHttpUrl } from './url-safety.ts';

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const MAX_EVIDENCE_DATA_URL_LEN = 450_000;

/** Default JSON body byte ceiling (1 MiB) — comfortably allows evidence images while bounding memory exhaustion. */
export const DEFAULT_JSON_BODY_MAX_BYTES = 1_024 * 1024;

export class PayloadTooLargeError extends Error {
  public readonly code = 'PAYLOAD_TOO_LARGE' as const;
  public readonly httpStatus = 413 as const;

  constructor(maxBytes: number) {
    super(`Request payload exceeds maximum allowed size (${maxBytes} bytes).`);
    this.name = 'PayloadTooLargeError';
  }
}

async function readBoundedJsonText(req: Request, maxBytes: number): Promise<string> {
  const declaredLen = Number(req.headers.get('content-length') || '');
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    throw new PayloadTooLargeError(maxBytes);
  }

  if (!req.body) {
    const text = await req.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
    return text;
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new PayloadTooLargeError(maxBytes);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

export interface ParseJsonBodyOptions {
  maxBytes?: number;
  /** When `'throw'`, oversized bodies throw `PayloadTooLargeError` (httpStatus: 413). Default `'null'` preserves legacy callers. */
  onTooLarge?: 'null' | 'throw';
}

export type ParseJsonBodyResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: 400 | 413; error: string };

export async function parseJsonBodyResult<T extends Record<string, unknown> = Record<string, any>>(
  req: Request,
  options?: Pick<ParseJsonBodyOptions, 'maxBytes'>
): Promise<ParseJsonBodyResult<T>> {
  const maxBytes =
    typeof options?.maxBytes === 'number' && Number.isFinite(options.maxBytes) && options.maxBytes > 0
      ? Math.trunc(options.maxBytes)
      : DEFAULT_JSON_BODY_MAX_BYTES;

  let rawText: string;
  try {
    rawText = await readBoundedJsonText(req, maxBytes);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return {
        ok: false,
        status: 413,
        error: err.message,
      };
    }
    return { ok: false, status: 400, error: 'Invalid JSON request body' };
  }

  try {
    const data = JSON.parse(rawText);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, status: 400, error: 'Invalid JSON request body' };
    }
    return { ok: true, data: data as T };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON request body' };
  }
}

export async function parseJsonBody<T extends Record<string, unknown> = Record<string, any>>(
  req: Request,
  options?: ParseJsonBodyOptions
): Promise<T | null> {
  const result = await parseJsonBodyResult<T>(req, options);
  if (result.ok) {
    return result.data;
  }
  if (result.status === 413 && options?.onTooLarge === 'throw') {
    throw new PayloadTooLargeError(
      typeof options?.maxBytes === 'number' && Number.isFinite(options.maxBytes) && options.maxBytes > 0
        ? Math.trunc(options.maxBytes)
        : DEFAULT_JSON_BODY_MAX_BYTES
    );
  }
  return null;
}

export function parsePositiveInt(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isSafeInteger(val) && val > 0 ? val : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const num = Number(trimmed);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
  }
  return null;
}

export { sanitizeHttpUrl } from './url-safety.ts';

export { SEMVER_VALID_RE, isValidSemVer } from './semver.ts';

function isDisallowedIpv4Tuple(octets: number[]): boolean {
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = octets;
  return (
    a === 0 || // 0.0.0.0/8
    a === 10 || // 10.0.0.0/8
    a === 127 || // 127.0.0.0/8 loopback
    (a === 169 && b === 254) || // 169.254.0.0/16 link-local & cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12
    (a === 192 && b === 168) || // 192.168.0.0/16
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 CGNAT
    a >= 224 // multicast & reserved
  );
}

function parseIpv6Hextets(rawIpv6: string): number[] | null {
  const withoutZone = rawIpv6.split('%')[0];
  let work = withoutZone;

  // Handle dotted-quad tail (e.g., ::ffff:127.0.0.1 or 0:0:0:0:0:ffff:10.0.0.1)
  const lastColon = work.lastIndexOf(':');
  const tail = lastColon >= 0 ? work.slice(lastColon + 1) : '';
  if (tail.includes('.')) {
    const ipv4Match = tail.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!ipv4Match) return null;
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return null;
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    work = `${work.slice(0, lastColon)}:${high}:${low}`;
  }

  const halves = work.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const totalExplicit = left.length + right.length;
  if (halves.length === 1 && totalExplicit !== 8) return null;
  if (halves.length === 2 && totalExplicit > 7) return null;

  const missingZeros = halves.length === 2 ? 8 - totalExplicit : 0;
  const hexGroups = [...left, ...Array(missingZeros).fill('0'), ...right];
  if (hexGroups.length !== 8) return null;

  const hextets: number[] = [];
  for (const g of hexGroups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    hextets.push(Number.parseInt(g, 16));
  }
  return hextets;
}

export function isDisallowedIpOrHostname(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain')
  ) {
    return true;
  }

  // Reject single-integer / hex / octal obfuscated IPv4 literals (e.g., 2130706433, 0x7f000001)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return true;
  }

  // IPv4 literal check (also reject octal/leading-zero obfuscated octets like 0177.0.0.1)
  const ipv4Match = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4Match) {
    const rawParts = ipv4Match.slice(1);
    if (rawParts.some((p) => (p.length > 1 && p.startsWith('0')) || p.length > 3)) {
      return true;
    }
    const octets = rawParts.map(Number);
    if (isDisallowedIpv4Tuple(octets)) {
      return true;
    }
  }

  // Full IPv6 normalization check: loopback ::1, unspecified ::, ULA fc00::/7, link-local fe80::/10,
  // multicast ff00::/8, NAT64 64:ff9b::/96, IPv4-mapped ::ffff:0:0/96, IPv4-compatible ::/96
  if (host.includes(':')) {
    const hextets = parseIpv6Hextets(host);
    if (!hextets) return true;

    const allZero = hextets.every((h) => h === 0);
    if (allZero) return true; // ::

    const isLoopback = hextets.slice(0, 7).every((h) => h === 0) && hextets[7] === 1;
    if (isLoopback) return true; // ::1

    const first = hextets[0];
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast

    const isIpv4Mapped =
      hextets.slice(0, 5).every((h) => h === 0) && hextets[5] === 0xffff;
    const isIpv4Compatible =
      hextets.slice(0, 6).every((h) => h === 0) && (hextets[6] !== 0 || hextets[7] > 1);
    const isNat64 =
      first === 0x0064 && hextets[1] === 0xff9b && hextets.slice(2, 6).every((h) => h === 0);

    if (isIpv4Mapped || isIpv4Compatible || isNat64) {
      const embeddedV4 = [
        (hextets[6] >> 8) & 0xff,
        hextets[6] & 0xff,
        (hextets[7] >> 8) & 0xff,
        hextets[7] & 0xff,
      ];
      if (isDisallowedIpv4Tuple(embeddedV4)) return true;
    }
  }

  return false;
}

/**
 * Validates external webhook / agent URLs and blocks loopback, RFC1918 private networks,
 * cloud metadata IPs (169.254.169.254), and embedded URL credentials to prevent SSRF.
 */
export function isSafeExternalWebhookUrl(raw: unknown, maxLen = 400): string | null {
  const cleaned = sanitizeHttpUrl(raw, maxLen);
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.username || parsed.password) return null;
    if (isDisallowedIpOrHostname(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Resolves DNS A/AAAA records for an external URL and rejects any domain whose resolved
 * IP addresses belong to loopback, RFC1918 private, CGNAT, link-local, or cloud metadata ranges.
 */
export async function resolveAndVerifyExternalUrl(raw: unknown, maxLen = 400): Promise<string | null> {
  const cleaned = isSafeExternalWebhookUrl(raw, maxLen);
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned);
    const host = parsed.hostname.replace(/^\[|\]$/g, '');
    const records = await dns.lookup(host, { all: true });
    if (!Array.isArray(records) || records.length === 0) {
      return null;
    }
    for (const rec of records) {
      if (isDisallowedIpOrHostname(rec.address)) {
        return null;
      }
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export interface PinnedFetchResult {
  ok: boolean;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  text: () => Promise<string>;
  json: <T = unknown>() => Promise<T>;
}

/**
 * Resolves DNS once, validates ALL returned records are public/non-private, and performs the
 * HTTP(S) request using a custom `lookup` callback pinned strictly to the validated IP address.
 */
export async function safePinnedFetch(
  rawUrl: unknown,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    maxResponseBytes?: number;
    maxUrlLen?: number;
  } = {}
): Promise<PinnedFetchResult> {
  const cleaned = isSafeExternalWebhookUrl(rawUrl, options.maxUrlLen ?? 400);
  if (!cleaned) {
    throw new Error('Blocked unsafe or invalid external URL.');
  }
  const parsed = new URL(cleaned);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http/https protocols are permitted.');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  const records = await dns.lookup(host, { all: true });
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error('External host did not resolve to any IP address.');
  }
  for (const rec of records) {
    if (isDisallowedIpOrHostname(rec.address)) {
      throw new Error('External host resolves to a disallowed private or local address.');
    }
  }
  const pinned = records[0];
  const family = pinned.family === 6 ? 6 : 4;
  const timeoutMs = Math.max(500, Math.min(options.timeoutMs ?? 15_000, 30_000));
  const maxBytes = Math.max(1024, Math.min(options.maxResponseBytes ?? 256_000, 2_000_000));
  const transport = parsed.protocol === 'https:' ? https : http;
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
  const method = (options.method || 'GET').toUpperCase();
  const reqHeaders: Record<string, string> = {
    ...(options.headers || {}),
    Host: parsed.host,
  };
  if (options.body !== undefined && reqHeaders['Content-Length'] === undefined && reqHeaders['content-length'] === undefined) {
    reqHeaders['Content-Length'] = String(Buffer.byteLength(options.body, 'utf8'));
  }

  return await new Promise<PinnedFetchResult>((resolve, reject) => {
    let settled = false;
    const fail = (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    const req = transport.request(
      {
        protocol: parsed.protocol,
        hostname: host,
        port,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: reqHeaders,
        servername: parsed.protocol === 'https:' ? host : undefined,
        lookup: (
          _hostname: string,
          opts: unknown,
          cb: (err: NodeJS.ErrnoException | null, address: string | Array<{ address: string; family: number }>, fam?: number) => void
        ) => {
          const allRequested = Boolean(opts && typeof opts === 'object' && (opts as { all?: boolean }).all);
          if (allRequested) {
            cb(null, [{ address: pinned.address, family }]);
          } else {
            cb(null, pinned.address, family);
          }
        },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          req.destroy();
          fail(new Error(`External webhook redirect (HTTP ${status}) is blocked.`));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            res.destroy();
            req.destroy();
            fail(new Error('External response exceeded maximum allowed size.'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          const bodyStr = Buffer.concat(chunks).toString('utf8');
          const outHeaders: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === 'string') outHeaders[k.toLowerCase()] = v;
            else if (Array.isArray(v)) outHeaders[k.toLowerCase()] = v.join(', ');
          }
          resolve({
            ok: status >= 200 && status < 300,
            status,
            statusText: res.statusMessage || '',
            headers: outHeaders,
            text: async () => bodyStr,
            json: async <T = unknown>() => JSON.parse(bodyStr) as T,
          });
        });
        res.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`External request timed out after ${timeoutMs}ms.`));
    });
    req.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));

    if (options.body !== undefined) {
      req.write(options.body, 'utf8');
    }
    req.end();
  });
}

export function isSafeImageDataUrl(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  if (raw.length > MAX_EVIDENCE_DATA_URL_LEN) return false;
  return SAFE_IMAGE_DATA_URL_RE.test(raw.trim());
}

export function sanitizeEvidenceItem(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (isSafeImageDataUrl(trimmed)) {
    return trimmed;
  }
  return sanitizeHttpUrl(trimmed, 600);
}

export function sanitizeEvidenceList(raw: unknown, maxItems = 5): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const safe = sanitizeEvidenceItem(item);
    if (safe && !out.includes(safe)) {
      out.push(safe);
    }
    if (out.length >= maxItems) break;
  }
  return out;
}
