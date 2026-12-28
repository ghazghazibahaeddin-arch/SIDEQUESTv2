import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildManifest,
  compareManifests,
  isSecretPath,
} from '../scripts/project-integrity.mjs';
import {
  CORE_DIRS,
  evaluateSyncSafety,
  parseApprovedDeletionsYaml,
} from '../scripts/sync-safety-check.mjs';
import { compareDeploymentFingerprint } from '../scripts/verify-deployment-fingerprint.mjs';

function makeTempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-sync-test-'));
  for (const d of CORE_DIRS) {
    fs.mkdirSync(path.join(dir, d), { recursive: true });
  }
  fs.writeFileSync(path.join(dir, 'app', 'page.tsx'), 'export default function Home() { return null; }\n');
  fs.writeFileSync(path.join(dir, 'src', 'index.ts'), 'export const version = 1;\n');
  fs.writeFileSync(path.join(dir, 'packages', 'pkg.lua'), 'print("ok")\n');
  fs.mkdirSync(path.join(dir, 'supabase', 'migrations'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'supabase', 'migrations', '0001_init.sql'), 'SELECT 1;\n');
  fs.writeFileSync(path.join(dir, 'tests', 'sample.test.mjs'), '// test\n');
  fs.mkdirSync(path.join(dir, 'docs', 'ai-studio'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'docs', 'ai-studio', 'approved-deletions.yml'),
    'approved_deletions: []\n'
  );
  // Real PNG header binary asset
  fs.writeFileSync(
    path.join(dir, 'public', 'logo.png'),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03])
  );
  fs.writeFileSync(path.join(dir, '.env.example'), 'DATABASE_URL=\nSESSION_SECRET=\n');
  return dir;
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

test('SYNC-01: manifest export is deterministic and stable across repeated runs', () => {
  const dir = makeTempProject();
  try {
    const m1 = buildManifest(dir, { deterministic: true });
    const m2 = buildManifest(dir, { deterministic: true });
    assert.deepEqual(m1, m2);
    assert.equal(m1.binaryFileCount, 1);
    assert.ok(m1.fileCount >= 8);
  } finally {
    cleanup(dir);
  }
});

test('SYNC-02: compareManifests detects added, modified, deleted, and binary asset changes', () => {
  const dir = makeTempProject();
  try {
    const base = buildManifest(dir, { deterministic: true });
    fs.writeFileSync(path.join(dir, 'src', 'index.ts'), 'export const version = 2;\n');
    fs.writeFileSync(path.join(dir, 'src', 'extra.ts'), 'export const extra = true;\n');
    fs.unlinkSync(path.join(dir, 'public', 'logo.png'));
    const next = buildManifest(dir, { deterministic: true });
    const diff = compareManifests(base, next);

    assert.equal(diff.identical, false);
    assert.deepEqual(diff.modified.map((f) => f.path), ['src/index.ts']);
    assert.deepEqual(diff.added.map((f) => f.path), ['src/extra.ts']);
    assert.deepEqual(diff.deleted.map((f) => f.path), ['public/logo.png']);
    assert.deepEqual(diff.binaryChanges, [{ path: 'public/logo.png', change: 'deleted' }]);
  } finally {
    cleanup(dir);
  }
});

test('SYNC-03: secrets never enter manifests or pass isSecretPath check', () => {
  const dir = makeTempProject();
  try {
    fs.writeFileSync(path.join(dir, '.env'), 'DATABASE_URL=postgres://secret:pass@db/prod\n');
    fs.writeFileSync(path.join(dir, '.env.local'), 'SESSION_SECRET=supersecretvalue\n');
    fs.writeFileSync(path.join(dir, 'private.pem'), '-----BEGIN PRIVATE KEY-----\n');
    fs.writeFileSync(path.join(dir, 'service-account.json'), '{"private_key":"secret"}\n');

    const manifest = buildManifest(dir, { deterministic: true });
    const paths = manifest.files.map((f) => f.path);
    assert.ok(paths.includes('.env.example'));
    assert.ok(!paths.includes('.env'));
    assert.ok(!paths.includes('.env.local'));
    assert.ok(!paths.includes('private.pem'));
    assert.ok(!paths.includes('service-account.json'));
    assert.equal(manifest.secretFilesExcludedCount, 4);
    assert.equal(isSecretPath('.env.production'), true);
    assert.equal(isSecretPath('.env.example'), false);
    assert.ok(!JSON.stringify(manifest).includes('supersecretvalue'));
  } finally {
    cleanup(dir);
  }
});

test('SYNC-04: project-integrity refuses to write manifest inside tracked source tree', () => {
  const dir = makeTempProject();
  try {
    let failed = false;
    try {
      execFileSync(
        process.execPath,
        [
          path.resolve('scripts/project-integrity.mjs'),
          '--write-manifest',
          path.join(dir, 'docs', 'bad-manifest.json'),
          '--root',
          dir,
        ],
        { stdio: 'pipe' }
      );
    } catch (err) {
      failed = true;
      assert.match(String(err.stderr || err.message), /Refusing to write manifest/);
    }
    assert.equal(failed, true);
  } finally {
    cleanup(dir);
  }
});

test('SYNC-05: sync gate blocks mass deletion and unapproved single deletion', () => {
  const dir = makeTempProject();
  const basePath = path.join(dir, 'backups', 'base.json');
  try {
    fs.mkdirSync(path.dirname(basePath), { recursive: true });
    const base = buildManifest(dir, { deterministic: true });
    fs.writeFileSync(basePath, JSON.stringify(base));

    // Delete 3 files -> mass deletion + unapproved deletions
    fs.unlinkSync(path.join(dir, 'src', 'index.ts'));
    fs.unlinkSync(path.join(dir, 'packages', 'pkg.lua'));
    fs.unlinkSync(path.join(dir, 'tests', 'sample.test.mjs'));

    const res = evaluateSyncSafety({ root: dir, baseline: basePath, maxDeletions: 2 });
    assert.equal(res.ok, false);
    const codes = res.blockers.map((b) => b.code);
    assert.ok(codes.includes('UNAPPROVED_DELETIONS'));
    assert.ok(codes.includes('MASS_DELETION_BLOCKED'));
  } finally {
    cleanup(dir);
  }
});

test('SYNC-06: deleting one explicitly approved file by human owner is allowed; AI approver is rejected', () => {
  const dir = makeTempProject();
  const basePath = path.join(dir, 'backups', 'base.json');
  try {
    fs.mkdirSync(path.dirname(basePath), { recursive: true });
    const extraPath = path.join(dir, 'src', 'obsolete.ts');
    fs.writeFileSync(extraPath, 'export const old = true;\n');
    const base = buildManifest(dir, { deterministic: true });
    fs.writeFileSync(basePath, JSON.stringify(base));

    fs.unlinkSync(extraPath);

    // AI approver MUST be rejected
    const aiYaml = [
      'approved_deletions:',
      '  - path: "src/obsolete.ts"',
      '    reason: "Unused helper"',
      '    approver: "gemini"',
      '    date: "2026-12-28"',
    ].join('\n');
    assert.equal(parseApprovedDeletionsYaml(aiYaml).length, 0);
    fs.writeFileSync(path.join(dir, 'docs', 'ai-studio', 'approved-deletions.yml'), aiYaml);
    assert.equal(evaluateSyncSafety({ root: dir, baseline: basePath }).ok, false);

    // Human owner approver MUST pass
    const humanYaml = aiYaml.replace('approver: "gemini"', 'approver: "ghazghazibahaeddin"');
    fs.writeFileSync(path.join(dir, 'docs', 'ai-studio', 'approved-deletions.yml'), humanYaml);
    const res = evaluateSyncSafety({ root: dir, baseline: basePath });
    assert.equal(res.ok, true);
    assert.deepEqual(res.approvedDeletionsUsed, ['src/obsolete.ts']);
  } finally {
    cleanup(dir);
  }
});

test('SYNC-07: fault injection — missing core folder, 0-byte source file, and unreviewed migration change are blocked', () => {
  const dir = makeTempProject();
  const basePath = path.join(dir, 'backups', 'base.json');
  try {
    fs.mkdirSync(path.dirname(basePath), { recursive: true });
    fs.writeFileSync(basePath, JSON.stringify(buildManifest(dir, { deterministic: true })));

    // Missing core dir (packages/)
    fs.rmSync(path.join(dir, 'packages'), { recursive: true, force: true });
    // 0-byte source file
    fs.writeFileSync(path.join(dir, 'src', 'index.ts'), '');
    // Unexpected migration change
    fs.writeFileSync(path.join(dir, 'supabase', 'migrations', '0001_init.sql'), 'DROP TABLE users;\n');

    const res = evaluateSyncSafety({ root: dir, baseline: basePath });
    assert.equal(res.ok, false);
    const codes = res.blockers.map((b) => b.code);
    assert.ok(codes.includes('MISSING_CORE_DIR'));
    assert.ok(codes.includes('ZERO_BYTE_SOURCE_FILE'));
    assert.ok(codes.includes('MIGRATION_CHANGE_REQUIRES_REVIEW'));
  } finally {
    cleanup(dir);
  }
});

test('SYNC-08: fault injection — stale deployment vs matching fingerprint detector', () => {
  const stale = compareDeploymentFingerprint({
    observed: {
      httpStatus: 404,
      body: null,
      htmlBuildMarker: 'oS27_mqugPCIlJAqpjETM',
    },
    expectedBuildId: 'build-20261228-rc1',
    expectedCommitSha: 'abcdef1234567890',
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.status, 'STALE_OR_MISMATCHED_DEPLOYMENT');
  assert.ok(stale.reasons.some((r) => r.includes('oS27_mqugPCIlJAqpjETM')));

  const match = compareDeploymentFingerprint({
    observed: {
      httpStatus: 200,
      body: { version: '0.1.0', buildId: 'build-20261228-rc1', commitSha: 'abcdef1234567890' },
      htmlBuildMarker: 'newBuildMarker12345',
    },
    expectedBuildId: 'build-20261228-rc1',
    expectedCommitSha: 'abcdef1234567890',
  });
  assert.equal(match.ok, true);
  assert.equal(match.status, 'DEPLOYMENT_FINGERPRINT_MATCH');
});

test('SYNC-09: fault injection — conflicting edits between GitHub and workspace snapshots are detected accurately', () => {
  const workspaceDir = makeTempProject();
  const githubDir = makeTempProject();
  try {
    // Workspace has unpushed newer file; GitHub has newer remote file; both edited src/index.ts differently
    fs.writeFileSync(path.join(workspaceDir, 'src', 'unpushed.ts'), 'export const ws = true;\n');
    fs.writeFileSync(path.join(workspaceDir, 'src', 'index.ts'), 'export const v = "workspace";\n');

    fs.writeFileSync(path.join(githubDir, 'src', 'remote-only.ts'), 'export const gh = true;\n');
    fs.writeFileSync(path.join(githubDir, 'src', 'index.ts'), 'export const v = "github";\n');

    const wsManifest = buildManifest(workspaceDir, { deterministic: true });
    const ghManifest = buildManifest(githubDir, { deterministic: true });
    const diff = compareManifests(ghManifest, wsManifest);

    assert.deepEqual(diff.added.map((f) => f.path), ['src/unpushed.ts']);
    assert.deepEqual(diff.deleted.map((f) => f.path), ['src/remote-only.ts']);
    assert.deepEqual(diff.modified.map((f) => f.path), ['src/index.ts']);
  } finally {
    cleanup(workspaceDir);
    cleanup(githubDir);
  }
});

test('SYNC-10: ZIP export/import preserves text and binary assets with identical SHA-256 manifest', () => {
  const srcDir = makeTempProject();
  const dstDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-zip-restore-'));
  const zipPath = path.join(os.tmpdir(), `sq-roundtrip-${Date.now()}.zip`);
  try {
    execFileSync('python3', [
      '-c',
      `import zipfile, os, sys
src, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as zf:
    for r, ds, fs in os.walk(src):
        ds.sort()
        for f in sorted(fs):
            p = os.path.join(r, f)
            zf.write(p, os.path.relpath(p, src))`,
      srcDir,
      zipPath,
    ]);
    execFileSync('python3', [
      '-c',
      `import zipfile, sys
with zipfile.ZipFile(sys.argv[1]) as zf:
    zf.extractall(sys.argv[2])`,
      zipPath,
      dstDir,
    ]);

    const mSrc = buildManifest(srcDir, { deterministic: true });
    const mDst = buildManifest(dstDir, { deterministic: true });
    const diff = compareManifests(mSrc, mDst);
    assert.equal(diff.identical, true);
    assert.equal(mSrc.manifestDigest, mDst.manifestDigest);
    assert.equal(mDst.binaryFileCount, 1);
  } finally {
    cleanup(srcDir);
    cleanup(dstDir);
    if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  }
});

test('SYNC-11: disposable git repo branch/commit restore recovers deleted file safely', () => {
  const dir = makeTempProject();
  try {
    const git = (...args) =>
      execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

    git('init');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test User');
    git('add', '.');
    git('commit', '-m', 'baseline');
    git('branch', 'backup/pre-sync-test');
    const baselineSha = git('rev-parse', 'HEAD');

    // Simulate accidental deletion
    fs.unlinkSync(path.join(dir, 'src', 'index.ts'));
    const blocked = evaluateSyncSafety({ root: dir });
    assert.equal(blocked.ok, false);
    assert.ok(blocked.blockers.some((b) => b.code === 'UNAPPROVED_DELETIONS'));

    // Restore single file from backup branch safely (non-force)
    git('checkout', 'backup/pre-sync-test', '--', 'src/index.ts');
    const restored = evaluateSyncSafety({ root: dir });
    assert.equal(restored.ok, true);
    assert.equal(git('rev-parse', 'HEAD'), baselineSha);
  } finally {
    cleanup(dir);
  }
});

test('SYNC-12: recovery docs exist, carry explicit provenance labels, and contain no secret values', () => {
  const requiredDocs = [
    'AGENTS.md',
    'docs/ai-studio/PROJECT_CONTEXT.md',
    'docs/ai-studio/SESSION_LOG.md',
    'docs/ai-studio/STATE_OF_WORK.md',
    'docs/ai-studio/SYNC_PROTOCOL.md',
    'docs/ai-studio/RELEASE_FINGERPRINT.md',
    'docs/ai-studio/RECOVERED_CONTEXT.md',
    'docs/ai-studio/OPEN_QUESTIONS.md',
    'recovery/chat-history-status.md',
    'recovery/SOURCE_MATRIX.csv',
    'recovery/FILE_HASH_MATRIX.csv',
    'recovery/DIFF_REPORT.md',
    'recovery/RECOVERY_REPORT.md',
  ];
  for (const rel of requiredDocs) {
    assert.ok(fs.existsSync(rel), `Missing required deliverable: ${rel}`);
    const content = fs.readFileSync(rel, 'utf8');
    assert.ok(content.length > 100, `Deliverable unexpectedly empty/short: ${rel}`);
    assert.ok(!/postgres(?:ql)?:\/\/[^/\s]+:[^@\s]+@/i.test(content), `Secret DB URL leaked in ${rel}`);
    assert.ok(!/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(content), `Private key leaked in ${rel}`);
  }
  const recovered = fs.readFileSync('docs/ai-studio/RECOVERED_CONTEXT.md', 'utf8');
  for (const label of ['VERIFIED_IN_SOURCE', 'VERIFIED_IN_DEPLOYMENT', 'USER_REPORTED', 'INFERRED', 'UNKNOWN']) {
    assert.ok(recovered.includes(label), `RECOVERED_CONTEXT.md missing label ${label}`);
  }
  const chatStatus = fs.readFileSync('recovery/chat-history-status.md', 'utf8');
  assert.ok(chatStatus.includes('CHAT_HISTORY_RECOVERY_BLOCKED'));
});
