import crypto from 'node:crypto';
import {
  SMART_LINK_TYPES,
  type SmartLinkType,
  ALLOWED_INTERNAL_PREFIXES,
  ALLOWED_EXTERNAL_HOSTS,
  normalizeSlug,
  validateSafeRedirectUrl,
  classifyDeviceClass,
  extractReferrerHost,
} from './smart-links-shared.ts';

export {
  SMART_LINK_TYPES,
  type SmartLinkType,
  ALLOWED_INTERNAL_PREFIXES,
  ALLOWED_EXTERNAL_HOSTS,
  normalizeSlug,
  validateSafeRedirectUrl,
  classifyDeviceClass,
  extractReferrerHost,
};

export function generateShortSlug(prefix = 'sq'): string {
  const safePrefix = normalizeSlug(prefix).slice(0, 8) || 'sq';
  const rand = crypto.randomBytes(4).toString('hex');
  return `${safePrefix}-${rand}`;
}

export function hashLinkPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyLinkPassword(password: string, stored: string): boolean {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(password, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}
