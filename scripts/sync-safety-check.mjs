#!/usr/bin/env node
/**
 * SIDEQUESTv2 — Sync Safety Gate
 *
 * Inspects git status/diff (when .git exists) and/or compares current workspace
 * against a baseline manifest. Blocks accidental deletions, mass deletions,
 * missing core directories, 0-byte source files, unexpected changes to sensitive
 * config/lockfile/migration/CI paths, and unapproved deletions.
 *
 * Never executes push, pull, reset, delete, or publish.
 *
 * Usage:
 *   node scripts/sync-safety-check.mjs [--root .] [--baseline backups/manifest.json]
 *     [--approved docs/ai-studio/approved-deletions.yml] [--max-deletions 2]
 *     [--max-drop-ratio 0.05] [--ci] [--json]
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildManifest, compareManifests, stripLeadingDotSlash } from './project-integrity.mjs';

export const CORE_DIRS = ['app', 'src', 'packages', 'supabase', 'tests', 'docs', 'public'];

export const SENSITIVE_PATTERNS = [
  /^package\.json$/,
  /^bun\.lock$/,
  /^package-lock\.json$/,
  /^yarn\.lock$/,
  /^pnpm-lock\.yaml$/,
  /^\.env\.example$/,
  /^next\.config\.(mjs|js|ts)$/,
  /^tsconfig\.json$/,
  /^supabase\/migrations\/.+\.sql$/,
  /^migrations\/.+\.sql$/,
  /^\.github\/workflows\/.+\.(yml|yaml)$/,
];

export function parseApprovedDeletionsYaml(content) {
  const entries = [];
  let current = null;
  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (/^approved_deletions:\s*\[\s*\]\s*$/.test(trimmed)) return [];
    if (trimmed === 'approved_deletions:') continue;
    const itemMatch = trimmed.match(/^-\s*path:\s*(.+)$/);
    if (itemMatch) {
      if (current) entries.push(current);
      current = {
        path: stripLeadingDotSlash(itemMatch[1].replace(/^['"]|['"]$/g, '').trim()),
        reason: '',
        approver: '',
        date: '',
      };
      continue;
    }
    if (current) {
      const kv = trimmed.match(/^(path|reason|approver|date):\s*(.+)$/);
      if (kv) {
        current[kv[1]] = kv[2].replace(/^['"]|['"]$/g, '').trim();
        if (kv[1] === 'path') current.path = stripLeadingDotSlash(current.path);
      }
    }
  }
  if (current) entries.push(current);
  return entries.filter(
    (e) =>
      e.path &&
      e.reason &&
      e.approver &&
      !/^(ai|gemini|assistant|model|bot)$/i.test(e.approver) &&
      e.date
  );
}

export function loadApprovedDeletions(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  return parseApprovedDeletionsYaml(fs.readFileSync(filePath, 'utf8'));
}

function inspectGit(rootDir) {
  const gitDir = path.join(rootDir, '.git');
  if (!fs.existsSync(gitDir)) {
    return { available: false, reason: 'No .git directory in workspace' };
  }
  try {
    const run = (...args) =>
      execFileSync('git', args, { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const branch = run('rev-parse', '--abbrev-ref', 'HEAD');
    const headSha = run('rev-parse', 'HEAD');
    const statusRaw = run('status', '--porcelain=v1');
    const lines = statusRaw ? statusRaw.split(/\r?\n/).filter(Boolean) : [];
    const deleted = [];
    const renamed = [];
    const modified = [];
    const untracked = [];
    for (const line of lines) {
      const xy = line.slice(0, 2);
      const rest = line.slice(3).trim();
      if (xy.includes('D')) {
        deleted.push(stripLeadingDotSlash(rest.replace(/^"|"$/g, '')));
      } else if (xy.includes('R')) {
        renamed.push(rest);
      } else if (xy === '??') {
        untracked.push(stripLeadingDotSlash(rest));
      } else {
        modified.push(stripLeadingDotSlash(rest));
      }
    }
    return {
      available: true,
      branch,
      headSha,
      dirty: lines.length > 0,
      deleted: deleted.sort(),
      renamed: renamed.sort(),
      modified: modified.sort(),
      untracked: untracked.sort(),
    };
  } catch (err) {
    return {
      available: false,
      reason: err instanceof Error ? err.message : 'git command failed',
    };
  }
}

export function evaluateSyncSafety(options = {}) {
  const rootDir = path.resolve(options.root || process.cwd());
  const baselinePath = options.baseline || null;
  const approvedPath =
    options.approved || path.join(rootDir, 'docs', 'ai-studio', 'approved-deletions.yml');
  const maxDeletions = Number.isFinite(options.maxDeletions) ? options.maxDeletions : 2;
  const maxDropRatio = Number.isFinite(options.maxDropRatio) ? options.maxDropRatio : 0.05;
  const requireBaseline = Boolean(options.requireBaseline);
  const allowSensitiveChanges = Boolean(options.allowSensitiveChanges);

  const blockers = [];
  const warnings = [];
  const approvedEntries = loadApprovedDeletions(approvedPath);
  const approvedPaths = new Set(approvedEntries.map((e) => e.path));

  // 1. Core directory presence check
  const missingCoreDirs = [];
  for (const dir of CORE_DIRS) {
    const full = path.join(rootDir, dir);
    if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) {
      missingCoreDirs.push(dir);
    }
  }
  if (missingCoreDirs.length > 0) {
    blockers.push({
      code: 'MISSING_CORE_DIR',
      message: `Missing required core directories: ${missingCoreDirs.join(', ')}`,
      paths: missingCoreDirs,
    });
  }

  // 2. Scan current workspace manifest (read-only)
  const current = buildManifest(rootDir);
  const zeroByteSourceFiles = current.files
    .filter((f) => f.category === 'source' && f.size === 0)
    .map((f) => f.path);
  if (zeroByteSourceFiles.length > 0) {
    blockers.push({
      code: 'ZERO_BYTE_SOURCE_FILE',
      message: `Detected 0-byte source file(s): ${zeroByteSourceFiles.join(', ')}`,
      paths: zeroByteSourceFiles,
    });
  }

  // 3. Git inspection
  const git = inspectGit(rootDir);
  const allDeleted = new Set();
  const sensitiveChanges = new Set();
  const binaryAffected = new Set();

  if (git.available) {
    for (const d of git.deleted) allDeleted.add(d);
    for (const p of [...git.modified, ...git.deleted]) {
      if (SENSITIVE_PATTERNS.some((re) => re.test(p))) sensitiveChanges.add(p);
    }
  } else {
    warnings.push({
      code: 'GIT_UNAVAILABLE',
      message: `Git repository check skipped: ${git.reason}.`,
    });
  }

  // 4. Baseline manifest comparison
  let manifestDiff = null;
  if (baselinePath) {
    if (!fs.existsSync(baselinePath)) {
      blockers.push({
        code: 'BASELINE_MISSING',
        message: `Specified baseline manifest not found: ${baselinePath}`,
        paths: [baselinePath],
      });
    } else {
      const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
      manifestDiff = compareManifests(baseline, current);

      for (const d of manifestDiff.deleted) allDeleted.add(d.path);
      for (const item of [...manifestDiff.modified, ...manifestDiff.deleted]) {
        if (SENSITIVE_PATTERNS.some((re) => re.test(item.path))) {
          sensitiveChanges.add(item.path);
        }
      }
      for (const b of manifestDiff.binaryChanges) {
        binaryAffected.add(`${b.change}:${b.path}`);
      }

      const baseSourceCount = (baseline.files || []).filter((f) => f.category === 'source').length;
      const currSourceCount = current.sourceFileCount;
      const approvedDeletedSourceCount = manifestDiff.deleted.filter(
        (d) => d.category === 'source' && approvedPaths.has(d.path)
      ).length;
      const effectiveSourceCount = currSourceCount + approvedDeletedSourceCount;
      if (baseSourceCount > 0) {
        const dropRatio = (baseSourceCount - effectiveSourceCount) / baseSourceCount;
        if (dropRatio > maxDropRatio) {
          blockers.push({
            code: 'SOURCE_COUNT_DROP',
            message: `Unapproved source file count drop from ${baseSourceCount} to ${currSourceCount} (${(dropRatio * 100).toFixed(1)}% > ${(maxDropRatio * 100).toFixed(1)}% threshold).`,
            paths: Array.from(allDeleted).filter((p) => !approvedPaths.has(p)).sort(),
          });
        }
      }
    }
  } else if (requireBaseline) {
    warnings.push({
      code: 'NO_BASELINE_MANIFEST',
      message: 'No --baseline manifest provided; verified core dirs, 0-byte files, and git state only.',
    });
  }

  // 5. Evaluate deletions against approved-deletions.yml
  const deletedList = Array.from(allDeleted).sort();
  const unapprovedDeletions = deletedList.filter((p) => !approvedPaths.has(p));
  const approvedDeletionsUsed = deletedList.filter((p) => approvedPaths.has(p));

  if (unapprovedDeletions.length > 0) {
    blockers.push({
      code: 'UNAPPROVED_DELETIONS',
      message: `Unapproved deletion(s) detected (${unapprovedDeletions.length}): ${unapprovedDeletions.join(', ')}`,
      paths: unapprovedDeletions,
    });
  }

  if (deletedList.length > maxDeletions && unapprovedDeletions.length > 0) {
    blockers.push({
      code: 'MASS_DELETION_BLOCKED',
      message: `Mass deletion guard triggered: ${deletedList.length} deleted files exceed max threshold ${maxDeletions}.`,
      paths: deletedList,
    });
  }

  // 6. Sensitive file changes (lockfile, package.json, migrations, workflows, .env.example)
  const sensitiveList = Array.from(sensitiveChanges).sort();
  if (sensitiveList.length > 0) {
    const migrationChanges = sensitiveList.filter((p) => /migrations\/.+\.sql$/.test(p));
    if (migrationChanges.length > 0 && !allowSensitiveChanges) {
      blockers.push({
        code: 'MIGRATION_CHANGE_REQUIRES_REVIEW',
        message: `Database migration change(s) require explicit report & review: ${migrationChanges.join(', ')}`,
        paths: migrationChanges,
      });
    } else {
      warnings.push({
        code: 'SENSITIVE_FILE_MODIFIED',
        message: `Sensitive config/workflow/lockfile modified: ${sensitiveList.join(', ')}`,
        paths: sensitiveList,
      });
    }
  }

  if (binaryAffected.size > 0) {
    const deletedBinaries = Array.from(binaryAffected).filter((x) => x.startsWith('deleted:'));
    if (deletedBinaries.length > 0) {
      warnings.push({
        code: 'BINARY_ASSET_DELETED',
        message: `Binary asset(s) deleted: ${deletedBinaries.join(', ')}`,
        paths: deletedBinaries,
      });
    }
  }

  const ok = blockers.length === 0;
  return {
    ok,
    checkedAt: new Date().toISOString(),
    rootDir,
    git,
    sourceFileCount: current.sourceFileCount,
    binaryFileCount: current.binaryFileCount,
    manifestDigest: current.manifestDigest,
    approvedDeletionsCount: approvedEntries.length,
    approvedDeletionsUsed,
    unapprovedDeletions,
    sensitiveChanges: sensitiveList,
    binaryChanges: Array.from(binaryAffected).sort(),
    blockers,
    warnings,
    manifestDiffSummary: manifestDiff
      ? {
          identical: manifestDiff.identical,
          unchangedCount: manifestDiff.unchangedCount,
          added: manifestDiff.added.length,
          modified: manifestDiff.modified.length,
          deleted: manifestDiff.deleted.length,
        }
      : null,
  };
}

function parseArgs(argv) {
  const opts = {
    root: process.cwd(),
    baseline: null,
    approved: null,
    maxDeletions: 2,
    maxDropRatio: 0.05,
    ci: false,
    json: false,
    allowSensitiveChanges: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') opts.root = argv[++i];
    else if (arg === '--baseline') opts.baseline = argv[++i];
    else if (arg === '--approved') opts.approved = argv[++i];
    else if (arg === '--max-deletions') opts.maxDeletions = Number(argv[++i]);
    else if (arg === '--max-drop-ratio') opts.maxDropRatio = Number(argv[++i]);
    else if (arg === '--ci') opts.ci = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--allow-sensitive-changes') opts.allowSensitiveChanges = true;
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const result = evaluateSyncSafety({ ...opts, requireBaseline: !opts.ci });
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(
      `[sync-safety-check] ok=${result.ok} sourceFiles=${result.sourceFileCount} binaryFiles=${result.binaryFileCount} digest=${result.manifestDigest.slice(0, 12)}...`
    );
    if (result.git.available) {
      console.log(`  git: branch=${result.git.branch} head=${result.git.headSha.slice(0, 12)} dirty=${result.git.dirty}`);
    } else {
      console.log(`  git: unavailable (${result.git.reason})`);
    }
    for (const w of result.warnings) {
      console.log(`  [WARN] ${w.code}: ${w.message}`);
    }
    for (const b of result.blockers) {
      console.error(`  [BLOCK] ${b.code}: ${b.message}`);
    }
  }
  process.exit(result.ok ? 0 : 1);
}

const isCli =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCli) {
  try {
    main();
  } catch (err) {
    console.error(`[sync-safety-check] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }
}
