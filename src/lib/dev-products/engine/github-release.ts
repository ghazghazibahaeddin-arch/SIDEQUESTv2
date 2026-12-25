import {
  buildResult,
  splitLines,
  type ToolFinding,
  type ToolRunnerSpec,
} from './types.ts';

// Pure-TypeScript FIPS 180-4 SHA-256 so SQD-086 works identically on browser, Bun, and Node with zero node:* imports.
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotr(n: number, b: number) {
  return (n >>> b) | (n << (32 - b));
}

export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let i = 0; i < paddedLen; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = dv.getUint32(i + j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let j = 0; j < 64; j++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[j] + w[j]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, '0')).join('');
}

const SAMPLE_RELEASE_CHECK = `fxmanifest.lua
README.md
LICENSE
CHANGELOG.md
client/main.lua
server/main.lua
.env
tests/smoke.test.ts`;

function runReleaseReadinessGatekeeper(input: string) {
  const files = splitLines(input).map((s) => s.trim()).filter(Boolean);
  const has = (name: string) => files.some((f) => f.toLowerCase() === name.toLowerCase());
  const findings: ToolFinding[] = [];

  for (const req of ['fxmanifest.lua', 'README.md', 'LICENSE', 'CHANGELOG.md']) {
    if (!has(req)) {
      findings.push({ id: `REL-MISS-${req}`, severity: req === 'fxmanifest.lua' ? 'critical' : 'medium', title: `Missing required release file: ${req}`, message: `Include \`${req}\` before tagging a production release.` });
    }
  }
  const forbidden = files.filter((f) => /(?:^\.env|secrets\.cfg|\.key$|\.pem$|node_modules\/)/i.test(f));
  forbidden.forEach((f) => {
    findings.push({ id: `REL-FORB-${f}`, severity: 'critical', rule: 'forbidden-release-file', title: `Forbidden secret/artifact file in release list: ${f}`, message: 'Remove secrets and build caches before packaging.', fix: 'Exclude via `.gitignore` and release packager allowlist.' });
  });
  if (findings.length === 0) findings.push({ id: 'REL-PASS', severity: 'pass', title: 'All release gate checks passed', message: `${files.length} file(s) cleared for tagging.` });

  return buildResult(
    `Release gate: ${findings.some((f) => f.severity === 'critical') ? 'BLOCKED' : 'READY'} (${files.length} file(s) checked).`,
    findings,
    [
      { label: 'Decision', value: findings.some((f) => f.severity === 'critical') ? 'BLOCK' : 'GO', tone: findings.some((f) => f.severity === 'critical') ? 'bad' : 'good' },
      { label: 'Files Checked', value: files.length, tone: 'neutral' },
      { label: 'Forbidden Hits', value: forbidden.length, tone: forbidden.length > 0 ? 'bad' : 'good' },
    ],
    ['Automate this gate inside GitHub Actions on every release tag (`v*.*.*`).']
  );
}

const SAMPLE_COMMITS = `feat(inventory): add ox_inventory stash validation
fix(bank): block negative withdrawal amounts
perf(hud): switch Wait(0) loop to adaptive sleep
docs(readme): document convar setup
chore: bump release version to 1.4.0`;

function runChangelogCommitFormatter(input: string) {
  const feats: string[] = [], fixes: string[] = [], perfs: string[] = [], others: string[] = [];
  const findings: ToolFinding[] = [];
  splitLines(input).forEach((raw, idx) => {
    const line = raw.trim();
    if (!line) return;
    if (/^feat(?:\([^)]+\))?:/i.test(line)) feats.push(line);
    else if (/^fix(?:\([^)]+\))?:/i.test(line)) fixes.push(line);
    else if (/^perf(?:\([^)]+\))?:/i.test(line)) perfs.push(line);
    else if (/^(?:docs|chore|refactor|test|ci)(?:\([^)]+\))?:/i.test(line)) others.push(line);
    else findings.push({ id: `CMT-${idx + 1}`, severity: 'low', line: idx + 1, title: `Non-conventional commit: "${line.slice(0, 50)}"`, message: 'Prefix with `feat:`, `fix:`, `perf:`, `docs:`, or `chore:`.' });
  });

  const md = [
    '## Release Notes',
    ...(feats.length ? ['### Added', ...feats.map((s) => `- ${s}`)] : []),
    ...(fixes.length ? ['### Fixed', ...fixes.map((s) => `- ${s}`)] : []),
    ...(perfs.length ? ['### Performance', ...perfs.map((s) => `- ${s}`)] : []),
    ...(others.length ? ['### Maintenance', ...others.map((s) => `- ${s}`)] : []),
  ].join('\n');

  return buildResult(
    `Formatted ${feats.length + fixes.length + perfs.length + others.length} conventional commit(s) into CHANGELOG Markdown.`,
    findings.length > 0 ? findings : [{ id: 'CMT-PASS', severity: 'pass', title: 'All commits follow Conventional Commits', message: 'Ready for automated release notes.' }],
    [
      { label: 'Features', value: feats.length, tone: 'good' },
      { label: 'Fixes', value: fixes.length, tone: 'good' },
      { label: 'Perf', value: perfs.length, tone: 'neutral' },
    ],
    ['Prepend generated notes to `CHANGELOG.md` on every tagged release.'],
    { label: 'Generated CHANGELOG.md Section', filename: 'CHANGELOG_section.md', output: md }
  );
}

const SAMPLE_CI_SPEC = `resource_name: my_garage
lua_lint: true
secret_scan: true
zip_release: true
branch: main`;

function runGithubActionCiGenerator(input: string) {
  const name = input.match(/resource_name\s*:\s*([A-Za-z0-9_.-]+)/i)?.[1] || 'my_resource';
  const branch = input.match(/branch\s*:\s*([A-Za-z0-9_.-]+)/i)?.[1] || 'main';
  const yml = `name: ${name} CI
on:
  push:
    branches: [${branch}]
    tags: ['v*']
  pull_request:
    branches: [${branch}]
jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Check fxmanifest.lua exists
        run: test -f fxmanifest.lua
      - name: Check no .env or secrets committed
        run: |
          if git ls-files | grep -E '^(\\.env|secrets\\.cfg|.*\\.key)$'; then
            echo "Forbidden secret file tracked in git"; exit 1;
          fi
      - name: Package clean release zip
        run: zip -r "${name}-\${{ github.ref_name }}.zip" . -x ".git/*" ".github/*" "tests/*" "*.env"
`;
  return buildResult(
    `Generated GitHub Actions CI workflow for "${name}" (branch: ${branch}).`,
    [{ id: 'CI-OK', severity: 'pass', title: 'Workflow YAML ready for `.github/workflows/ci.yml`', message: 'Includes manifest check, secret-file guard, and clean ZIP packaging.' }],
    [{ label: 'Target Branch', value: branch, tone: 'neutral' }, { label: 'Artifact Zip', value: `${name}.zip`, tone: 'good' }],
    ['Pin third-party GitHub Actions to commit SHAs for stronger supply-chain security.'],
    { label: 'GitHub Actions Workflow YAML', filename: 'ci.yml', output: yml }
  );
}

const SAMPLE_ZIP_FILES = `fxmanifest.lua
client/main.lua
server/main.lua
.git/config
.env.local
node_modules/chalk/index.js
README.md
stream/custom_car.yft`;

function runZipReleasePackager(input: string) {
  const files = splitLines(input).map((s) => s.trim()).filter(Boolean);
  const excludeRe = /(?:^\.git\/|^\.env|secrets\.cfg|^node_modules\/|\.DS_Store$|Thumbs\.db$|\.log$|\.tmp$)/i;
  const included = files.filter((f) => !excludeRe.test(f));
  const excluded = files.filter((f) => excludeRe.test(f));

  return buildResult(
    `Release package plan: ${included.length} file(s) included, ${excluded.length} junk/secret file(s) excluded.`,
    excluded.length > 0
      ? [{ id: 'ZIP-EXC', severity: 'low', title: `Excluded ${excluded.length} unsafe/unneeded file(s)`, message: excluded.join(', ') }]
      : [{ id: 'ZIP-PASS', severity: 'pass', title: 'All listed files are clean for packaging', message: `${included.length} file(s) approved.` }],
    [
      { label: 'Included', value: included.length, tone: 'good' },
      { label: 'Excluded', value: excluded.length, tone: excluded.length > 0 ? 'warn' : 'good' },
    ],
    ['Run `zip -r release.zip ...` using only the allowlisted paths.'],
    { label: 'Clean ZIP Packaging Command', filename: 'package_release.sh', output: `#!/usr/bin/env bash\nset -euo pipefail\nzip -r release.zip \\\n${included.map((f) => `  "${f}"`).join(' \\\n')}\n` }
  );
}

const SAMPLE_LICENSE_FILES = `// Copyright (c) 2026 StudioX — MIT License
-- No license header in this Lua file
/* SPDX-License-Identifier: Apache-2.0 */`;

function runLicenseHeaderCompliance(input: string) {
  const lines = splitLines(input).filter((l) => l.trim().length > 0);
  const compliant = lines.filter((l) => /SPDX-License-Identifier|Copyright|MIT License|Apache-2\.0|GPL-3\.0/i.test(l));
  const missing = lines.length - compliant.length;

  return buildResult(
    `License header compliance: ${compliant.length}/${lines.length} header line(s) compliant.`,
    missing > 0
      ? [{ id: 'LIC-MISS', severity: 'low', title: `${missing} file/header snippet(s) missing SPDX license tag`, message: 'Add `-- SPDX-License-Identifier: MIT` (or your license) to file headers.' }]
      : [{ id: 'LIC-PASS', severity: 'pass', title: 'All checked headers include license tags', message: 'SPDX/copyright compliance satisfied.' }],
    [
      { label: 'Compliant', value: compliant.length, tone: 'good' },
      { label: 'Missing Header', value: missing, tone: missing > 0 ? 'warn' : 'good' },
    ],
    ['Include a root `LICENSE` file and SPDX identifiers across redistributable modules.']
  );
}

const SAMPLE_SHA_INPUT = `fxmanifest.lua: version '1.4.0'
client/main.lua: print('ready')
server/main.lua: RegisterNetEvent('job:start')`;

function runSha256ChecksumManifest(input: string) {
  const lines = splitLines(input).map((l) => l.trim()).filter(Boolean);
  const fullHash = sha256Hex(input);
  const entries = lines.map((line, i) => {
    const colon = line.indexOf(':');
    const name = colon > 0 ? line.slice(0, colon).trim() : `artifact_${i + 1}`;
    const body = colon > 0 ? line.slice(colon + 1).trim() : line;
    return `${sha256Hex(body)}  ${name}`;
  });
  entries.push(`${fullHash}  __FULL_MANIFEST_BUNDLE__`);

  return buildResult(
    `Generated real FIPS 180-4 SHA-256 checksums for ${lines.length} entry(s) + full bundle digest.`,
    [{ id: 'SHA-PASS', severity: 'pass', title: 'SHA-256 manifest computed', message: `Bundle digest: ${fullHash.slice(0, 16)}...` }],
    [
      { label: 'Entries Hashed', value: lines.length, tone: 'good' },
      { label: 'Algorithm', value: 'SHA-256', tone: 'neutral' },
    ],
    ['Publish `SHA256SUMS.txt` alongside every ZIP release so server owners can verify integrity.'],
    { label: 'SHA256SUMS.txt Manifest', filename: 'SHA256SUMS.txt', output: entries.join('\n') }
  );
}

const SAMPLE_PR_DIFF = `server/main.lua
sql/migration_003.sql
fxmanifest.lua
ui/index.html`;

function runPrReviewChecklistGen(input: string) {
  const files = splitLines(input).map((s) => s.trim()).filter(Boolean);
  const items: string[] = [
    '- [ ] No hardcoded secrets, webhooks, or credentials added',
    '- [ ] Changes tested cleanly on staging FXServer before merge',
  ];
  if (files.some((f) => /server/i.test(f))) items.push('- [ ] All new RegisterNetEvent handlers validate `source`, permissions, and numeric bounds');
  if (files.some((f) => /\.sql$/i.test(f))) items.push('- [ ] SQL migrations are idempotent (`IF NOT EXISTS` / `INSERT IGNORE`) and indexed');
  if (files.some((f) => /fxmanifest/i.test(f))) items.push('- [ ] `fxmanifest.lua` version bumped and dependencies ordered properly');
  if (files.some((f) => /ui\/|\.html$|\.js$/i.test(f))) items.push('- [ ] NUI code uses `textContent` (no `innerHTML`/`eval`) and invokes `cb(...)`');

  return buildResult(
    `Generated ${items.length}-point tailored PR review checklist from ${files.length} changed file(s).`,
    [{ id: 'PR-PASS', severity: 'pass', title: 'Checklist generated', message: 'Attach directly to your GitHub Pull Request description.' }],
    [{ label: 'Changed Files', value: files.length, tone: 'neutral' }, { label: 'Checklist Items', value: items.length, tone: 'good' }],
    ['Require at least one reviewer sign-off on every item touching SQL or server events.'],
    { label: 'PR Review Checklist Markdown', filename: 'pr_checklist.md', output: `## PR Review Checklist\n${items.join('\n')}` }
  );
}

const SAMPLE_SEMVER_INPUT = `fxmanifest: 1.4.0
package_json: 1.4.0
git_tag: v1.3.9
changelog: 1.4.0`;

function runTagSemverSyncChecker(input: string) {
  const versions = new Map<string, string>();
  splitLines(input).forEach((l) => {
    const m = l.match(/^\s*([A-Za-z0-9_.-]+)\s*[:=]\s*v?(\d+\.\d+\.\d+)/i);
    if (m) versions.set(m[1], m[2]);
  });
  const unique = Array.from(new Set(versions.values()));
  const findings: ToolFinding[] = [];

  if (unique.length > 1) {
    findings.push({
      id: 'SEM-MISMATCH',
      severity: 'high',
      rule: 'semver-drift',
      title: `Version mismatch detected across files: ${unique.join(' vs ')}`,
      message: Array.from(versions.entries()).map(([k, v]) => `${k}=${v}`).join(', '),
      fix: 'Align `fxmanifest.lua`, `package.json`, `CHANGELOG.md`, and Git tag to the exact same semver before releasing.',
    });
  } else if (unique.length === 1) {
    findings.push({ id: 'SEM-PASS', severity: 'pass', title: `All ${versions.size} source(s) synced at v${unique[0]}`, message: 'Semver tags match across all artifacts.' });
  } else {
    findings.push({ id: 'SEM-NONE', severity: 'info', title: 'No semver strings found', message: 'Provide lines like `fxmanifest: 1.4.0` and `git_tag: v1.4.0`.' });
  }

  return buildResult(
    `Semver sync check: ${unique.length <= 1 ? 'IN SYNC' : 'DRIFT DETECTED'} (${versions.size} source(s)).`,
    findings,
    [
      { label: 'Sources Checked', value: versions.size, tone: 'neutral' },
      { label: 'Distinct Versions', value: unique.length, tone: unique.length === 1 ? 'good' : 'bad' },
    ],
    ['Fail release workflows automatically when `git tag` disagrees with `fxmanifest.lua`.']
  );
}

const SAMPLE_UPDATE_FEED = `name: my_garage
version: 1.4.2
download_url: https://github.com/org/my_garage/releases/download/v1.4.2/my_garage.zip
notes: Fixed impound duplicate bug and reduced idle resmon to 0.01ms`;

function runUpdateFeedJsonBuilder(input: string) {
  const m = new Map<string, string>();
  splitLines(input).forEach((l) => {
    const kv = l.match(/^\s*([A-Za-z0-9_]+)\s*[:=]\s*(.+)$/);
    if (kv) m.set(kv[1].toLowerCase(), kv[2].trim());
  });
  const dl = m.get('download_url') || '';
  const findings: ToolFinding[] = [];
  if (dl && !dl.startsWith('https://')) {
    findings.push({ id: 'UPD-TLS', severity: 'high', title: 'Update download URL must use HTTPS', message: 'Plaintext downloads risk tampering.' });
  } else {
    findings.push({ id: 'UPD-PASS', severity: 'pass', title: 'Update feed JSON ready', message: 'Host as `version.json` on GitHub Releases or raw CDN.' });
  }
  const feed = {
    resource: m.get('name') || 'resource',
    latestVersion: m.get('version') || '1.0.0',
    releasedAt: new Date().toISOString().slice(0, 10),
    downloadUrl: dl,
    notes: m.get('notes') || '',
  };

  return buildResult(
    `Built update feed JSON for ${feed.resource} v${feed.latestVersion}.`,
    findings,
    [{ label: 'Version', value: feed.latestVersion, tone: 'good' }, { label: 'HTTPS', value: dl.startsWith('https://') ? 'Yes' : 'No', tone: dl.startsWith('https://') ? 'good' : 'bad' }],
    ['Include SHA-256 hash inside update feeds for tamper verification.'],
    { label: 'version.json Update Feed', filename: 'version.json', output: JSON.stringify(feed, null, 2) }
  );
}

const SAMPLE_DOCS_MD = `# My Resource Docs
Check [Docs](https://docs.example.com/guide)
Old link: [Legacy](http://insecure.example.com/api)
Broken anchor: [Setup](#)
Missing file: [Config](./missing_file.md)`;

function runDocsLinkRotChecker(input: string) {
  const links = Array.from(input.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g));
  const findings: ToolFinding[] = [];

  links.forEach((m, i) => {
    const [, text, url] = m;
    if (url === '#' || url.trim() === '') {
      findings.push({ id: `DOC-EMPTY-${i + 1}`, severity: 'medium', rule: 'empty-link', title: `Empty/placeholder link on "${text}"`, message: `Target is "${url}".`, fix: 'Replace with a valid section anchor or URL.' });
    } else if (/^http:\/\//i.test(url)) {
      findings.push({ id: `DOC-HTTP-${i + 1}`, severity: 'low', rule: 'insecure-http-link', title: `Plaintext http:// link: ${url}`, message: 'Prefer HTTPS documentation URLs.', fix: url.replace(/^http:\/\//i, 'https://') });
    } else if (/YOUR_|example\.com\/todo|localhost/i.test(url)) {
      findings.push({ id: `DOC-PLACE-${i + 1}`, severity: 'low', rule: 'placeholder-url', title: `Placeholder or localhost link: ${url}`, message: 'Replace before publishing docs.' });
    }
  });

  if (findings.length === 0) findings.push({ id: 'DOC-PASS', severity: 'pass', title: `All ${links.length} Markdown link(s) passed static checks`, message: 'No empty, plaintext http://, or localhost placeholders found.' });

  return buildResult(
    `Scanned ${links.length} Markdown link(s): ${findings.filter((f) => f.severity !== 'pass').length} issue(s) flagged.`,
    findings,
    [
      { label: 'Links Found', value: links.length, tone: 'neutral' },
      { label: 'Issues', value: findings.filter((f) => f.severity !== 'pass').length, tone: findings.some((f) => f.severity !== 'pass') ? 'warn' : 'good' },
    ],
    ['Run a live HTTP HEAD check in CI to verify external links return 200 OK.']
  );
}

export const GITHUB_RELEASE_RUNNERS: ToolRunnerSpec[] = [
  { productId: 'SQD-081', slug: 'release-readiness-gatekeeper', categoryId: 'github-release', inputLabel: 'Release File List', inputLabelAr: 'قائمة ملفات الإصدار', inputPlaceholder: 'List files to include in release...', sampleInput: SAMPLE_RELEASE_CHECK, run: runReleaseReadinessGatekeeper },
  { productId: 'SQD-082', slug: 'changelog-commit-formatter', categoryId: 'github-release', inputLabel: 'Commit History Lines', inputLabelAr: 'رسائل الـ Commits', inputPlaceholder: 'feat(core): add validation...', sampleInput: SAMPLE_COMMITS, run: runChangelogCommitFormatter },
  { productId: 'SQD-083', slug: 'github-action-ci-generator', categoryId: 'github-release', inputLabel: 'Workflow Spec', inputLabelAr: 'مواصفات سير العمل CI', inputPlaceholder: 'resource_name: my_garage\nbranch: main', sampleInput: SAMPLE_CI_SPEC, run: runGithubActionCiGenerator },
  { productId: 'SQD-084', slug: 'zip-release-packager', categoryId: 'github-release', inputLabel: 'Workspace File Paths', inputLabelAr: 'مسارات ملفات المشروع', inputPlaceholder: 'Paste file paths one per line...', sampleInput: SAMPLE_ZIP_FILES, run: runZipReleasePackager },
  { productId: 'SQD-085', slug: 'license-header-compliance', categoryId: 'github-release', inputLabel: 'File Header Lines', inputLabelAr: 'أسطر التراخيص في الملفات', inputPlaceholder: 'Paste top header lines...', sampleInput: SAMPLE_LICENSE_FILES, run: runLicenseHeaderCompliance },
  { productId: 'SQD-086', slug: 'sha256-checksum-manifest', categoryId: 'github-release', inputLabel: 'Artifact Name: Content Lines', inputLabelAr: 'أسطر الملفات لحساب بصمة SHA-256', inputPlaceholder: 'fxmanifest.lua: version "1.0.0"', sampleInput: SAMPLE_SHA_INPUT, run: runSha256ChecksumManifest },
  { productId: 'SQD-087', slug: 'pr-review-checklist-gen', categoryId: 'github-release', inputLabel: 'Changed File Paths', inputLabelAr: 'الملفات المعدلة في PR', inputPlaceholder: 'server/main.lua\nsql/001.sql', sampleInput: SAMPLE_PR_DIFF, run: runPrReviewChecklistGen },
  { productId: 'SQD-088', slug: 'tag-semver-sync-checker', categoryId: 'github-release', inputLabel: 'Version Declarations', inputLabelAr: 'إصدارات الملفات والوسوم', inputPlaceholder: 'fxmanifest: 1.4.0\ngit_tag: v1.4.0', sampleInput: SAMPLE_SEMVER_INPUT, run: runTagSemverSyncChecker },
  { productId: 'SQD-089', slug: 'update-feed-json-builder', categoryId: 'github-release', inputLabel: 'Release Metadata', inputLabelAr: 'بيانات الإصدار والتحديث', inputPlaceholder: 'name: my_garage\nversion: 1.4.2', sampleInput: SAMPLE_UPDATE_FEED, run: runUpdateFeedJsonBuilder },
  { productId: 'SQD-090', slug: 'docs-link-rot-checker', categoryId: 'github-release', inputLabel: 'README / Docs Markdown', inputLabelAr: 'محتوى ملفات التوثيق Markdown', inputPlaceholder: 'Paste Markdown documentation...', sampleInput: SAMPLE_DOCS_MD, run: runDocsLinkRotChecker },
];
