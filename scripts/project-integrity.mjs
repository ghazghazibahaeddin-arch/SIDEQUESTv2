#!/usr/bin/env node
/**
 * SIDEQUESTv2 — Read-Only Project Integrity & Manifest Tool
 *
 * Scans text and binary source files while excluding VCS internals, build caches,
 * backup folders, and secret files. Never modifies source files.
 *
 * Usage:
 *   node scripts/project-integrity.mjs --write-manifest backups/manifest.json [--csv backups/manifest.csv] [--root .] [--allow-in-tree]
 *   node scripts/project-integrity.mjs --check backups/manifest.json [--root .] [--strict]
 *   node scripts/project-integrity.mjs --compare <old-manifest.json> <new-manifest.json> [--json]
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const EXCLUDED_DIRS = new Set([
  '.git',
  'node_modules',
  '.next',
  '.next-dev',
  '.aistudio',
  '__pycache__',
  'backups',
  '.audit-backups',
  'coverage',
  'dist',
  'build',
  'out',
  'playwright-report',
  'test-results',
  'recovery',
]);

export const EXCLUDED_EXTS = new Set(['.pyc', '.pyo', '.log', '.tsbuildinfo']);

export const EXCLUDED_FILES = new Set([
  '.DS_Store',
  'SIDEQUEST_REPAIRED_v1_1.zip',
  'SIDEQUEST_REPAIRED_v1_2.zip',
]);

export const BINARY_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.zip',
  '.gz',
  '.tar',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.pdf',
  '.mp3',
  '.mp4',
  '.wav',
  '.exe',
  '.dll',
  '.so',
  '.bin',
  '.wasm',
]);

export const GENERATED_DIRS = ['public/downloads'];

export function isSecretPath(relPath) {
  const normalized = stripLeadingDotSlash(relPath);
  const parts = normalized.split('/');
  const base = parts[parts.length - 1] || '';
  if (base.startsWith('.env') && base !== '.env.example') return true;
  if (base === '.npmrc' || base === '.netrc' || base === '.pypirc') return true;
  if (base === 'credentials.json' || base === 'service-account.json' || base === 'client_secret.json') {
    return true;
  }
  if (/\.(pem|key|p12|pfx|keystore|jks|secret)$/i.test(base)) return true;
  if (/^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i.test(base)) return true;
  return false;
}

export function stripLeadingDotSlash(p) {
  let out = String(p || '').replaceAll('\\', '/');
  while (out.startsWith('./')) {
    out = out.slice(2);
  }
  return out;
}

export function isExcludedRelPath(relPath, extraExcludes = new Set()) {
  const normalized = stripLeadingDotSlash(relPath);
  if (!normalized || normalized === '.') return true;
  const parts = normalized.split('/');
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (EXCLUDED_DIRS.has(parts[i]) || extraExcludes.has(parts[i])) return true;
  }
  const base = parts[parts.length - 1];
  if (EXCLUDED_FILES.has(base) || extraExcludes.has(normalized) || extraExcludes.has(base)) {
    return true;
  }
  const ext = path.extname(base).toLowerCase();
  if (EXCLUDED_EXTS.has(ext)) return true;
  if (isSecretPath(normalized)) return true;
  return false;
}

export function classifyFile(relPath) {
  const normalized = stripLeadingDotSlash(relPath);
  const ext = path.extname(normalized).toLowerCase();
  const isBinary = BINARY_EXTS.has(ext);
  const isGenerated = GENERATED_DIRS.some(
    (dir) => normalized === dir || normalized.startsWith(`${dir}/`)
  );
  return {
    fileType: isBinary ? 'binary' : 'text',
    category: isGenerated ? 'generated_artifact' : 'source',
    extension: ext || '(none)',
  };
}

export function sha256File(absPath) {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(absPath);
  hash.update(buf);
  return { sha256: hash.digest('hex'), size: buf.length };
}

export function buildManifest(rootDir = process.cwd(), options = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const extraExcludes = new Set(options.extraExcludes || []);
  const files = [];
  const skippedSecrets = [];

  const walk = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = stripLeadingDotSlash(path.relative(resolvedRoot, full));
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name) || extraExcludes.has(entry.name) || extraExcludes.has(rel)) {
          continue;
        }
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (isSecretPath(rel)) {
        skippedSecrets.push(rel);
        continue;
      }
      if (isExcludedRelPath(rel, extraExcludes)) continue;
      const { sha256, size } = sha256File(full);
      const meta = classifyFile(rel);
      files.push({
        path: rel,
        size,
        sha256,
        fileType: meta.fileType,
        category: meta.category,
        extension: meta.extension,
      });
    }
  };

  walk(resolvedRoot);
  files.sort((a, b) => a.path.localeCompare(b.path));

  const rootHash = crypto.createHash('sha256');
  for (const f of files) {
    rootHash.update(`${f.sha256}  ${f.path}\n`);
  }

  return {
    schemaVersion: 1,
    generatedAt: options.deterministic ? 'DETERMINISTIC' : new Date().toISOString(),
    rootName: path.basename(resolvedRoot),
    excludedDirs: Array.from(EXCLUDED_DIRS).sort(),
    secretFilesExcludedCount: skippedSecrets.length,
    fileCount: files.length,
    sourceFileCount: files.filter((f) => f.category === 'source').length,
    generatedFileCount: files.filter((f) => f.category === 'generated_artifact').length,
    binaryFileCount: files.filter((f) => f.fileType === 'binary').length,
    totalBytes: files.reduce((acc, f) => acc + f.size, 0),
    manifestDigest: rootHash.digest('hex'),
    files,
  };
}

export function compareManifests(baseManifest, currentManifest) {
  const baseMap = new Map((baseManifest.files || []).map((f) => [f.path, f]));
  const currMap = new Map((currentManifest.files || []).map((f) => [f.path, f]));

  const added = [];
  const deleted = [];
  const modified = [];
  const zeroByteFiles = [];
  const binaryChanges = [];
  let unchangedCount = 0;

  for (const [p, curr] of currMap.entries()) {
    if (curr.size === 0 && curr.category === 'source') {
      zeroByteFiles.push(p);
    }
    const prev = baseMap.get(p);
    if (!prev) {
      added.push({ path: p, size: curr.size, sha256: curr.sha256, fileType: curr.fileType, category: curr.category });
      if (curr.fileType === 'binary') binaryChanges.push({ path: p, change: 'added' });
    } else if (prev.sha256 !== curr.sha256) {
      modified.push({
        path: p,
        oldSize: prev.size,
        newSize: curr.size,
        oldSha256: prev.sha256,
        newSha256: curr.sha256,
        fileType: curr.fileType,
        category: curr.category,
      });
      if (curr.fileType === 'binary' || prev.fileType === 'binary') {
        binaryChanges.push({ path: p, change: 'modified' });
      }
    } else {
      unchangedCount += 1;
    }
  }

  for (const [p, prev] of baseMap.entries()) {
    if (!currMap.has(p)) {
      deleted.push({ path: p, size: prev.size, sha256: prev.sha256, fileType: prev.fileType, category: prev.category });
      if (prev.fileType === 'binary') binaryChanges.push({ path: p, change: 'deleted' });
    }
  }

  added.sort((a, b) => a.path.localeCompare(b.path));
  deleted.sort((a, b) => a.path.localeCompare(b.path));
  modified.sort((a, b) => a.path.localeCompare(b.path));
  zeroByteFiles.sort();
  binaryChanges.sort((a, b) => a.path.localeCompare(b.path));

  return {
    identical: added.length === 0 && deleted.length === 0 && modified.length === 0,
    baseManifestDigest: baseManifest.manifestDigest || null,
    currentManifestDigest: currentManifest.manifestDigest || null,
    unchangedCount,
    added,
    deleted,
    modified,
    zeroByteFiles,
    binaryChanges,
  };
}

function manifestToCsv(manifest) {
  const esc = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const lines = ['path,size_bytes,sha256,file_type,category,extension'];
  for (const f of manifest.files) {
    lines.push([esc(f.path), f.size, f.sha256, f.fileType, f.category, esc(f.extension)].join(','));
  }
  return `${lines.join('\n')}\n`;
}

function assertOutputOutsideSourceTree(rootDir, outFile, allowInTree) {
  if (allowInTree) return;
  const resolvedRoot = path.resolve(rootDir);
  const resolvedOut = path.resolve(outFile);
  if (!resolvedOut.startsWith(`${resolvedRoot}${path.sep}`)) return;
  const rel = stripLeadingDotSlash(path.relative(resolvedRoot, resolvedOut));
  if (isExcludedRelPath(rel)) return;
  throw new Error(
    `Refusing to write manifest inside tracked source tree (${rel}) because it would alter future scan results. Write under backups/ or /tmp/, or pass --allow-in-tree explicitly.`
  );
}

function parseArgs(argv) {
  const opts = {
    mode: null,
    root: process.cwd(),
    outPath: null,
    csvPath: null,
    manifestA: null,
    manifestB: null,
    json: false,
    allowInTree: false,
    deterministic: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--write-manifest') {
      opts.mode = 'write';
      opts.outPath = argv[i + 1];
      i += 1;
    } else if (arg === '--check') {
      opts.mode = 'check';
      opts.manifestA = argv[i + 1];
      i += 1;
    } else if (arg === '--compare') {
      opts.mode = 'compare';
      opts.manifestA = argv[i + 1];
      opts.manifestB = argv[i + 2];
      i += 2;
    } else if (arg === '--root') {
      opts.root = argv[i + 1];
      i += 1;
    } else if (arg === '--csv') {
      opts.csvPath = argv[i + 1];
      i += 1;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--allow-in-tree') {
      opts.allowInTree = true;
    } else if (arg === '--deterministic') {
      opts.deterministic = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.mode = 'help';
    }
  }
  return opts;
}

function printUsage() {
  console.log(
    [
      'Usage:',
      '  node scripts/project-integrity.mjs --write-manifest <out.json> [--csv <out.csv>] [--root .] [--deterministic] [--allow-in-tree]',
      '  node scripts/project-integrity.mjs --check <baseline.json> [--root .] [--json]',
      '  node scripts/project-integrity.mjs --compare <old.json> <new.json> [--json]',
    ].join('\n')
  );
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.mode || opts.mode === 'help') {
    printUsage();
    process.exit(opts.mode === 'help' ? 0 : 1);
  }

  if (opts.mode === 'write') {
    if (!opts.outPath) throw new Error('--write-manifest requires an output file path.');
    assertOutputOutsideSourceTree(opts.root, opts.outPath, opts.allowInTree);
    if (opts.csvPath) assertOutputOutsideSourceTree(opts.root, opts.csvPath, opts.allowInTree);
    const manifest = buildManifest(opts.root, { deterministic: opts.deterministic });
    fs.mkdirSync(path.dirname(path.resolve(opts.outPath)), { recursive: true });
    fs.writeFileSync(opts.outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    if (opts.csvPath) {
      fs.mkdirSync(path.dirname(path.resolve(opts.csvPath)), { recursive: true });
      fs.writeFileSync(opts.csvPath, manifestToCsv(manifest), 'utf8');
    }
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: 'write',
          outPath: opts.outPath,
          csvPath: opts.csvPath || null,
          fileCount: manifest.fileCount,
          sourceFileCount: manifest.sourceFileCount,
          generatedFileCount: manifest.generatedFileCount,
          binaryFileCount: manifest.binaryFileCount,
          secretFilesExcludedCount: manifest.secretFilesExcludedCount,
          manifestDigest: manifest.manifestDigest,
        },
        null,
        2
      )
    );
    return;
  }

  if (opts.mode === 'check') {
    if (!opts.manifestA) throw new Error('--check requires a baseline manifest path.');
    const baseline = JSON.parse(fs.readFileSync(opts.manifestA, 'utf8'));
    const current = buildManifest(opts.root);
    const diff = compareManifests(baseline, current);
    if (opts.json) {
      console.log(JSON.stringify(diff, null, 2));
    } else {
      console.log(
        `Integrity check: identical=${diff.identical} unchanged=${diff.unchangedCount} added=${diff.added.length} modified=${diff.modified.length} deleted=${diff.deleted.length} zeroByte=${diff.zeroByteFiles.length} binaryChanges=${diff.binaryChanges.length}`
      );
      if (diff.deleted.length) console.log('Deleted:', diff.deleted.map((x) => x.path).join(', '));
      if (diff.modified.length) console.log('Modified:', diff.modified.map((x) => x.path).join(', '));
      if (diff.added.length) console.log('Added:', diff.added.map((x) => x.path).join(', '));
      if (diff.zeroByteFiles.length) console.log('Zero-byte:', diff.zeroByteFiles.join(', '));
    }
    process.exit(diff.identical && diff.zeroByteFiles.length === 0 ? 0 : 1);
  }

  if (opts.mode === 'compare') {
    if (!opts.manifestA || !opts.manifestB) {
      throw new Error('--compare requires <old.json> <new.json>.');
    }
    const base = JSON.parse(fs.readFileSync(opts.manifestA, 'utf8'));
    const next = JSON.parse(fs.readFileSync(opts.manifestB, 'utf8'));
    const diff = compareManifests(base, next);
    console.log(JSON.stringify(diff, null, 2));
    process.exit(diff.identical ? 0 : 1);
  }
}

const isCli =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCli) {
  try {
    main();
  } catch (err) {
    console.error(`[project-integrity] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }
}
