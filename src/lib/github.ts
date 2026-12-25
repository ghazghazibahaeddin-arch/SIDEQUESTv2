import crypto from 'node:crypto';
import { readCleanSecretEnv, stripWrappingQuotes } from './secrets.ts';

export interface GitHubAppConfig {
  appId: string;
  slug: string;
  slugValid: boolean;
  slugError?: string;
  privateKey: string;
  configured: boolean;
  keyValid: boolean;
  keyError?: string;
  missingEnvVars: string[];
}

export interface GitHubRepoPermissions {
  admin: boolean;
  maintain: boolean;
  push: boolean;
  pull: boolean;
}

export interface GitHubRepoSummary {
  id: number;
  fullName: string;
  isPrivate: boolean;
  stars: number;
  openIssues: number;
  htmlUrl: string;
  defaultBranch: string;
  permissions: GitHubRepoPermissions;
  canWrite: boolean;
  source: 'github_app' | 'oauth';
  installationId: number | null;
}

export function normalizeGitHubAppSlug(raw: string | undefined): {
  slug: string;
  valid: boolean;
  error?: string;
} {
  let val = stripWrappingQuotes(raw).replace(/^GITHUB_APP_SLUG\s*=\s*/i, '').trim();
  if (!val || /^(my_|placeholder|changeme|example|your[_-])/i.test(val)) {
    return { slug: '', valid: true };
  }
  const appsUrlMatch = val.match(
    /^https?:\/\/(?:www\.)?github\.com\/(?:(?:organizations\/[^/]+\/)?settings\/apps|apps)\/([a-z0-9-]+)(?:\/.*)?$/i
  );
  const candidate = (appsUrlMatch ? appsUrlMatch[1] : val).replace(/^@+/, '').trim();
  if (/^https?:\/\//i.test(candidate) || candidate.includes('/')) {
    return {
      slug: '',
      valid: false,
      error:
        'GITHUB_APP_SLUG must be your GitHub App URL slug (e.g. sidequest-network from https://github.com/apps/sidequest-network), not a repository URL.',
    };
  }
  if (!/^[a-z0-9](?:[a-z0-9-]{0,36}[a-z0-9])?$/i.test(candidate)) {
    return {
      slug: '',
      valid: false,
      error: 'GITHUB_APP_SLUG contains invalid characters (only letters, numbers, and hyphens allowed).',
    };
  }
  return { slug: candidate.toLowerCase(), valid: true };
}

export function normalizePemPrivateKey(raw: string): string {
  let val = stripWrappingQuotes(raw);
  val = stripWrappingQuotes(val)
    .replace(/^GITHUB_APP_PRIVATE_KEY(?:_BASE64)?\s*=\s*/i, '')
    .replace(/^GITHUB_PRIVATE_KEY\s*=\s*/i, '');
  val = stripWrappingQuotes(val).trim();
  if (!val || /^(my_|placeholder|changeme|example|your[_-])/i.test(val)) {
    return '';
  }

  // Unescape JSON-escaped quotes if pasted from JSON
  if (val.includes('\\"') || val.includes("\\'")) {
    val = val.replace(/\\"/g, '"').replace(/\\'/g, "'");
    val = stripWrappingQuotes(val).trim();
  }

  // Decode URL-encoded newlines/characters if present (%0A / %0D / %2B / %2F)
  if (!val.includes('\n') && /%[0-9a-f]{2}/i.test(val)) {
    try {
      const decodedUrl = decodeURIComponent(val).trim();
      if (decodedUrl.includes('-----BEGIN ') || /^[A-Za-z0-9+/_=\s-]{80,}$/.test(decodedUrl)) {
        val = decodedUrl;
      }
    } catch {
      // Ignore malformed percent escapes
    }
  }

  // Handle base64 / base64url-encoded PEM blobs (including double-base64) or DER PKCS#1/PKCS#8 keys
  for (let pass = 0; pass < 2; pass++) {
    if (val.includes('-----BEGIN ')) break;
    const strippedB64 = val.replace(/^["'\s]+|["'\s]+$/g, '');
    if (!/^[A-Za-z0-9+/_=\s-]{80,}$/.test(strippedB64)) break;
    const compact = strippedB64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    const padded =
      compact.length % 4 === 0 ? compact : compact + '='.repeat(4 - (compact.length % 4));
    try {
      const buf = Buffer.from(padded, 'base64');
      const decoded = stripWrappingQuotes(buf.toString('utf8')).trim();
      if (decoded.includes('-----BEGIN ')) {
        val = decoded;
        break;
      }
      if (/^[A-Za-z0-9+/_=\s-]{80,}$/.test(decoded)) {
        val = decoded;
        continue;
      }
      for (const type of ['pkcs1', 'pkcs8'] as const) {
        try {
          const keyObj = crypto.createPrivateKey({ key: buf, format: 'der', type });
          return String(keyObj.export({ type: 'pkcs1', format: 'pem' }));
        } catch {
          // Try next DER key format
        }
      }
    } catch {
      // Ignore invalid base64
    }
    break;
  }

  val = val
    .replace(/\\\\r\\\\n/g, '\n')
    .replace(/\\\\n/g, '\n')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  // Extract PEM block cleanly even if surrounded by comments, quotes, or single-line collapsed whitespace
  const pemBlockMatch = val.match(
    /(-{3,5}BEGIN [A-Z0-9 ]+-{3,5})([\s\S]+?)(-{3,5}END [A-Z0-9 ]+-{3,5})/
  );
  if (pemBlockMatch) {
    const [, rawHeader, bodyRaw, rawFooter] = pemBlockMatch;
    const header = rawHeader.replace(/^-+/, '-----').replace(/-+$/, '-----');
    const footer = rawFooter.replace(/^-+/, '-----').replace(/-+$/, '-----');
    const compactBody = bodyRaw.replace(/[\s\\,;|"']+/g, '');
    if (compactBody.length > 0 && /^[A-Za-z0-9+/=]+$/.test(compactBody)) {
      const wrapped = compactBody.match(/.{1,64}/g)?.join('\n') || compactBody;
      return `${header}\n${wrapped}\n${footer}\n`;
    }
  }

  return val;
}

export interface GitHubPrivateKeyCandidate {
  source: 'GITHUB_APP_PRIVATE_KEY' | 'GITHUB_APP_PRIVATE_KEY_BASE64' | 'GITHUB_PRIVATE_KEY';
  pem: string;
  keyType: string | null;
  publicKeySha256: string;
}

function getVerifiedKeyCache(): { appId?: string; publicKeySha256?: string; clockOffsetSec?: number } {
  const g = globalThis as {
    __sqGithubAppCache?: { appId?: string; publicKeySha256?: string; clockOffsetSec?: number };
  };
  if (!g.__sqGithubAppCache) {
    g.__sqGithubAppCache = {};
  }
  return g.__sqGithubAppCache;
}

function inspectPrivateKeyMetadata(
  pem: string
): { valid: boolean; keyType: string | null; publicKeySha256: string | null } {
  if (!pem) return { valid: false, keyType: null, publicKeySha256: null };
  try {
    const privObj = crypto.createPrivateKey(pem);
    const keyType = privObj.asymmetricKeyType || null;
    const pubKeyObj = crypto.createPublicKey(privObj);
    const pubDer = pubKeyObj.export({ type: 'spki', format: 'der' });
    const publicKeySha256 = `SHA256:${crypto
      .createHash('sha256')
      .update(pubDer)
      .digest('base64')
      .replace(/=+$/, '')}`;
    return { valid: true, keyType, publicKeySha256 };
  } catch {
    return { valid: false, keyType: null, publicKeySha256: null };
  }
}

export interface InvalidPrivateKeyDetail {
  source: string;
  reason: string;
  charLength: number;
  hasBeginHeader: boolean;
  hasEndFooter: boolean;
}

function diagnoseInvalidPrivateKeyShape(
  source: string,
  raw: string | undefined,
  normalized: string
): InvalidPrivateKeyDetail {
  const trimmed = String(raw || '').trim();
  const hasBeginHeader = /-{3,5}BEGIN [A-Z0-9 ]+-{3,5}/.test(normalized) || /BEGIN .*PRIVATE KEY/.test(trimmed);
  const hasEndFooter = /-{3,5}END [A-Z0-9 ]+-{3,5}/.test(normalized) || /END .*PRIVATE KEY/.test(trimmed);

  let reason = 'unparseable_rsa_key';
  if (/OPENSSH PRIVATE KEY/i.test(trimmed) || /^ssh-(rsa|ed25519)/i.test(trimmed)) {
    reason = 'ssh_key_not_github_app_pem';
  } else if (/ENCRYPTED PRIVATE KEY/i.test(trimmed)) {
    reason = 'encrypted_private_key_not_supported';
  } else if (hasBeginHeader && !hasEndFooter) {
    reason = 'truncated_missing_end_footer';
  } else if (!hasBeginHeader && trimmed.length < 100) {
    reason = 'too_short_or_wrong_secret_type';
  } else if (hasBeginHeader && hasEndFooter) {
    reason = 'corrupted_pem_body_or_asn1';
  } else {
    reason = 'not_pem_or_valid_base64_der';
  }

  return {
    source,
    reason,
    charLength: trimmed.length,
    hasBeginHeader,
    hasEndFooter,
  };
}

export function collectGitHubAppPrivateKeyCandidates(): {
  candidates: GitHubPrivateKeyCandidate[];
  hasAnyRawValue: boolean;
  invalidSources: string[];
  invalidSourceDetails: InvalidPrivateKeyDetail[];
} {
  const rawEntries: Array<{
    source: 'GITHUB_APP_PRIVATE_KEY_BASE64' | 'GITHUB_APP_PRIVATE_KEY' | 'GITHUB_PRIVATE_KEY';
    raw: string | undefined;
  }> = [
    { source: 'GITHUB_APP_PRIVATE_KEY_BASE64', raw: process.env.GITHUB_APP_PRIVATE_KEY_BASE64 },
    { source: 'GITHUB_APP_PRIVATE_KEY', raw: process.env.GITHUB_APP_PRIVATE_KEY },
    { source: 'GITHUB_PRIVATE_KEY', raw: process.env.GITHUB_PRIVATE_KEY },
  ];

  const candidates: GitHubPrivateKeyCandidate[] = [];
  const invalidSources: string[] = [];
  const invalidSourceDetails: InvalidPrivateKeyDetail[] = [];
  let hasAnyRawValue = false;

  for (const entry of rawEntries) {
    const normalized = normalizePemPrivateKey(entry.raw || '');
    if (!normalized) continue;
    hasAnyRawValue = true;
    const meta = inspectPrivateKeyMetadata(normalized);
    if (meta.valid && meta.publicKeySha256) {
      candidates.push({
        source: entry.source,
        pem: normalized,
        keyType: meta.keyType,
        publicKeySha256: meta.publicKeySha256,
      });
    } else {
      invalidSources.push(entry.source);
      invalidSourceDetails.push(diagnoseInvalidPrivateKeyShape(entry.source, entry.raw, normalized));
    }
  }

  return { candidates, hasAnyRawValue, invalidSources, invalidSourceDetails };
}

export function getGitHubAppConfig(): GitHubAppConfig {
  const appId = readCleanSecretEnv('GITHUB_APP_ID');
  const overrideSlugCheck = normalizeGitHubAppSlug(process.env.SIDEQUEST_GITHUB_APP_SLUG);
  const primarySlugCheck = normalizeGitHubAppSlug(process.env.GITHUB_APP_SLUG);
  const slugCheck = overrideSlugCheck.slug ? overrideSlugCheck : primarySlugCheck;

  const { candidates, hasAnyRawValue } = collectGitHubAppPrivateKeyCandidates();
  const cache = getVerifiedKeyCache();
  const preferredCandidate =
    (cache.appId === appId && cache.publicKeySha256
      ? candidates.find((c) => c.publicKeySha256 === cache.publicKeySha256)
      : undefined) || candidates[0];

  const privateKey = preferredCandidate?.pem || '';
  const keyValid = Boolean(preferredCandidate);

  const missingEnvVars: string[] = [];
  if (!appId || !/^\d+$/.test(appId)) missingEnvVars.push('GITHUB_APP_ID');
  if (!slugCheck.valid) missingEnvVars.push('GITHUB_APP_SLUG');
  if (!hasAnyRawValue && !keyValid) missingEnvVars.push('GITHUB_APP_PRIVATE_KEY_BASE64');

  let keyError: string | undefined;
  if (hasAnyRawValue && !keyValid) {
    keyError =
      'GITHUB_APP_PRIVATE_KEY_BASE64 could not be parsed as a valid RSA private key. Base64-encode the downloaded .pem file from GitHub App Settings → Private keys into GITHUB_APP_PRIVATE_KEY_BASE64.';
    if (!missingEnvVars.includes('GITHUB_APP_PRIVATE_KEY_BASE64')) {
      missingEnvVars.push('GITHUB_APP_PRIVATE_KEY_BASE64');
    }
  }

  return {
    appId,
    slug: slugCheck.slug,
    slugValid: slugCheck.valid,
    slugError: slugCheck.error,
    privateKey,
    configured: Boolean(appId && /^\d+$/.test(appId) && privateKey && keyValid),
    keyValid,
    ...(keyError ? { keyError } : {}),
    missingEnvVars,
  };
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

export function createGitHubAppJwt(
  cfg: Pick<GitHubAppConfig, 'appId' | 'privateKey'> = getGitHubAppConfig(),
  nowSec = Math.floor(Date.now() / 1000) + (getVerifiedKeyCache().clockOffsetSec || 0),
  issuerOverride?: string | number
): string | null {
  if (!cfg.appId || !cfg.privateKey) return null;
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iat: Math.max(0, nowSec - 60),
      exp: nowSec + 540,
      iss: issuerOverride ?? cfg.appId,
    })
  );
  const signingInput = `${header}.${payload}`;
  try {
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    const signature = signer.sign(cfg.privateKey);
    return `${signingInput}.${base64UrlEncode(signature)}`;
  } catch {
    return null;
  }
}

export function canMutateGithubRepo(permissions?: Partial<GitHubRepoPermissions> | null): boolean {
  if (!permissions) return false;
  return Boolean(permissions.push || permissions.maintain || permissions.admin);
}

export function normalizeGitHubSemVerTag(tag: string): string {
  return String(tag || '').trim().replace(/^refs\/tags\//i, '').replace(/^v(?=\d)/i, '');
}

export function isSemVerTag(tag: string): boolean {
  const normalized = normalizeGitHubSemVerTag(tag);
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(normalized);
}

export function extractFixloopCodesFromText(text: string): string[] {
  const matches = String(text || '').match(/\bSQ-\d{3,6}\b/gi) || [];
  const unique = new Set<string>();
  for (const m of matches) {
    unique.add(m.toUpperCase());
  }
  return Array.from(unique);
}

export function buildGitHubApiHeaders(token?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'SIDEQUEST-NETWORK',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function mintGitHubAppInstallationToken(
  installationId: number
): Promise<{ token: string | null; expiresAt: string | null; error?: string }> {
  const cfg = getGitHubAppConfig();
  if (!cfg.configured) {
    return { token: null, expiresAt: null, error: 'GitHub App credentials not configured.' };
  }
  const { candidates } = collectGitHubAppPrivateKeyCandidates();
  const ordered = [
    ...candidates.filter((c) => c.pem === cfg.privateKey),
    ...candidates.filter((c) => c.pem !== cfg.privateKey),
  ];
  let lastError = 'Invalid GITHUB_APP_PRIVATE_KEY for RS256 JWT signing.';
  for (const cand of ordered) {
    const jwt = createGitHubAppJwt({ appId: cfg.appId, privateKey: cand.pem });
    if (!jwt) continue;
    try {
      const res = await fetch(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
        method: 'POST',
        headers: buildGitHubApiHeaders(jwt),
        signal: AbortSignal.timeout(8000),
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.ok && typeof json.token === 'string') {
        const cache = getVerifiedKeyCache();
        cache.appId = cfg.appId;
        cache.publicKeySha256 = cand.publicKeySha256;
        return {
          token: json.token,
          expiresAt: typeof json.expires_at === 'string' ? json.expires_at : null,
        };
      }
      lastError = String(json.message || `GitHub App installation token error (${res.status})`);
      if (res.status !== 401) {
        return { token: null, expiresAt: null, error: lastError };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'GitHub App network failure';
    }
  }
  return { token: null, expiresAt: null, error: lastError };
}

export async function fetchGitHubAppInstallationsForUser(userToken: string): Promise<{
  installations: { id: number; accountLogin: string; repositorySelection: string }[];
  repos: GitHubRepoSummary[];
}> {
  const cfg = getGitHubAppConfig();
  if (!cfg.configured || !userToken) {
    return { installations: [], repos: [] };
  }
  try {
    const instRes = await fetch('https://api.github.com/user/installations?per_page=20', {
      headers: buildGitHubApiHeaders(userToken),
      signal: AbortSignal.timeout(8000),
    });
    if (!instRes.ok) {
      return { installations: [], repos: [] };
    }
    const instJson = (await instRes.json().catch(() => ({}))) as {
      installations?: {
        id: number;
        app_id?: number;
        account?: { login?: string };
        repository_selection?: string;
      }[];
    };
    const matching = (instJson.installations || []).filter(
      (i) => !cfg.appId || String(i.app_id || '') === cfg.appId
    );
    const installations = matching.map((i) => ({
      id: Number(i.id),
      accountLogin: String(i.account?.login || ''),
      repositorySelection: String(i.repository_selection || 'selected'),
    }));

    const repos: GitHubRepoSummary[] = [];
    for (const inst of installations.slice(0, 6)) {
      const reposRes = await fetch(
        `https://api.github.com/user/installations/${inst.id}/repositories?per_page=30`,
        { headers: buildGitHubApiHeaders(userToken), signal: AbortSignal.timeout(8000) }
      );
      if (!reposRes.ok) continue;
      const reposJson = (await reposRes.json().catch(() => ({}))) as {
        repositories?: {
          id: number;
          full_name: string;
          private: boolean;
          stargazers_count: number;
          open_issues_count: number;
          html_url: string;
          default_branch: string;
          permissions?: Partial<GitHubRepoPermissions>;
        }[];
      };
      for (const r of reposJson.repositories || []) {
        const permissions: GitHubRepoPermissions = {
          admin: Boolean(r.permissions?.admin),
          maintain: Boolean(r.permissions?.maintain),
          push: Boolean(r.permissions?.push),
          pull: r.permissions?.pull !== false,
        };
        repos.push({
          id: r.id,
          fullName: r.full_name,
          isPrivate: Boolean(r.private),
          stars: r.stargazers_count || 0,
          openIssues: r.open_issues_count || 0,
          htmlUrl: r.html_url,
          defaultBranch: r.default_branch || 'main',
          permissions,
          canWrite: canMutateGithubRepo(permissions),
          source: 'github_app',
          installationId: inst.id,
        });
      }
    }

    return { installations, repos };
  } catch {
    return { installations: [], repos: [] };
  }
}

export function verifyGitHubWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | null | undefined,
  secret: string | null | undefined = readCleanSecretEnv('GITHUB_WEBHOOK_SECRET')
): boolean {
  const cleanSecret = stripWrappingQuotes(secret || '');
  const sig = String(signatureHeader || '').trim();
  if (!cleanSecret || !sig.startsWith('sha256=')) {
    return false;
  }
  const providedHex = sig.slice('sha256='.length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHex)) {
    return false;
  }
  const expectedHex = crypto
    .createHmac('sha256', cleanSecret)
    .update(rawBody)
    .digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(providedHex, 'hex'), Buffer.from(expectedHex, 'hex'));
  } catch {
    return false;
  }
}

export async function verifyGitHubAppConnection(): Promise<{
  ok: boolean;
  appSlug: string | null;
  appName: string | null;
  htmlUrl: string | null;
  installationsCount: number | null;
  error?: string;
  diagnostics?: {
    keyType: string | null;
    publicKeySha256: string | null;
    localJwtSignatureVerified: boolean;
    appIdMatchesPublicSlug: boolean | null;
    appIdDigits: number;
    jwtSegmentLengths: number[];
    numericIssAlsoFailed?: boolean;
    activeKeySource?: string | null;
    keysDiffer?: boolean;
    clockSkewSec?: number | null;
    invalidSources?: string[];
    invalidSourceDetails?: InvalidPrivateKeyDetail[];
    candidates?: Array<{
      source: string;
      keyType: string | null;
      publicKeySha256: string;
    }>;
  };
}> {
  const cfg = getGitHubAppConfig();
  const { candidates, invalidSources, invalidSourceDetails } =
    collectGitHubAppPrivateKeyCandidates();
  const candidateMeta = candidates.map((c) => ({
    source: c.source,
    keyType: c.keyType,
    publicKeySha256: c.publicKeySha256,
  }));
  const uniqueShaCount = new Set(candidates.map((c) => c.publicKeySha256)).size;
  const keysDiffer = uniqueShaCount > 1;

  if (!cfg.configured || candidates.length === 0) {
    return {
      ok: false,
      appSlug: cfg.slug || null,
      appName: null,
      htmlUrl: null,
      installationsCount: null,
      error: cfg.keyError || cfg.slugError || 'GitHub App credentials not configured.',
      diagnostics: {
        keyType: null,
        publicKeySha256: null,
        localJwtSignatureVerified: false,
        appIdMatchesPublicSlug: null,
        appIdDigits: cfg.appId.length,
        jwtSegmentLengths: [],
        keysDiffer,
        invalidSources,
        invalidSourceDetails,
        candidates: candidateMeta,
      },
    };
  }

  // Order preferred candidate first, then deduplicate by SPKI SHA-256 to avoid duplicate GitHub calls
  const orderedAll = [
    ...candidates.filter((c) => c.pem === cfg.privateKey),
    ...candidates.filter((c) => c.pem !== cfg.privateKey),
  ];
  const seenShas = new Set<string>();
  const uniqueCandidates: GitHubPrivateKeyCandidate[] = [];
  for (const cand of orderedAll) {
    if (!seenShas.has(cand.publicKeySha256)) {
      seenShas.add(cand.publicKeySha256);
      uniqueCandidates.push(cand);
    }
  }

  let primaryKeyType: string | null = uniqueCandidates[0]?.keyType || null;
  let primarySha: string | null = uniqueCandidates[0]?.publicKeySha256 || null;
  let primaryLocalSigOk = false;
  let primaryJwtSegments: number[] = [];
  let lastError = 'Unable to sign GitHub App JWT.';
  let clockSkewSec: number | null = null;
  let numericIssAlsoFailed = false;

  try {
    const cache = getVerifiedKeyCache();
    for (let idx = 0; idx < uniqueCandidates.length; idx++) {
      const cand = uniqueCandidates[idx];
      const baseNowSec = Math.floor(Date.now() / 1000) + (cache.clockOffsetSec || 0);
      const jwt = createGitHubAppJwt({ appId: cfg.appId, privateKey: cand.pem }, baseNowSec);
      if (!jwt) continue;

      let localOk = false;
      try {
        const pubKeyObj = crypto.createPublicKey(crypto.createPrivateKey(cand.pem));
        const [hdr, pay, sig] = jwt.split('.');
        localOk = crypto
          .createVerify('RSA-SHA256')
          .update(`${hdr}.${pay}`)
          .verify(pubKeyObj, Buffer.from(sig, 'base64url'));
      } catch {}

      if (idx === 0) {
        primaryKeyType = cand.keyType;
        primarySha = cand.publicKeySha256;
        primaryLocalSigOk = localOk;
        primaryJwtSegments = jwt.split('.').map((part) => part.length);
      }

      const appRes = await fetch('https://api.github.com/app', {
        headers: buildGitHubApiHeaders(jwt),
        signal: AbortSignal.timeout(8000),
      });

      const dateHdr = appRes.headers.get('date');
      let effectiveNowSec = baseNowSec;
      if (dateHdr) {
        const parsedMs = Date.parse(dateHdr);
        if (Number.isFinite(parsedMs)) {
          const githubSec = Math.floor(parsedMs / 1000);
          clockSkewSec = githubSec - Math.floor(Date.now() / 1000);
          if (Math.abs(clockSkewSec) > 30) {
            effectiveNowSec = githubSec;
          }
        }
      }

      let winningJwt: string | null = appRes.ok ? jwt : null;
      let winningAppJson: {
        slug?: string;
        name?: string;
        html_url?: string;
        installations_count?: number;
      } | null = null;

      if (winningJwt) {
        winningAppJson = (await appRes.json().catch(() => ({}))) as {
          slug?: string;
          name?: string;
          html_url?: string;
          installations_count?: number;
        };
      } else {
        const errJson = (await appRes.json().catch(() => ({}))) as { message?: string };
        if (idx === 0 || lastError === 'Unable to sign GitHub App JWT.') {
          lastError = errJson.message || `GitHub App auth returned HTTP ${appRes.status}`;
        }

        // If container clock differed significantly from GitHub's Date header, retry with synced clock
        if (clockSkewSec !== null && Math.abs(clockSkewSec) > 30) {
          const skewJwt = createGitHubAppJwt(
            { appId: cfg.appId, privateKey: cand.pem },
            effectiveNowSec
          );
          if (skewJwt) {
            const skewRes = await fetch('https://api.github.com/app', {
              headers: buildGitHubApiHeaders(skewJwt),
              signal: AbortSignal.timeout(8000),
            });
            if (skewRes.ok) {
              winningJwt = skewJwt;
              winningAppJson = (await skewRes.json().catch(() => ({}))) as {
                slug?: string;
                name?: string;
                html_url?: string;
                installations_count?: number;
              };
            }
          }
        }

        // Fallback: also test integer iss claim in case GitHub rejects string iss
        if (!winningJwt) {
          const numJwt = createGitHubAppJwt(
            { appId: cfg.appId, privateKey: cand.pem },
            effectiveNowSec,
            Number(cfg.appId)
          );
          if (numJwt) {
            const numRes = await fetch('https://api.github.com/app', {
              headers: buildGitHubApiHeaders(numJwt),
              signal: AbortSignal.timeout(8000),
            });
            if (numRes.ok) {
              winningJwt = numJwt;
              winningAppJson = (await numRes.json().catch(() => ({}))) as {
                slug?: string;
                name?: string;
                html_url?: string;
                installations_count?: number;
              };
            } else {
              numericIssAlsoFailed = true;
            }
          }
        }
      }

      if (winningJwt && winningAppJson) {
        cache.appId = cfg.appId;
        cache.publicKeySha256 = cand.publicKeySha256;
        if (clockSkewSec !== null && Math.abs(clockSkewSec) > 30) {
          cache.clockOffsetSec = clockSkewSec;
        }
        const instRes = await fetch('https://api.github.com/app/installations?per_page=20', {
          headers: buildGitHubApiHeaders(winningJwt),
          signal: AbortSignal.timeout(8000),
        });
        const instList = instRes.ok ? ((await instRes.json().catch(() => [])) as unknown[]) : [];
        return {
          ok: true,
          appSlug: winningAppJson.slug || cfg.slug || null,
          appName: winningAppJson.name || null,
          htmlUrl: winningAppJson.html_url || null,
          installationsCount: Array.isArray(instList)
            ? instList.length
            : typeof winningAppJson.installations_count === 'number'
            ? winningAppJson.installations_count
            : null,
          diagnostics: {
            keyType: cand.keyType,
            publicKeySha256: cand.publicKeySha256,
            localJwtSignatureVerified: localOk,
            appIdMatchesPublicSlug: null,
            appIdDigits: cfg.appId.length,
            jwtSegmentLengths: winningJwt.split('.').map((p) => p.length),
            activeKeySource: cand.source,
            keysDiffer,
            clockSkewSec,
            invalidSources,
            invalidSourceDetails,
            candidates: candidateMeta,
          },
        };
      }
    }

    let appIdMatchesPublicSlug: boolean | null = null;
    if (cfg.slug) {
      try {
        const pubRes = await fetch(`https://api.github.com/apps/${encodeURIComponent(cfg.slug)}`, {
          headers: buildGitHubApiHeaders(),
          signal: AbortSignal.timeout(5000),
        });
        if (pubRes.ok) {
          const pubJson = (await pubRes.json().catch(() => ({}))) as { id?: number };
          if (typeof pubJson.id === 'number') {
            appIdMatchesPublicSlug = String(pubJson.id) === cfg.appId;
          }
        }
      } catch {}
    }

    return {
      ok: false,
      appSlug: cfg.slug || null,
      appName: null,
      htmlUrl: null,
      installationsCount: null,
      error: lastError,
      diagnostics: {
        keyType: primaryKeyType,
        publicKeySha256: primarySha,
        localJwtSignatureVerified: primaryLocalSigOk,
        appIdMatchesPublicSlug,
        appIdDigits: cfg.appId.length,
        jwtSegmentLengths: primaryJwtSegments,
        numericIssAlsoFailed,
        activeKeySource: null,
        keysDiffer,
        clockSkewSec,
        invalidSources,
        invalidSourceDetails,
        candidates: candidateMeta,
      },
    };
  } catch (err) {
    return {
      ok: false,
      appSlug: cfg.slug || null,
      appName: null,
      htmlUrl: null,
      installationsCount: null,
      error: err instanceof Error ? err.message : 'GitHub App API verification failed',
    };
  }
}

