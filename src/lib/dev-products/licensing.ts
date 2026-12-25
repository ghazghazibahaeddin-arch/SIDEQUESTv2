import crypto from 'node:crypto';

export interface SignedLicensePayload {
  licenseId: number;
  productId: string;
  userId: number;
  deviceHash: string;
  issuedAt: number;
  expiresAt: number;
  productLine: 'standalone_developer_tool';
  grantsCfxEntitlement: false;
}

export function hashLicenseKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey.trim()).digest('hex');
}

export function hashDeviceFingerprint(rawFingerprint: string): string {
  return crypto.createHash('sha256').update(rawFingerprint.trim().toLowerCase()).digest('hex');
}

export function getLicenseKeyPrefix(rawKey: string): string {
  const clean = rawKey.trim();
  return clean.length >= 8 ? `${clean.slice(0, 8)}…` : clean.slice(0, 4);
}

/**
 * Signs a short-lived Desktop Agent verification token using HMAC-SHA256.
 * Strictly requires DEV_LICENSE_SIGNING_SECRET in server env — never falls back to hardcoded keys.
 */
export function signLicenseVerificationToken(
  payload: SignedLicensePayload,
  secretOverride?: string
): string | null {
  const secret = (secretOverride ?? process.env.DEV_LICENSE_SIGNING_SECRET ?? '').trim();
  if (secret.length < 16) return null;

  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyLicenseVerificationToken(
  token: string,
  secretOverride?: string
): { valid: boolean; payload: SignedLicensePayload | null; reason?: string } {
  const secret = (secretOverride ?? process.env.DEV_LICENSE_SIGNING_SECRET ?? '').trim();
  if (secret.length < 16) {
    return { valid: false, payload: null, reason: 'Signing secret is not configured.' };
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return { valid: false, payload: null, reason: 'Malformed token format.' };
  }
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, payload: null, reason: 'Invalid token signature.' };
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedLicensePayload;
    if (parsed.productLine !== 'standalone_developer_tool' || parsed.grantsCfxEntitlement !== false) {
      return { valid: false, payload: null, reason: 'Invalid product line claim.' };
    }
    if (typeof parsed.expiresAt !== 'number' || parsed.expiresAt <= Date.now()) {
      return { valid: false, payload: null, reason: 'Verification token expired.' };
    }
    return { valid: true, payload: parsed };
  } catch {
    return { valid: false, payload: null, reason: 'Unparseable token payload.' };
  }
}

export function evaluateLicenseActivationAllowed(status: string): { allowed: boolean; reason: string } {
  if (status === 'active') {
    return { allowed: true, reason: 'License is active.' };
  }
  if (status === 'refunded') {
    return { allowed: false, reason: 'Purchase was refunded — license revoked.' };
  }
  if (status === 'disputed') {
    return { allowed: false, reason: 'Payment is disputed — license suspended.' };
  }
  if (status === 'revoked') {
    return { allowed: false, reason: 'License was revoked by administrator.' };
  }
  return { allowed: false, reason: `License is not active (status=${status}).` };
}
