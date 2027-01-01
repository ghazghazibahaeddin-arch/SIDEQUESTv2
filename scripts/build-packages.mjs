import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { buildZipBuffer } from '../src/lib/zip-builder.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function collectDirEntries(rootDir, zipPrefix, skipNames = new Set()) {
  const entries = [];
  const walk = (dir, relBase) => {
    const items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      if (skipNames.has(item.name) || item.name.startsWith('.')) continue;
      const full = path.join(dir, item.name);
      const rel = relBase ? `${relBase}/${item.name}` : item.name;
      if (item.isDirectory()) {
        walk(full, rel);
      } else if (item.isFile()) {
        const zipRel = rel === 'package.manifest.json' ? 'package.json' : rel;
        entries.push({
          path: zipPrefix ? `${zipPrefix}/${zipRel}` : zipRel,
          content: fs.readFileSync(full),
        });
      }
    }
  };
  walk(rootDir, '');
  return entries;
}

/**
 * Pure-Node ZIP reader to verify every entry path & exact SHA-256 bytes after packing.
 */
function readZipEntries(zipBuf) {
  const files = new Map();
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65557); i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: EOCD signature not found.');
  }
  const cdCount = zipBuf.readUInt16LE(eocdOffset + 10);
  let cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  for (let i = 0; i < cdCount; i++) {
    if (zipBuf.readUInt32LE(cdOffset) !== 0x02014b50) {
      throw new Error(`Invalid central directory header at offset ${cdOffset}.`);
    }
    const method = zipBuf.readUInt16LE(cdOffset + 10);
    const compSize = zipBuf.readUInt32LE(cdOffset + 20);
    const nameLen = zipBuf.readUInt16LE(cdOffset + 28);
    const extraLen = zipBuf.readUInt16LE(cdOffset + 30);
    const commentLen = zipBuf.readUInt16LE(cdOffset + 32);
    const localOffset = zipBuf.readUInt32LE(cdOffset + 42);
    const name = zipBuf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');
    cdOffset += 46 + nameLen + extraLen + commentLen;

    const localNameLen = zipBuf.readUInt16LE(localOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const rawData = zipBuf.subarray(dataStart, dataStart + compSize);
    const content = method === 0 ? rawData : method === 8 ? zlib.inflateRawSync(rawData) : null;
    if (!content) throw new Error(`Unsupported compression method ${method} for ${name}`);
    files.set(name, content);
  }
  return files;
}

function verifyArchiveAgainstEntries(archiveName, zipBuf, expectedEntries, requiredChecks) {
  const actual = readZipEntries(zipBuf);
  if (actual.size !== expectedEntries.length) {
    throw new Error(`${archiveName}: entry count mismatch (expected ${expectedEntries.length}, got ${actual.size}).`);
  }
  for (const entry of expectedEntries) {
    const packed = actual.get(entry.path);
    if (!packed) {
      throw new Error(`${archiveName}: missing expected file "${entry.path}".`);
    }
    if (sha256(packed) !== sha256(entry.content)) {
      throw new Error(`${archiveName}: SHA-256 mismatch on "${entry.path}".`);
    }
  }
  for (const check of requiredChecks) {
    check(actual);
  }
  return {
    fileCount: actual.size,
    bytes: zipBuf.length,
    archiveSha256: sha256(zipBuf),
  };
}

const downloadsDir = path.join(ROOT, 'public', 'downloads');
fs.mkdirSync(downloadsDir, { recursive: true });

// ---------------------------------------------------------------------------
// SINGLE SOURCE OF TRUTH: packages/ directory ONLY.
// Never overwrite packages/sidequest from src/lib/fivem-resource.ts templates!
// ---------------------------------------------------------------------------

// 1. Build sidequest-fivem.zip directly from packages/sidequest/ (root folder: sidequest/)
const fivemDir = path.join(ROOT, 'packages', 'sidequest');
const fivemEntries = collectDirEntries(fivemDir, 'sidequest', new Set(['dist', 'tests']));
const fivemZip = buildZipBuffer(fivemEntries);
const fivemVerify = verifyArchiveAgainstEntries('sidequest-fivem.zip', fivemZip, fivemEntries, [
  (files) => {
    const srv = files.get('sidequest/server.lua')?.toString('utf8') || '';
    if (!srv.includes('buildOpsSnapshot') || !srv.includes('sqready')) {
      throw new Error('sidequest-fivem.zip: server.lua is missing buildOpsSnapshot / sqready command.');
    }
    if (!files.has('sidequest/fxmanifest.lua') || !files.has('sidequest/config.lua')) {
      throw new Error('sidequest-fivem.zip: missing fxmanifest.lua or config.lua.');
    }
  },
]);
fs.writeFileSync(path.join(downloadsDir, 'sidequest-fivem.zip'), fivemZip);

// 2. Build sidequest-obs-bridge.zip directly from packages/sidequest-obs-bridge/
const obsDir = path.join(ROOT, 'packages', 'sidequest-obs-bridge');
const obsEntries = collectDirEntries(obsDir, 'sidequest-obs-bridge', new Set(['node_modules', 'dist']));
const obsZip = buildZipBuffer(obsEntries);
const obsVerify = verifyArchiveAgainstEntries('sidequest-obs-bridge.zip', obsZip, obsEntries, [
  (files) => {
    const mainJs = files.get('sidequest-obs-bridge/src/main.js')?.toString('utf8') || '';
    if (!mainJs.includes('markerOutbox') || !mainJs.includes('bridge:submitMarker')) {
      throw new Error('sidequest-obs-bridge.zip: src/main.js is missing Moment Desk outbox / IPC.');
    }
    if (!files.has('sidequest-obs-bridge/package.json')) {
      throw new Error('sidequest-obs-bridge.zip: missing package.json.');
    }
  },
]);
fs.writeFileSync(path.join(downloadsDir, 'sidequest-obs-bridge.zip'), obsZip);

// 3. Build sidequest-blender-extension.zip (blender_manifest.toml directly at ZIP root per Blender 4.2+)
const blenderDir = path.join(ROOT, 'packages', 'sidequest-blender-extension');
const blenderEntries = collectDirEntries(blenderDir, '', new Set(['__pycache__', 'dist']));
const blenderZip = buildZipBuffer(blenderEntries);
const blenderVerify = verifyArchiveAgainstEntries('sidequest-blender-extension.zip', blenderZip, blenderEntries, [
  (files) => {
    if (!files.has('blender_manifest.toml')) {
      throw new Error('sidequest-blender-extension.zip: blender_manifest.toml must be at ZIP root.');
    }
    const apiClient = files.get('api_client.py')?.toString('utf8') || '';
    if (!apiClient.includes('create_build_story')) {
      throw new Error('sidequest-blender-extension.zip: api_client.py is missing create_build_story.');
    }
  },
]);
fs.writeFileSync(path.join(downloadsDir, 'sidequest-blender-extension.zip'), blenderZip);

const summary = {
  sourceOfTruth: 'packages/',
  verified: true,
  archives: {
    'public/downloads/sidequest-fivem.zip': fivemVerify,
    'public/downloads/sidequest-obs-bridge.zip': obsVerify,
    'public/downloads/sidequest-blender-extension.zip': blenderVerify,
  },
};

fs.writeFileSync(path.join(downloadsDir, 'manifest.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
