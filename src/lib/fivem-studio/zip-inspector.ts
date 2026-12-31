import zlib from 'node:zlib';
import path from 'node:path';
import type { StudioProjectFile } from './types.ts';
import { classifyResourceFile } from './analyzer.ts';

const MAX_FILES = 150;
const MAX_SINGLE_FILE_BYTES = 1_500_000; // 1.5 MB uncompressed per text file
const MAX_TOTAL_UNCOMPRESSED_BYTES = 8_000_000; // 8 MB total safety ceiling

const TEXT_EXTENSIONS = new Set([
  '.lua',
  '.sql',
  '.md',
  '.txt',
  '.json',
  '.js',
  '.mjs',
  '.ts',
  '.tsx',
  '.css',
  '.html',
  '.htm',
  '.cfg',
  '.yml',
  '.yaml',
]);

export interface ZipInspectionResult {
  files: StudioProjectFile[];
  skippedBinaryCount: number;
  rejectedEntries: string[];
  totalUncompressedBytes: number;
}

export function isSafeZipEntryPath(rawPath: string): boolean {
  if (!rawPath || rawPath.includes('\0')) return false;
  const normalized = rawPath.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return false;
  const posixNorm = path.posix.normalize(normalized);
  if (posixNorm === '..' || posixNorm.startsWith('../') || posixNorm.includes('/../')) {
    return false;
  }
  return true;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Safe, dependency-free PKZIP reader for FiveM resource packages.
 * Defends against path traversal, oversized archives, zip bombs, corrupt CRCs,
 * encrypted entries, header/size mismatches, and binary injection.
 */
export function extractSafeZipTextFiles(zipBuffer: Buffer): ZipInspectionResult {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) {
    throw new Error('Invalid ZIP buffer: file is too small.');
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the tail
  const searchStart = Math.max(0, zipBuffer.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= searchStart; i -= 1) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: End of Central Directory signature not found.');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries > MAX_FILES) {
    throw new Error(`Archive contains too many entries (${totalEntries} > max ${MAX_FILES}).`);
  }
  if (cdOffset >= zipBuffer.length || cdOffset + cdSize > eocdOffset + 1) {
    throw new Error('Corrupt ZIP central directory offset or size boundary.');
  }

  const files: StudioProjectFile[] = [];
  const rejectedEntries: string[] = [];
  let skippedBinaryCount = 0;
  let totalUncompressedBytes = 0;
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > eocdOffset || zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Corrupt ZIP central directory header.');
    }

    const gpFlag = zipBuffer.readUInt16LE(cursor + 8);
    const method = zipBuffer.readUInt16LE(cursor + 10);
    const expectedCrc32 = zipBuffer.readUInt32LE(cursor + 16);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);

    if (cursor + 46 + nameLen + extraLen + commentLen > eocdOffset) {
      throw new Error('Corrupt ZIP central directory entry length exceeds archive bounds.');
    }

    const entryName = zipBuffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    // Skip directory entries
    if (entryName.endsWith('/')) continue;

    if (!isSafeZipEntryPath(entryName)) {
      rejectedEntries.push(entryName);
      continue;
    }

    if ((gpFlag & 0x01) !== 0) {
      throw new Error(`Encrypted ZIP entry rejected: ${entryName}.`);
    }

    const ext = path.posix.extname(entryName).toLowerCase();
    const base = path.posix.basename(entryName).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext) && base !== 'license' && base !== 'changelog') {
      skippedBinaryCount += 1;
      continue;
    }

    if (uncompressedSize > MAX_SINGLE_FILE_BYTES) {
      rejectedEntries.push(`${entryName} (exceeds max single file size)`);
      continue;
    }
    if (totalUncompressedBytes + uncompressedSize > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('Archive exceeds maximum safe uncompressed size limit (8 MB).');
    }

    if (localHeaderOffset + 30 > cdOffset || zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Corrupt local file header for ${entryName}.`);
    }
    const localGpFlag = zipBuffer.readUInt16LE(localHeaderOffset + 6);
    const localMethod = zipBuffer.readUInt16LE(localHeaderOffset + 8);
    if ((localGpFlag & 0x01) !== 0) {
      throw new Error(`Encrypted local ZIP entry rejected: ${entryName}.`);
    }
    if (localMethod !== method) {
      throw new Error(`ZIP compression method mismatch for ${entryName}.`);
    }
    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataStart < localHeaderOffset + 30 || dataEnd > cdOffset || dataEnd > zipBuffer.length) {
      throw new Error(`Truncated or overlapping data entry for ${entryName}.`);
    }

    const compressedBuf = zipBuffer.subarray(dataStart, dataEnd);
    let rawBuf: Buffer;
    if (method === 0) {
      if (compressedSize !== uncompressedSize) {
        throw new Error(`Corrupt stored ZIP entry size mismatch for ${entryName}.`);
      }
      rawBuf = compressedBuf;
    } else if (method === 8) {
      rawBuf = zlib.inflateRawSync(compressedBuf, { maxOutputLength: MAX_SINGLE_FILE_BYTES });
    } else {
      rejectedEntries.push(`${entryName} (unsupported compression method ${method})`);
      continue;
    }

    if (rawBuf.length !== uncompressedSize) {
      throw new Error(`ZIP uncompressed size mismatch for ${entryName} (expected ${uncompressedSize}, got ${rawBuf.length}).`);
    }
    const actualCrc32 = computeCrc32(rawBuf);
    if (actualCrc32 !== expectedCrc32) {
      throw new Error(`ZIP CRC32 checksum mismatch for ${entryName}.`);
    }

    totalUncompressedBytes += rawBuf.length;
    if (totalUncompressedBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('Archive exceeded 8 MB uncompressed safety limit during extraction.');
    }

    const cleanPath = entryName.replace(/\\/g, '/').replace(/^\.\//, '');
    files.push({
      path: cleanPath,
      content: rawBuf.toString('utf8'),
      kind: classifyResourceFile(cleanPath),
      sizeBytes: rawBuf.length,
    });
  }

  return {
    files,
    skippedBinaryCount,
    rejectedEntries,
    totalUncompressedBytes,
  };
}
