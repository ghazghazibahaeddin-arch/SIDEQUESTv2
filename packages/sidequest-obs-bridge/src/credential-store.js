const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

/**
 * Stores local OBS Bridge secrets using Electron safeStorage (Windows DPAPI / macOS Keychain / Linux Secret Service)
 * when available, falling back to machine-bound AES-256-GCM local vault with 0600 permissions.
 * OBS WebSocket password NEVER leaves the user's machine.
 */
class CredentialStore {
  constructor(userDataDir, electronSafeStorage = null) {
    this.userDataDir = userDataDir;
    this.filePath = path.join(userDataDir, 'sidequest-obs-credentials.vault');
    this.keyFilePath = path.join(userDataDir, 'sidequest-obs-vault.key');
    this.safeStorage = electronSafeStorage;
  }

  _legacyMachineKey() {
    const seed = `${os.hostname()}:${os.userInfo().username}:sidequest-obs-bridge-local`;
    return crypto.createHash('sha256').update(seed).digest();
  }

  _installKey() {
    fs.mkdirSync(this.userDataDir, { recursive: true });
    if (fs.existsSync(this.keyFilePath)) {
      const existing = fs.readFileSync(this.keyFilePath, 'utf8').trim();
      const buf = Buffer.from(existing, 'hex');
      if (buf.length === 32) return buf;
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(this.keyFilePath, generated.toString('hex'), { mode: 0o600 });
    return generated;
  }

  _encrypt(plaintext) {
    if (this.safeStorage && typeof this.safeStorage.isEncryptionAvailable === 'function' && this.safeStorage.isEncryptionAvailable()) {
      return `dpapi:${this.safeStorage.encryptString(plaintext).toString('base64')}`;
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this._installKey(), iv);
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `aes2:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
  }

  _decrypt(stored) {
    if (!stored) return '';
    if (stored.startsWith('dpapi:') && this.safeStorage) {
      const buf = Buffer.from(stored.slice(6), 'base64');
      return this.safeStorage.decryptString(buf);
    }
    if (stored.startsWith('aes2:')) {
      const [, ivB64, tagB64, dataB64] = stored.split(':');
      const decipher = crypto.createDecipheriv('aes-256-gcm', this._installKey(), Buffer.from(ivB64, 'base64'));
      decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
    }
    if (stored.startsWith('aes:')) {
      const [, ivB64, tagB64, dataB64] = stored.split(':');
      const decipher = crypto.createDecipheriv('aes-256-gcm', this._legacyMachineKey(), Buffer.from(ivB64, 'base64'));
      decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
    }
    return '';
  }

  load() {
    try {
      if (!fs.existsSync(this.filePath)) return {};
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const decrypted = this._decrypt(raw);
      return JSON.parse(decrypted || '{}');
    } catch {
      return {};
    }
  }

  save(nextObj) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const encrypted = this._encrypt(JSON.stringify(nextObj));
    fs.writeFileSync(this.filePath, encrypted, { mode: 0o600 });
  }

  clear() {
    try {
      if (fs.existsSync(this.filePath)) fs.unlinkSync(this.filePath);
    } catch {}
  }
}

module.exports = { CredentialStore };
