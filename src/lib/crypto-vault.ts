import crypto from 'node:crypto';
import { getIntegrationEncryptionSecret, SecretConfigurationError } from './secrets.ts';

const ENC_PREFIX = 'enc:v1:';

function getEncryptionKeyBytes(): Buffer {
  const raw = getIntegrationEncryptionSecret();
  return crypto.createHash('sha256').update(`vault:${raw}`).digest();
}

function getHmacSecret(): string {
  return getIntegrationEncryptionSecret();
}

/**
 * Encrypts sensitive tokens at rest using AES-256-GCM with a random 12-byte IV.
 */
export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const key = getEncryptionKeyBytes();
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

/**
 * Decrypts AES-256-GCM ciphertext produced by encryptSecret.
 */
export function decryptSecret(ciphertext: string): string {
  if (!ciphertext) return '';
  if (!ciphertext.startsWith(ENC_PREFIX)) {
    return ciphertext;
  }
  const rest = ciphertext.slice(ENC_PREFIX.length);
  const [ivB64, tagB64, dataB64] = rest.split(':');
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Malformed encrypted credential payload');
  }
  const iv = Buffer.from(ivB64, 'base64url');
  const tag = Buffer.from(tagB64, 'base64url');
  const data = Buffer.from(dataB64, 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKeyBytes(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

/**
 * Computes SHA-256 hex hash for API keys, bearer tokens, and auth codes stored hashed in PostgreSQL.
 */
export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/**
 * Generates a prefixed cryptographically secure random API key or opaque token.
 */
export function generatePrefixedSecret(prefix: string, byteLength = 24): {
  plaintext: string;
  keyPrefix: string;
  keyHash: string;
} {
  const randomHex = crypto.randomBytes(byteLength).toString('hex');
  const plaintext = `${prefix}_${randomHex}`;
  return {
    plaintext,
    keyPrefix: plaintext.slice(0, prefix.length + 9),
    keyHash: hashToken(plaintext),
  };
}

/**
 * Verifies OAuth 2.0 PKCE S256 code_challenge against plaintext code_verifier.
 */
export function verifyPkceS256(codeVerifier: string, expectedChallenge: string): boolean {
  if (!codeVerifier || codeVerifier.length < 43 || codeVerifier.length > 128) {
    return false;
  }
  const computed = crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
  const a = Buffer.from(computed);
  const b = Buffer.from(expectedChallenge);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Signs a short-lived single-target upload grant for the Blender extension.
 */
export interface SignedUploadGrant {
  userId: number;
  assetProjectId: number;
  version: string;
  exp: number;
  nonce: string;
}

export function createSignedUploadToken(payload: SignedUploadGrant): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getHmacSecret()).update(`upload:${body}`).digest('base64url');
  return `${body}.${sig}`;
}

export function verifySignedUploadToken(token: string): SignedUploadGrant | null {
  try {
    const [body, sig] = token.split('.');
    if (!body || !sig) return null;
    const expected = crypto.createHmac('sha256', getHmacSecret()).update(`upload:${body}`).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SignedUploadGrant;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch (err) {
    if (err instanceof SecretConfigurationError) {
      throw err;
    }
    return null;
  }
}
