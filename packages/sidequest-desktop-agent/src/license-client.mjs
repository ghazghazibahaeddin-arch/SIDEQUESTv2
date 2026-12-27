import crypto from 'node:crypto';
import os from 'node:os';

/**
 * Generates a deterministic SHA-256 device fingerprint hash without sending raw serials.
 */
export function getLocalDeviceFingerprintHash() {
  const raw = [os.hostname(), os.platform(), os.arch(), os.userInfo().username].join('|');
  return crypto.createHash('sha256').update(raw).digest('hex');
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * Ensures the Desktop Agent only talks to HTTPS backends (or loopback HTTP during local development).
 */
export function validateBackendUrl(rawUrl) {
  const parsed = new URL(String(rawUrl || '').trim());
  if (parsed.username || parsed.password) {
    throw new Error('Backend URL must not include embedded credentials.');
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === 'https:' && host) {
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  }
  if (parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(host)) {
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  }
  throw new Error(`Insecure or unsupported backend URL protocol: ${parsed.protocol}`);
}

/**
 * Verifies a Developer Product license strictly against the SIDEQUEST backend.
 * ZERO WHOP_API_KEY exists anywhere inside this Desktop Agent.
 */
export async function verifyLicenseWithBackend({ backendUrl, productId, licenseKey }) {
  const safeBase = validateBackendUrl(backendUrl);
  const endpoint = `${safeBase}/api/dev-products/licenses/verify`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      productId,
      licenseKey,
      deviceFingerprint: getLocalDeviceFingerprintHash(),
      deviceLabel: os.hostname(),
      osPlatform: os.platform(),
    }),
  });
  const payload = await res.json().catch(() => ({}));
  if (payload && payload.valid === true && !payload.signedToken) {
    return {
      httpStatus: res.status,
      ...payload,
      valid: false,
      error: payload.error || 'Server did not return a signed verification token.',
    };
  }
  return { httpStatus: res.status, ...payload };
}
