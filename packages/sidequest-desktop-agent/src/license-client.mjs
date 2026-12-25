import crypto from 'node:crypto';
import os from 'node:os';

/**
 * Generates a deterministic SHA-256 device fingerprint hash without sending raw serials.
 */
export function getLocalDeviceFingerprintHash() {
  const raw = [os.hostname(), os.platform(), os.arch(), os.userInfo().username].join('|');
  return crypto.createHash('sha256').update(raw).digest('hex');
}

/**
 * Verifies a Developer Product license strictly against the SIDEQUEST backend.
 * ZERO WHOP_API_KEY exists anywhere inside this Desktop Agent.
 */
export async function verifyLicenseWithBackend({ backendUrl, productId, licenseKey }) {
  const endpoint = `${backendUrl.replace(/\/+$/, '')}/api/dev-products/licenses/verify`;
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
  return { httpStatus: res.status, ...payload };
}
