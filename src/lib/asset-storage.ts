import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isStrictRuntime, readCleanSecretEnv, stripWrappingQuotes } from './secrets.ts';
import { createSupabaseAdminClient, getSupabaseServerConfig } from './supabase/server.ts';

export const MAX_ASSET_BYTES = 100 * 1024 * 1024; // 100 MB
export const DEFAULT_SUPABASE_ASSETS_BUCKET = 'sidequest-assets';
export const ALLOWED_ASSET_EXTENSIONS = new Set([
  '.blend',
  '.glb',
  '.gltf',
  '.fbx',
  '.obj',
  '.zip',
  '.ydr',
  '.yft',
  '.ytd',
]);

export class StorageConfigurationError extends Error {
  public readonly statusCode = 503;
  constructor(message: string) {
    super(message);
    this.name = 'StorageConfigurationError';
  }
}

export class AssetValidationError extends Error {
  public readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'AssetValidationError';
  }
}

export interface StorageObjectAdapter {
  putObject(params: {
    bucket: string;
    objectKey: string;
    buffer: Buffer;
    contentType: string;
    metadata: Record<string, string>;
  }): Promise<void>;
  getObjectBuffer(params: { bucket: string; objectKey: string }): Promise<Buffer | null>;
  deleteObject(params: { bucket: string; objectKey: string }): Promise<void>;
  getSignedReadUrl(params: {
    bucket: string;
    objectKey: string;
    expiresInSec: number;
    downloadFileName: string;
  }): Promise<string>;
}

function getSupabaseStorageBucketFromEnv(): string {
  const rawProvided = stripWrappingQuotes(process.env.SUPABASE_ASSETS_BUCKET);
  if (!rawProvided) return DEFAULT_SUPABASE_ASSETS_BUCKET;
  const cleaned = readCleanSecretEnv('SUPABASE_ASSETS_BUCKET');
  if (!cleaned) return '';
  if (!/^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export function getSupabaseBucketName(): string {
  const sb = getSupabaseServerConfig();
  if (!sb.adminConfigured) return '';
  return getSupabaseStorageBucketFromEnv();
}

export function getAssetStorageBackendMode(): 'supabase' | 'local_dev' | 'unconfigured' {
  if (getSupabaseBucketName()) {
    return 'supabase';
  }
  if (!isStrictRuntime()) {
    return 'local_dev';
  }
  return 'unconfigured';
}

const realSupabaseStorageAdapter: StorageObjectAdapter = {
  async putObject({ bucket, objectKey, buffer, contentType }) {
    const admin = createSupabaseAdminClient();
    if (!admin) {
      throw new StorageConfigurationError(
        'Supabase Storage requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY.'
      );
    }
    const { error } = await admin.storage.from(bucket).upload(objectKey, buffer, {
      contentType,
      upsert: false,
      cacheControl: 'private, no-store',
    });
    if (error) {
      throw new Error(`Supabase Storage upload failed: ${error.message}`);
    }
  },

  async getObjectBuffer({ bucket, objectKey }) {
    const admin = createSupabaseAdminClient();
    if (!admin) {
      throw new StorageConfigurationError(
        'Supabase Storage requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY.'
      );
    }
    const { data, error } = await admin.storage.from(bucket).download(objectKey);
    if (error || !data) {
      return null;
    }
    return Buffer.from(await data.arrayBuffer());
  },

  async deleteObject({ bucket, objectKey }) {
    const admin = createSupabaseAdminClient();
    if (!admin) return;
    await admin.storage.from(bucket).remove([objectKey]).catch(() => {});
  },

  async getSignedReadUrl({ bucket, objectKey, expiresInSec, downloadFileName }) {
    const admin = createSupabaseAdminClient();
    if (!admin) {
      throw new StorageConfigurationError(
        'Supabase Storage requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY.'
      );
    }
    const safeDownloadName = sanitizeAssetFilename(downloadFileName);
    const { data, error } = await admin.storage
      .from(bucket)
      .createSignedUrl(objectKey, expiresInSec, {
        download: safeDownloadName,
      });
    if (error || !data?.signedUrl) {
      throw new Error(`Failed to sign Supabase Storage asset URL: ${error?.message || 'unknown error'}`);
    }
    return data.signedUrl;
  },
};

export function getLocalDevAssetsRoot(): string {
  return path.resolve(os.tmpdir(), 'sidequest-assets-dev');
}

export function sanitizeAssetFilename(rawName: string): string {
  const base = path.basename(String(rawName || 'asset.blend')).replace(/^\.+/, '');
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'asset.blend';
  }
  return cleaned;
}

export function buildSafeAssetObjectKey(projectId: number, rawFileName: string): string {
  if (!Number.isInteger(projectId) || projectId <= 0) {
    throw new AssetValidationError('Invalid asset project ID.');
  }
  const safeName = sanitizeAssetFilename(rawFileName);
  const rawPrefix = (readCleanSecretEnv('SUPABASE_ASSETS_PREFIX') || 'blender-assets')
    .replace(/^\/+|\/+$/g, '')
    .replace(/[^a-zA-Z0-9/_-]/g, '');
  const prefix = rawPrefix && !rawPrefix.includes('..') ? rawPrefix : 'blender-assets';
  const uniquePart = `${Date.now()}-${crypto.randomUUID()}`;
  const objectKey = `${prefix}/projects/${projectId}/${uniquePart}-${safeName}`;
  if (objectKey.includes('..')) {
    throw new AssetValidationError('Invalid object storage key.');
  }
  return objectKey;
}

function hasExecutableOrScriptMagic(buffer: Buffer): boolean {
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
    return true; // PE / EXE / DLL ('MZ')
  }
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x7f &&
    buffer[1] === 0x45 &&
    buffer[2] === 0x4c &&
    buffer[3] === 0x46
  ) {
    return true; // ELF binary
  }
  if (
    buffer.length >= 4 &&
    ((buffer[0] === 0xfe && buffer[1] === 0xed && buffer[2] === 0xfa && (buffer[3] === 0xce || buffer[3] === 0xcf)) ||
      ((buffer[0] === 0xce || buffer[0] === 0xcf) && buffer[1] === 0xfa && buffer[2] === 0xed && buffer[3] === 0xfe))
  ) {
    return true; // Mach-O executable
  }
  const headText = buffer.subarray(0, Math.min(buffer.length, 512)).toString('utf8').trimStart();
  if (headText.startsWith('#!')) {
    return true; // Shell / script shebang
  }
  if (/^(<!doctype\s+html|<html\b|<script\b)/i.test(headText)) {
    return true; // Disguised HTML/XSS payload
  }
  return false;
}

export function validateAssetPayload(params: {
  fileName: string;
  mimeType?: string;
  buffer: Buffer;
}): { safeFileName: string; ext: string; contentType: string; sha256: string } {
  const safeFileName = sanitizeAssetFilename(params.fileName);
  const ext = path.extname(safeFileName).toLowerCase();

  if (!ALLOWED_ASSET_EXTENSIONS.has(ext)) {
    throw new AssetValidationError(
      `Unsupported file type "${ext || 'none'}". Allowed: ${Array.from(ALLOWED_ASSET_EXTENSIONS).join(', ')}`
    );
  }

  const { buffer } = params;
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > MAX_ASSET_BYTES) {
    throw new AssetValidationError('File must be between 1 byte and 100 MB.');
  }

  if (hasExecutableOrScriptMagic(buffer)) {
    throw new AssetValidationError('Rejected potentially unsafe executable or script content.');
  }

  if (ext === '.blend') {
    const isPlainBlend = buffer.subarray(0, 7).toString('ascii') === 'BLENDER';
    const isGzipBlend = buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b;
    const isZstdBlend =
      buffer.length >= 4 &&
      buffer[0] === 0x28 &&
      buffer[1] === 0xb5 &&
      buffer[2] === 0x2f &&
      buffer[3] === 0xfd;
    if (!isPlainBlend && !isGzipBlend && !isZstdBlend) {
      throw new AssetValidationError('Invalid .blend file header (expected BLENDER, gzip, or zstd signature).');
    }
  } else if (ext === '.glb') {
    if (buffer.length < 12 || buffer.subarray(0, 4).toString('ascii') !== 'glTF') {
      throw new AssetValidationError('Invalid .glb binary glTF header.');
    }
  } else if (ext === '.gltf') {
    try {
      const parsed = JSON.parse(buffer.toString('utf8')) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !parsed.asset) {
        throw new Error('Missing glTF asset root');
      }
    } catch {
      throw new AssetValidationError('Invalid .gltf JSON structure (missing valid glTF "asset" object).');
    }
  } else if (ext === '.zip') {
    const isZipMagic =
      buffer.length >= 4 &&
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      ((buffer[2] === 0x03 && buffer[3] === 0x04) ||
        (buffer[2] === 0x05 && buffer[3] === 0x06) ||
        (buffer[2] === 0x07 && buffer[3] === 0x08));
    if (!isZipMagic) {
      throw new AssetValidationError('Invalid .zip archive signature.');
    }
  } else if (ext === '.fbx') {
    const isBinaryFbx = buffer.subarray(0, 18).toString('ascii') === 'Kaydara FBX Binary';
    if (!isBinaryFbx) {
      const hasNull = buffer.subarray(0, Math.min(buffer.length, 4096)).includes(0);
      const textHead = buffer.subarray(0, Math.min(buffer.length, 2048)).toString('utf8');
      if (hasNull || (!/FBX/i.test(textHead) && !textHead.trimStart().startsWith(';'))) {
        throw new AssetValidationError('Invalid .fbx header (expected Kaydara FBX Binary or ASCII FBX).');
      }
    }
  } else if (ext === '.obj') {
    if (buffer.subarray(0, Math.min(buffer.length, 8192)).includes(0)) {
      throw new AssetValidationError('Invalid .obj file (binary NUL bytes not permitted in Wavefront OBJ).');
    }
  } else if (ext === '.ydr' || ext === '.yft' || ext === '.ytd') {
    const head4 = buffer.subarray(0, 4).toString('ascii');
    const isRage = head4 === 'RSC7' || head4 === 'RSC8';
    const isOpenFormatsXml = buffer.subarray(0, Math.min(buffer.length, 256)).toString('utf8').trimStart().startsWith('<');
    if (!isRage && !isOpenFormatsXml) {
      throw new AssetValidationError(`Invalid ${ext} asset header (expected RAGE RSC7/RSC8 or OpenFormats XML).`);
    }
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const safeMime =
    params.mimeType && /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(params.mimeType)
      ? params.mimeType
      : 'application/octet-stream';

  return {
    safeFileName,
    ext,
    contentType: safeMime,
    sha256,
  };
}

export async function storePrivateAsset(
  params: {
    projectId: number;
    userId: number;
    version: string;
    fileName: string;
    mimeType?: string;
    buffer: Buffer;
  },
  adapter: StorageObjectAdapter = realSupabaseStorageAdapter
): Promise<{
  storagePath: string;
  backend: 'supabase' | 'local_dev';
  safeFileName: string;
  sha256: string;
  contentType: string;
  sizeBytes: number;
}> {
  const validated = validateAssetPayload({
    fileName: params.fileName,
    mimeType: params.mimeType,
    buffer: params.buffer,
  });

  const backend = getAssetStorageBackendMode();
  if (backend === 'unconfigured') {
    throw new StorageConfigurationError(
      'Persistent Supabase Storage (NEXT_PUBLIC_SUPABASE_URL & SUPABASE_SECRET_KEY & SUPABASE_ASSETS_BUCKET) is not configured for Staging/Production.'
    );
  }

  if (backend === 'supabase') {
    const bucket = getSupabaseBucketName();
    const objectKey = buildSafeAssetObjectKey(params.projectId, validated.safeFileName);
    await adapter.putObject({
      bucket,
      objectKey,
      buffer: params.buffer,
      contentType: validated.contentType,
      metadata: {
        assetProjectId: String(params.projectId),
        uploadedByUserId: String(params.userId),
        version: params.version.slice(0, 24),
        sha256: validated.sha256,
        visibility: 'private',
      },
    });
    return {
      storagePath: `sb://${bucket}/${objectKey}`,
      backend: 'supabase',
      safeFileName: validated.safeFileName,
      sha256: validated.sha256,
      contentType: validated.contentType,
      sizeBytes: params.buffer.length,
    };
  }

  // Local development only (never reachable when isStrictRuntime() is true)
  const devRoot = getLocalDevAssetsRoot();
  const projectDir = path.resolve(devRoot, String(params.projectId));
  if (!projectDir.startsWith(devRoot + path.sep)) {
    throw new AssetValidationError('Invalid local dev storage directory.');
  }
  fs.mkdirSync(projectDir, { recursive: true, mode: 0o700 });
  const storedName = `${Date.now()}-${crypto.randomUUID()}-${validated.safeFileName}`;
  const fullPath = path.resolve(projectDir, storedName);
  if (!fullPath.startsWith(projectDir + path.sep)) {
    throw new AssetValidationError('Invalid local dev file path.');
  }
  fs.writeFileSync(fullPath, params.buffer, { mode: 0o600 });

  return {
    storagePath: `local://${params.projectId}/${storedName}`,
    backend: 'local_dev',
    safeFileName: validated.safeFileName,
    sha256: validated.sha256,
    contentType: validated.contentType,
    sizeBytes: params.buffer.length,
  };
}

export async function removeStoredAsset(
  storagePath: string,
  adapter: StorageObjectAdapter = realSupabaseStorageAdapter
): Promise<void> {
  if (!storagePath) return;
  if (storagePath.startsWith('sb://')) {
    const parsed = parseSupabaseStorageUri(storagePath);
    if (parsed) {
      await adapter.deleteObject(parsed).catch(() => {});
    }
    return;
  }
  if (storagePath.startsWith('local://') && !isStrictRuntime()) {
    const resolved = resolveLocalStoragePath(storagePath);
    if (resolved && fs.existsSync(resolved)) {
      fs.rmSync(resolved, { force: true });
    }
  }
}

export function parseSupabaseStorageUri(uri: string): { bucket: string; objectKey: string } | null {
  if (!uri.startsWith('sb://')) return null;
  const withoutScheme = uri.slice('sb://'.length);
  const slashIdx = withoutScheme.indexOf('/');
  if (slashIdx <= 0) return null;
  const bucket = withoutScheme.slice(0, slashIdx);
  const objectKey = withoutScheme.slice(slashIdx + 1);
  if (!bucket || !objectKey || objectKey.includes('..')) return null;
  return { bucket, objectKey };
}

function resolveLocalStoragePath(storagePath: string): string | null {
  if (isStrictRuntime()) return null;
  const devRoot = getLocalDevAssetsRoot();
  if (storagePath.startsWith('local://')) {
    const rel = storagePath.slice('local://'.length);
    if (!rel || rel.includes('..')) return null;
    const candidate = path.resolve(devRoot, rel);
    return candidate.startsWith(devRoot + path.sep) ? candidate : null;
  }
  const legacyRoot = path.resolve(os.tmpdir(), 'sidequest-assets');
  const candidate = path.resolve(storagePath);
  if (candidate.startsWith(legacyRoot + path.sep) || candidate.startsWith(devRoot + path.sep)) {
    return candidate;
  }
  return null;
}

export async function loadPrivateAssetBuffer(
  storagePath: string,
  adapter: StorageObjectAdapter = realSupabaseStorageAdapter
): Promise<Buffer | null> {
  if (!storagePath) return null;

  if (storagePath.startsWith('sb://')) {
    const parsed = parseSupabaseStorageUri(storagePath);
    if (!parsed) return null;
    return adapter.getObjectBuffer(parsed);
  }

  const localPath = resolveLocalStoragePath(storagePath);
  if (!localPath || !fs.existsSync(localPath)) {
    return null;
  }
  return fs.readFileSync(localPath);
}

export async function createShortLivedAssetDownloadUrl(
  params: {
    storagePath: string;
    downloadFileName: string;
    expiresInSec?: number;
  },
  adapter: StorageObjectAdapter = realSupabaseStorageAdapter
): Promise<string | null> {
  const parsed = parseSupabaseStorageUri(params.storagePath);
  if (!parsed) return null;
  const envTtl = Number(stripWrappingQuotes(process.env.SUPABASE_SIGNED_URL_TTL_SEC) || 120);
  const ttl = Math.min(900, Math.max(30, params.expiresInSec ?? (Number.isFinite(envTtl) ? envTtl : 120)));
  return adapter.getSignedReadUrl({
    bucket: parsed.bucket,
    objectKey: parsed.objectKey,
    expiresInSec: ttl,
    downloadFileName: params.downloadFileName,
  });
}

const DISALLOWED_FIVEM_ZIP_ENTRY_EXTS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.ps1',
  '.vbs',
  '.vbe',
  '.msi',
  '.scr',
  '.com',
  '.pif',
  '.hta',
  '.sh',
  '.so',
  '.dylib',
]);

export interface FiveMZipValidationResult {
  safeFileName: string;
  sha256: string;
  contentType: string;
  entryCount: number;
  manifestPath: string;
  totalUncompressedBytes: number;
  entriesPreview: string[];
}

export function validateFivemResourceZip(params: {
  fileName: string;
  mimeType?: string;
  buffer: Buffer;
}): FiveMZipValidationResult {
  const safeFileName = sanitizeAssetFilename(params.fileName || 'resource.zip');
  const ext = path.extname(safeFileName).toLowerCase();
  if (ext !== '.zip') {
    throw new AssetValidationError('FiveM resource release package must be a .zip archive.');
  }

  const { buffer } = params;
  if (!Buffer.isBuffer(buffer) || buffer.length < 22 || buffer.length > MAX_ASSET_BYTES) {
    throw new AssetValidationError('Resource ZIP must be between 22 bytes and 100 MB.');
  }

  const hasZipHeader =
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    ((buffer[2] === 0x03 && buffer[3] === 0x04) || (buffer[2] === 0x05 && buffer[3] === 0x06));
  if (!hasZipHeader) {
    throw new AssetValidationError('Invalid .zip archive header signature.');
  }

  // Locate End of Central Directory record (0x06054b50)
  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new AssetValidationError('Corrupt ZIP archive: End of Central Directory record not found.');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries === 0 || totalEntries > 4096) {
    throw new AssetValidationError('FiveM resource ZIP must contain between 1 and 4096 entries.');
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new AssetValidationError('Corrupt ZIP central directory boundaries.');
  }

  let cursor = cdOffset;
  let totalUncompressedBytes = 0;
  let manifestPath: string | null = null;
  const entriesPreview: string[] = [];

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cursor + 46 > eocdOffset || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new AssetValidationError('Corrupt ZIP central directory entry header.');
    }
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + fileNameLen;
    if (nameEnd + extraLen + commentLen > eocdOffset) {
      throw new AssetValidationError('Corrupt ZIP entry metadata length.');
    }

    const rawEntryName = buffer.subarray(nameStart, nameEnd).toString('utf8').replace(/\\/g, '/');
    cursor = nameEnd + extraLen + commentLen;

    if (!rawEntryName || rawEntryName.includes('\0')) {
      throw new AssetValidationError('ZIP archive contains an invalid entry name.');
    }
    if (
      rawEntryName.startsWith('/') ||
      /^[a-zA-Z]:/.test(rawEntryName) ||
      rawEntryName.split('/').some((seg) => seg === '..')
    ) {
      throw new AssetValidationError(`ZIP archive contains unsafe path traversal entry: "${rawEntryName}".`);
    }

    totalUncompressedBytes += uncompressedSize;
    if (totalUncompressedBytes > 250 * 1024 * 1024 || uncompressedSize > 150 * 1024 * 1024) {
      throw new AssetValidationError('ZIP uncompressed contents exceed 250 MB safety limit.');
    }
    if (compressedSize > buffer.length) {
      throw new AssetValidationError('Corrupt ZIP entry compressed size.');
    }

    if (!rawEntryName.endsWith('/')) {
      const lower = rawEntryName.toLowerCase();
      const entryExt = path.extname(lower);
      if (DISALLOWED_FIVEM_ZIP_ENTRY_EXTS.has(entryExt)) {
        throw new AssetValidationError(`Disallowed binary or shell file inside FiveM ZIP: "${rawEntryName}".`);
      }
      if (entryExt === '.dll' && !lower.endsWith('.net.dll')) {
        throw new AssetValidationError(
          `Native .dll files are blocked ("${rawEntryName}"). Only managed Cfx .net.dll assemblies are permitted.`
        );
      }

      const parts = rawEntryName.split('/').filter(Boolean);
      const baseLower = parts[parts.length - 1]?.toLowerCase() || '';
      if ((baseLower === 'fxmanifest.lua' || baseLower === '__resource.lua') && parts.length <= 2) {
        manifestPath = rawEntryName;
      }
      if (entriesPreview.length < 25) {
        entriesPreview.push(rawEntryName);
      }
    }
  }

  if (!manifestPath) {
    throw new AssetValidationError(
      'FiveM resource ZIP must contain fxmanifest.lua or __resource.lua at the archive root or inside a single top-level resource folder.'
    );
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return {
    safeFileName,
    sha256,
    contentType: 'application/zip',
    entryCount: totalEntries,
    manifestPath,
    totalUncompressedBytes,
    entriesPreview,
  };
}

export function buildSafeFivemResourceObjectKey(
  resourceId: number,
  version: string,
  rawFileName: string
): string {
  if (!Number.isInteger(resourceId) || resourceId <= 0) {
    throw new AssetValidationError('Invalid resource ID.');
  }
  const safeName = sanitizeAssetFilename(rawFileName);
  const safeVersion = String(version || '1.0.0').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 32);
  const uniquePart = `${Date.now()}-${crypto.randomUUID()}`;
  const objectKey = `fivem-resources/${resourceId}/${safeVersion}/${uniquePart}-${safeName}`;
  if (objectKey.includes('..')) {
    throw new AssetValidationError('Invalid object storage key.');
  }
  return objectKey;
}

export async function storeFiveMResourcePackage(
  params: {
    resourceId: number;
    userId: number;
    version: string;
    fileName: string;
    mimeType?: string;
    buffer: Buffer;
  },
  adapter: StorageObjectAdapter = realSupabaseStorageAdapter
): Promise<{
  storagePath: string;
  backend: 'supabase' | 'local_dev';
  safeFileName: string;
  sha256: string;
  contentType: string;
  sizeBytes: number;
  manifestPath: string;
  entryCount: number;
}> {
  const validated = validateFivemResourceZip({
    fileName: params.fileName,
    mimeType: params.mimeType,
    buffer: params.buffer,
  });

  const backend = getAssetStorageBackendMode();
  if (backend === 'unconfigured') {
    throw new StorageConfigurationError(
      'Persistent Supabase Storage (NEXT_PUBLIC_SUPABASE_URL & SUPABASE_SECRET_KEY & SUPABASE_ASSETS_BUCKET) is not configured for Staging/Production.'
    );
  }

  if (backend === 'supabase') {
    const bucket = getSupabaseBucketName();
    const objectKey = buildSafeFivemResourceObjectKey(
      params.resourceId,
      params.version,
      validated.safeFileName
    );
    await adapter.putObject({
      bucket,
      objectKey,
      buffer: params.buffer,
      contentType: validated.contentType,
      metadata: {
        resourceId: String(params.resourceId),
        uploadedByUserId: String(params.userId),
        version: params.version.slice(0, 32),
        sha256: validated.sha256,
        manifestPath: validated.manifestPath,
      },
    });
    return {
      storagePath: `sb://${bucket}/${objectKey}`,
      backend: 'supabase',
      safeFileName: validated.safeFileName,
      sha256: validated.sha256,
      contentType: validated.contentType,
      sizeBytes: params.buffer.length,
      manifestPath: validated.manifestPath,
      entryCount: validated.entryCount,
    };
  }

  const devRoot = getLocalDevAssetsRoot();
  const resDir = path.resolve(devRoot, 'fivem-resources', String(params.resourceId));
  if (!resDir.startsWith(devRoot + path.sep)) {
    throw new AssetValidationError('Invalid local dev resource storage directory.');
  }
  fs.mkdirSync(resDir, { recursive: true, mode: 0o700 });
  const storedName = `${Date.now()}-${crypto.randomUUID()}-${validated.safeFileName}`;
  const fullPath = path.resolve(resDir, storedName);
  if (!fullPath.startsWith(resDir + path.sep)) {
    throw new AssetValidationError('Invalid local dev resource file path.');
  }
  fs.writeFileSync(fullPath, params.buffer, { mode: 0o600 });

  return {
    storagePath: `local://fivem-resources/${params.resourceId}/${storedName}`,
    backend: 'local_dev',
    safeFileName: validated.safeFileName,
    sha256: validated.sha256,
    contentType: validated.contentType,
    sizeBytes: params.buffer.length,
    manifestPath: validated.manifestPath,
    entryCount: validated.entryCount,
  };
}

