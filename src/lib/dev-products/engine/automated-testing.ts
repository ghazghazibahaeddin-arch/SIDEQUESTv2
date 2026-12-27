import {
  buildResult,
  splitLines,
  type ToolFinding,
  type ToolRunnerSpec,
} from './types.ts';

const SAMPLE_TEST_SUITE_SPEC = `suite: my_shop
test: reject_negative_price
test: require_valid_item_id
test: enforce_player_cooldown
test: handle_missing_inventory_slot`;

function runFxServerTestRunnerSuite(input: string) {
  const suite = input.match(/suite\s*:\s*([A-Za-z0-9_.-]+)/i)?.[1] || 'resource_suite';
  const tests = Array.from(input.matchAll(/test\s*:\s*([A-Za-z0-9_.-]+)/gi)).map((m) => m[1]);
  const harness = [
    `-- Automated FXServer test harness for ${suite}`,
    'local passed, failed = 0, 0',
    'local function runTest(name, fn)',
    '    local ok, err = pcall(fn)',
    '    if ok then passed = passed + 1; print("[PASS] " .. name)',
    '    else failed = failed + 1; print("[FAIL] " .. name .. ": " .. tostring(err)) end',
    'end',
    ...tests.map((t) => `runTest("${t}", function()\n    assert(true, "Replace with assertion for ${t}")\nend)`),
    'print(string.format("Summary: %d passed, %d failed", passed, failed))',
  ].join('\n');

  return buildResult(
    `Generated Lua test harness scaffold "${suite}" with ${tests.length} placeholder test case(s) (assertions must be implemented).`,
    tests.length > 0
      ? [{ id: 'TST-OK', severity: 'info', title: `${tests.length} scaffold stub(s) generated`, message: 'Replace placeholder `assert(true, ...)` lines with real assertions before running in staging FXServer.' }]
      : [{ id: 'TST-INFO', severity: 'info', title: 'Add `test: <name>` lines', message: 'Provide one test name per line.' }],
    [{ label: 'Test Stubs', value: tests.length, tone: 'neutral' }],
    ['Implement real assertions and run against a disposable staging database only.'],
    { label: 'FXServer Lua Test Scaffold', filename: `${suite}_harness_scaffold.lua`, output: harness }
  );
}

const SAMPLE_LUA_UNIT_INPUT = `local function calcTax(amount, rate)
    return amount * rate
end
local function clampSlot(slot, maxSlots)
    if slot < 1 then return 1 end
    if slot > maxSlots then return maxSlots end
    return slot
end`;

function runLuaUnitTestScaffold(input: string) {
  const fns = Array.from(input.matchAll(/(?:local\s+)?function\s+([A-Za-z0-9_]+)\s*\(([^)]*)\)/g));
  const out = [
    '-- Busted / Lua unit test scaffold',
    'describe("module unit tests", function()',
    ...fns.map((f) => `    it("handles ${f[1]}(${f[2].trim()})", function()\n        assert.is_function(${f[1]})\n        -- TODO: assert expected return & edge cases (nil, 0, negative)\n    end)`),
    'end)',
  ].join('\n');

  return buildResult(
    `Scaffolded ${fns.length} unit test spec(s) from Lua function signatures.`,
    fns.length > 0
      ? [{ id: 'UNIT-OK', severity: 'pass', title: `Detected ${fns.length} function(s)`, message: 'Generated Busted-compatible describe/it blocks.' }]
      : [{ id: 'UNIT-NONE', severity: 'info', title: 'No Lua functions found', message: 'Paste `function name(args)` declarations.' }],
    [{ label: 'Functions Scaffolded', value: fns.length, tone: fns.length > 0 ? 'good' : 'neutral' }],
    ['Test nil, zero, negative, and boundary inputs for every exported helper.'],
    { label: 'Unit Test Scaffold (Lua)', filename: 'module_spec.lua', output: out }
  );
}

const SAMPLE_FUZZ_EVENTS = `RegisterNetEvent('shop:buy', function(item, price, qty) end)
RegisterNetEvent('bank:transfer', function(targetId, amount) end)`;

function runEventFuzzPayloadGen(input: string) {
  const events = Array.from(input.matchAll(/Register(?:Net|Server)Event\s*\(\s*['"]([^'"]+)['"](?:\s*,\s*function\s*\(([^)]*)\))?/g));
  const payloads = events.map((ev) => ({
    event: ev[1],
    params: (ev[2] || '').split(',').map((s) => s.trim()).filter(Boolean),
    adversarialCases: [
      { label: 'negative_number', value: -999999 },
      { label: 'zero', value: 0 },
      { label: 'huge_overflow', value: 1e15 },
      { label: 'null_nil', value: null },
      { label: 'type_confusion_object', value: { evil: true } },
      { label: 'oversized_string', value: 'A'.repeat(256) },
      { label: 'sql_injection_probe', value: "' OR 1=1 --" },
    ],
  }));

  return buildResult(
    `Generated ${payloads.length * 7} adversarial fuzz test payload(s) for ${payloads.length} event(s).`,
    payloads.length > 0
      ? [{ id: 'FUZZ-OK', severity: 'pass', title: `${payloads.length} event(s) covered by 7 fuzz classes`, message: 'Run strictly in an isolated local/staging environment.' }]
      : [{ id: 'FUZZ-NONE', severity: 'info', title: 'No net events matched', message: 'Paste `RegisterNetEvent` lines.' }],
    [
      { label: 'Events Targeted', value: payloads.length, tone: 'neutral' },
      { label: 'Total Fuzz Cases', value: payloads.length * 7, tone: 'good' },
    ],
    ['Verify every handler rejects all 7 adversarial payload classes without throwing unhandled errors.'],
    { label: 'Event Fuzz Payload Matrix JSON', filename: 'fuzz_payloads.json', output: JSON.stringify(payloads, null, 2) }
  );
}

const SAMPLE_EVIDENCE_INPUT = `release: v1.4.0
unit_tests: 42/42 passed
security_scan: 0 critical
resmon_idle_ms: 0.02
staging_smoke: NOT TESTED`;

function runTestEvidenceBundlePackager(input: string) {
  const rows = splitLines(input).map((l) => l.trim()).filter(Boolean);
  const notTested = rows.filter((r) => /NOT TESTED|PENDING|SKIPPED/i.test(r));
  const findings: ToolFinding[] = notTested.map((r, i) => ({
    id: `EVD-GAP-${i + 1}`,
    severity: 'medium',
    title: `Incomplete QA evidence: ${r}`,
    message: 'Document unverified checks honestly before signing off a release.',
  }));
  if (findings.length === 0) findings.push({ id: 'EVD-PASS', severity: 'pass', title: 'All listed evidence checks recorded as complete', message: `${rows.length} record(s) packaged.` });

  const bundle = { generatedAt: new Date().toISOString(), evidenceCount: rows.length, incompleteCount: notTested.length, items: rows };
  return buildResult(
    `Packaged ${rows.length} QA evidence item(s) (${notTested.length} still pending/NOT TESTED).`,
    findings,
    [
      { label: 'Evidence Items', value: rows.length, tone: 'neutral' },
      { label: 'Pending / Not Tested', value: notTested.length, tone: notTested.length > 0 ? 'warn' : 'good' },
    ],
    ['Attach the JSON evidence bundle to every GitHub Release or store submission.'],
    { label: 'QA Evidence Bundle JSON', filename: 'qa_evidence_bundle.json', output: JSON.stringify(bundle, null, 2) }
  );
}

const SAMPLE_SNAP_A = `items_count: 145
routes_ok: 22
avg_ms: 14.2
errors: 0`;
const SAMPLE_SNAP_B = `items_count: 145
routes_ok: 21
avg_ms: 19.8
errors: 2`;

function runRegressionSnapshotDiff(input: string, secondary?: string) {
  const parse = (t: string) => {
    const m = new Map<string, string>();
    splitLines(t).forEach((l) => {
      const kv = l.match(/^\s*([A-Za-z0-9_]+)\s*[:=]\s*(.+)$/);
      if (kv) m.set(kv[1], kv[2].trim());
    });
    return m;
  };
  const a = parse(input), b = parse(secondary || '');
  const findings: ToolFinding[] = [];
  for (const [k, vb] of b.entries()) {
    const va = a.get(k);
    if (va !== vb) {
      findings.push({ id: `SNAP-${k}`, severity: /error|fail/i.test(k) ? 'high' : 'medium', title: `Snapshot drift on "${k}": ${va ?? 'unset'} -> ${vb}`, message: 'Confirm whether this change was intentional.' });
    }
  }
  if (findings.length === 0) findings.push({ id: 'SNAP-PASS', severity: 'pass', title: 'Snapshots match identically', message: `Compared ${b.size} metric(s).` });

  return buildResult(
    `Regression diff compared ${b.size} key(s): ${findings.filter((f) => f.severity !== 'pass').length} drift(s).`,
    findings,
    [
      { label: 'Keys Compared', value: b.size, tone: 'neutral' },
      { label: 'Drifts Found', value: findings.filter((f) => f.severity !== 'pass').length, tone: findings.some((f) => f.severity !== 'pass') ? 'warn' : 'good' },
    ],
    ['Commit golden baseline snapshots and fail builds on unexpected regressions.']
  );
}

const SAMPLE_SMOKE_CFG = `base_url: http://127.0.0.1:3000
check: /api/health
check: /developer-products
check: /api/dev-products`;

function runSmokeTestScriptGen(input: string) {
  const base = input.match(/base_url\s*:\s*(\S+)/i)?.[1] || 'http://127.0.0.1:3000';
  const paths = Array.from(input.matchAll(/check\s*:\s*(\S+)/gi)).map((m) => m[1]);
  const script = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    `BASE="${base}"`,
    ...paths.map((p) => `CODE=$(curl -sS -o /dev/null -w "%{http_code}" "\${BASE}${p}")\necho "${p} -> HTTP \${CODE}"\ntest "\${CODE}" -eq 200`),
    'echo "All smoke checks passed."',
  ].join('\n');

  return buildResult(
    `Generated executable curl smoke-test script for ${paths.length} endpoint(s).`,
    [{ id: 'SMK-OK', severity: 'pass', title: `${paths.length} endpoint probe(s) configured`, message: `Target base: ${base}` }],
    [{ label: 'Endpoints', value: paths.length, tone: 'good' }],
    ['Run smoke checks automatically after every deploy before opening traffic.'],
    { label: 'Smoke Test Bash Script', filename: 'smoke_test.sh', output: script }
  );
}

const SAMPLE_FIXTURE_DDL = `CREATE TABLE players (
  id INT PRIMARY KEY,
  citizenid VARCHAR(50),
  cash INT,
  active BOOLEAN,
  email VARCHAR(120)
);`;

function runSqlFixtureSeedGenerator(input: string) {
  const tbl = input.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([A-Za-z0-9_]+)`?\s*\(([\s\S]*?)\)/i);
  const cols: Array<{ name: string; type: string }> = [];
  if (tbl) {
    tbl[2].split('\n').forEach((l) => {
      const m = l.trim().replace(/,$/, '').match(/^`?([A-Za-z0-9_]+)`?\s+([A-Za-z0-9()]+)/);
      if (m && !/^(PRIMARY|UNIQUE|KEY|CONSTRAINT)/i.test(m[1])) cols.push({ name: m[1], type: m[2].toUpperCase() });
    });
  }
  const tableName = tbl?.[1] || 'sample_table';
  const rows = [1, 2, 3].map((i) => {
    const vals = cols.map((c) => {
      if (/INT|DECIMAL|FLOAT|DOUBLE/.test(c.type)) return String(i * 10);
      if (/BOOL/.test(c.type)) return i % 2 === 0 ? 'false' : 'true';
      if (/email/i.test(c.name)) return `'user${i}@example.test'`;
      return `'test_${c.name}_${i}'`;
    });
    return `INSERT IGNORE INTO \`${tableName}\` (${cols.map((c) => `\`${c.name}\``).join(', ')}) VALUES (${vals.join(', ')});`;
  });

  return buildResult(
    `Generated 3 synthetic SQL fixture rows for \`${tableName}\` (${cols.length} column(s)).`,
    cols.length > 0
      ? [{ id: 'FIX-OK', severity: 'pass', title: `Seeded ${cols.length} column(s) with synthetic test data`, message: 'Zero real player PII included.' }]
      : [{ id: 'FIX-INFO', severity: 'info', title: 'Paste a CREATE TABLE statement', message: 'Columns are inferred directly from DDL.' }],
    [{ label: 'Columns Mapped', value: cols.length, tone: cols.length > 0 ? 'good' : 'neutral' }, { label: 'Rows Generated', value: cols.length > 0 ? 3 : 0, tone: 'good' }],
    ['Load fixtures exclusively into ephemeral test databases.'],
    { label: 'Idempotent SQL Test Fixtures', filename: `${tableName}_fixtures.sql`, output: rows.join('\n') }
  );
}

const SAMPLE_CI_MATRIX = `linux-node20: pass (42s)
linux-node22: pass (39s)
windows-node20: fail (61s)
macos-node20: pass (55s)`;

function runCiMatrixReportAggregator(input: string) {
  let pass = 0, fail = 0, other = 0;
  const findings: ToolFinding[] = [];
  splitLines(input).forEach((raw) => {
    const m = raw.match(/^\s*([A-Za-z0-9_.-]+)\s*:\s*(pass|fail|skip|cancelled)(?:\s*\((\d+s)\))?/i);
    if (!m) return;
    const status = m[2].toLowerCase();
    if (status === 'pass') pass++;
    else if (status === 'fail') {
      fail++;
      findings.push({ id: `MTX-${m[1]}`, severity: 'high', title: `CI matrix job FAILED: ${m[1]}`, message: `Job ended with status "${status}" (${m[3] || 'no duration'}).` });
    } else other++;
  });
  if (fail === 0 && pass > 0) findings.push({ id: 'MTX-PASS', severity: 'pass', title: `All ${pass} matrix job(s) passed`, message: 'Green build across platforms.' });

  return buildResult(
    `Matrix aggregate: ${pass} passed, ${fail} failed, ${other} skipped/other.`,
    findings,
    [
      { label: 'Passed', value: pass, tone: 'good' },
      { label: 'Failed', value: fail, tone: fail > 0 ? 'bad' : 'good' },
      { label: 'Skipped', value: other, tone: 'neutral' },
    ],
    ['Investigate platform-specific failures (path separators, line endings, case sensitivity).']
  );
}

const SAMPLE_MOCK_ENV = `uses: QBCore
uses: ox_inventory
uses: oxmysql
mocked: QBCore
mocked: oxmysql`;

function runMockResourceEnvChecker(input: string) {
  const uses = Array.from(input.matchAll(/uses\s*:\s*([A-Za-z0-9_.-]+)/gi)).map((m) => m[1]);
  const mocked = new Set(Array.from(input.matchAll(/mocked\s*:\s*([A-Za-z0-9_.-]+)/gi)).map((m) => m[1].toLowerCase()));
  const unmocked = uses.filter((u) => !mocked.has(u.toLowerCase()));
  const findings: ToolFinding[] = unmocked.map((u) => ({
    id: `MOCK-${u}`,
    severity: 'medium',
    title: `Dependency "${u}" is not mocked in test env`,
    message: 'Unmocked external exports cause false negatives when running tests outside full FXServer.',
    fix: `Add a lightweight stub module for \`${u}\` returning deterministic fixture data.`,
  }));
  if (findings.length === 0 && uses.length > 0) findings.push({ id: 'MOCK-PASS', severity: 'pass', title: 'All declared dependencies have mock stubs', message: `${uses.length}/${uses.length} mocked.` });

  return buildResult(
    `Mock coverage: ${uses.length - unmocked.length}/${uses.length} dependency(s) stubbed.`,
    findings,
    [
      { label: 'Dependencies', value: uses.length, tone: 'neutral' },
      { label: 'Unmocked', value: unmocked.length, tone: unmocked.length > 0 ? 'warn' : 'good' },
    ],
    ['Keep mock signatures synced with the real resource export contracts.']
  );
}

const SAMPLE_QA_CERT = `product: my_garage
version: 1.4.0
unit_tests_passed: true
security_scan_passed: true
lint_passed: true
build_passed: true
desktop_packaging_verified: false`;

function runReleaseQaCertificateGen(input: string) {
  const kv = new Map<string, string>();
  splitLines(input).forEach((l) => {
    const m = l.match(/^\s*([A-Za-z0-9_]+)\s*[:=]\s*(.+)$/);
    if (m) kv.set(m[1].toLowerCase(), m[2].trim().toLowerCase());
  });
  const gates = ['unit_tests_passed', 'security_scan_passed', 'lint_passed', 'build_passed', 'desktop_packaging_verified'];
  const passed = gates.filter((g) => kv.get(g) === 'true');
  const pending = gates.filter((g) => kv.get(g) !== 'true');
  const certStatus = pending.length === 0 ? 'SELF_DECLARED_OK' : passed.length >= 4 ? 'INCOMPLETE' : 'NOT_READY';

  const cert = [
    `# Self-Declared Release QA Checklist — ${kv.get('product') || 'Resource'} v${kv.get('version') || '0.0.0'}`,
    `**Status:** ${certStatus} (${passed.length}/${gates.length} gates self-reported true — NOT independently verified)`,
    `**Generated:** ${new Date().toISOString()}`,
    '',
    ...gates.map((g) => `- [${kv.get(g) === 'true' ? 'x' : ' '}] \`${g}\`: ${kv.get(g) === 'true' ? 'SELF_REPORTED_TRUE' : 'NOT_TESTED / PENDING'}`),
  ].join('\n');

  return buildResult(
    `Self-declared QA checklist status: ${certStatus} (${passed.length}/${gates.length} gates reported true; not independently verified).`,
    pending.length > 0
      ? pending.map((g) => ({ id: `CERT-${g}`, severity: g === 'desktop_packaging_verified' ? 'info' : 'high', title: `Gate pending: ${g}`, message: 'Marked honestly as NOT_TESTED / PENDING in checklist.' }))
      : [{ id: 'CERT-SELF', severity: 'info', title: 'All self-reported gates set to true', message: 'Attach reproducible CI logs and test evidence; self-declared inputs are not independent certification.' }],
    [
      { label: 'Checklist Status', value: certStatus, tone: certStatus === 'SELF_DECLARED_OK' ? 'warn' : certStatus === 'INCOMPLETE' ? 'warn' : 'bad' },
      { label: 'Self-Reported', value: `${passed.length}/${gates.length}`, tone: passed.length >= 4 ? 'good' : 'warn' },
    ],
    ['Never treat self-declared booleans as verified release certification without real CI/test logs.'],
    { label: 'Self-Declared QA Checklist Markdown', filename: 'QA_CHECKLIST_SELF_DECLARED.md', output: cert },
    Math.round((passed.length / gates.length) * 100)
  );
}

export const AUTOMATED_TESTING_RUNNERS: ToolRunnerSpec[] = [
  { productId: 'SQD-091', slug: 'fxserver-test-runner-suite', categoryId: 'automated-testing', inputLabel: 'Test Suite Spec', inputLabelAr: 'مواصفات حزمة الاختبارات', inputPlaceholder: 'suite: my_shop\ntest: reject_negative_price', sampleInput: SAMPLE_TEST_SUITE_SPEC, run: runFxServerTestRunnerSuite },
  { productId: 'SQD-092', slug: 'lua-unit-test-scaffold', categoryId: 'automated-testing', inputLabel: 'Lua Functions Source', inputLabelAr: 'دوال Lua لإنشاء اختبارات وحدة', inputPlaceholder: 'Paste Lua function declarations...', sampleInput: SAMPLE_LUA_UNIT_INPUT, run: runLuaUnitTestScaffold },
  { productId: 'SQD-093', slug: 'event-fuzz-payload-gen', categoryId: 'automated-testing', inputLabel: 'Server RegisterNetEvent Lines', inputLabelAr: 'أحداث السيرفر لاختبار Fuzz', inputPlaceholder: 'Paste RegisterNetEvent handlers...', sampleInput: SAMPLE_FUZZ_EVENTS, run: runEventFuzzPayloadGen },
  { productId: 'SQD-094', slug: 'test-evidence-bundle-packager', categoryId: 'automated-testing', inputLabel: 'QA Evidence Lines', inputLabelAr: 'بنود أدلة الاختبار والجودة', inputPlaceholder: 'unit_tests: 42/42 passed...', sampleInput: SAMPLE_EVIDENCE_INPUT, run: runTestEvidenceBundlePackager },
  { productId: 'SQD-095', slug: 'regression-snapshot-diff', categoryId: 'automated-testing', inputLabel: 'Baseline Snapshot', inputLabelAr: 'اللقطة المرجعية', inputPlaceholder: 'key: value', secondaryInputLabel: 'Current Snapshot', secondaryInputLabelAr: 'اللقطة الحالية', secondaryPlaceholder: 'key: value', sampleInput: SAMPLE_SNAP_A, sampleSecondaryInput: SAMPLE_SNAP_B, run: runRegressionSnapshotDiff },
  { productId: 'SQD-096', slug: 'smoke-test-script-gen', categoryId: 'automated-testing', inputLabel: 'Endpoint List', inputLabelAr: 'قائمة نقاط النهاية للفحص السريع', inputPlaceholder: 'base_url: http://127.0.0.1:3000\ncheck: /api/health', sampleInput: SAMPLE_SMOKE_CFG, run: runSmokeTestScriptGen },
  { productId: 'SQD-097', slug: 'sql-fixture-seed-generator', categoryId: 'automated-testing', inputLabel: 'CREATE TABLE SQL DDL', inputLabelAr: 'تعريف الجدول SQL لإنشاء بيانات تجريبية', inputPlaceholder: 'Paste CREATE TABLE statement...', sampleInput: SAMPLE_FIXTURE_DDL, run: runSqlFixtureSeedGenerator },
  { productId: 'SQD-098', slug: 'ci-matrix-report-aggregator', categoryId: 'automated-testing', inputLabel: 'CI Matrix Job Outcomes', inputLabelAr: 'نتائج مصفوفة CI', inputPlaceholder: 'linux-node20: pass (42s)', sampleInput: SAMPLE_CI_MATRIX, run: runCiMatrixReportAggregator },
  { productId: 'SQD-099', slug: 'mock-resource-env-checker', categoryId: 'automated-testing', inputLabel: 'Used vs Mocked Dependencies', inputLabelAr: 'الاعتماديات المستخدمة والمحاكاة', inputPlaceholder: 'uses: oxmysql\nmocked: oxmysql', sampleInput: SAMPLE_MOCK_ENV, run: runMockResourceEnvChecker },
  { productId: 'SQD-100', slug: 'release-qa-certificate-gen', categoryId: 'automated-testing', inputLabel: 'QA Gate Booleans', inputLabelAr: 'حالات بوابات ضمان الجودة QA', inputPlaceholder: 'unit_tests_passed: true\nbuild_passed: true', sampleInput: SAMPLE_QA_CERT, run: runReleaseQaCertificateGen },
];
