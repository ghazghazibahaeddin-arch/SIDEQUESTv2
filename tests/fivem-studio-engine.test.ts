import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeFiveMResource, parseFxManifest } from '../src/lib/fivem-studio/analyzer.ts';
import { auditFiveMResourceSecurity } from '../src/lib/fivem-studio/security-auditor.ts';
import { planFrameworkMigration } from '../src/lib/fivem-studio/migration-assistant.ts';
import { RESOURCE_COLLECTION, getCollectionSummary } from '../src/lib/fivem-studio/resource-catalog.ts';
import { loadWave1ResourceFiles } from '../src/lib/fivem-studio/wave1-loader.ts';
import { extractSafeZipTextFiles, isSafeZipEntryPath } from '../src/lib/fivem-studio/zip-inspector.ts';
import { buildZipBuffer } from '../src/lib/zip-builder.ts';

test('parseFxManifest extracts metadata, scripts, dependencies, and escrow_ignore accurately', () => {
  const manifest = parseFxManifest([
    {
      path: 'fxmanifest.lua',
      content: `
        fx_version 'cerulean'
        game 'gta5'
        lua54 'yes'
        name 'demo_script'
        version '1.2.3'
        shared_scripts { 'config.lua' }
        server_script 'server.lua'
        dependencies { 'qb-core', 'oxmysql' }
        escrow_ignore { 'config.lua' }
      `,
    },
  ]);

  assert.equal(manifest.found, true);
  assert.equal(manifest.fxVersion, 'cerulean');
  assert.equal(manifest.lua54, 'yes');
  assert.equal(manifest.version, '1.2.3');
  assert.deepEqual(manifest.dependencies, ['qb-core', 'oxmysql']);
  assert.deepEqual(manifest.escrowIgnore, ['config.lua']);
});

test('Compatibility Doctor flags missing files and detects QBCore + builds dependency graph', () => {
  const report = analyzeFiveMResource([
    {
      path: 'fxmanifest.lua',
      content: `
        fx_version 'cerulean'
        game 'gta5'
        shared_script 'config.lua'
        server_script 'server/main.lua'
        ui_page 'html/index.html'
        dependencies { 'qb-core', 'oxmysql' }
      `,
    },
    {
      path: 'config.lua',
      content: 'Config = {}\n',
    },
    {
      path: 'server/main.lua',
      content: `
        local QBCore = exports['qb-core']:GetCoreObject()
        local p = QBCore.Functions.GetPlayer(1)
        return p
      `,
    },
  ]);

  assert.equal(report.overallStatus, 'FAIL');
  assert.ok(report.missingFiles.includes('html/index.html'));
  assert.equal(report.primaryFramework, 'QBCore');
  assert.ok(report.dependencyGraph.nodes.some((n) => n.label === 'qb-core'));
  assert.ok(report.checks.some((c) => c.label.includes('FXServer Boot') && c.status === 'NOT TESTED'));
});

test('Secure Event Auditor detects unvalidated money event, SQL concat, and hardcoded webhook', () => {
  const audit = auditFiveMResourceSecurity([
    {
      path: 'client/main.lua',
      content: `local wh = "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456"`,
    },
    {
      path: 'server/main.lua',
      content: `
        RegisterNetEvent('shop:server:buyItem', function(amount)
          local x = amount
          MySQL.query("SELECT * FROM items WHERE name = '" .. x .. "'")
          Player.Functions.AddMoney('cash', amount)
        end)
      `,
    },
  ]);

  assert.equal(audit.status, 'FAIL');
  assert.equal(audit.overallRisk, 'Critical');
  assert.ok(audit.findings.some((f) => f.ruleId === 'HARDCODED_DISCORD_WEBHOOK'));
  assert.ok(audit.findings.some((f) => f.ruleId === 'SQL_STRING_CONCATENATION'));
  assert.ok(audit.findings.some((f) => f.ruleId === 'MISSING_SOURCE_VALIDATION'));
});

test('Framework Migration Assistant maps QBCore calls to Qbox honestly', () => {
  const plan = planFrameworkMigration(
    [
      {
        path: 'fxmanifest.lua',
        content: `fx_version 'cerulean'\ngame 'gta5'\ndependency 'qb-core'\n`,
      },
      {
        path: 'server.lua',
        content: `
          local QBCore = exports['qb-core']:GetCoreObject()
          local Player = QBCore.Functions.GetPlayer(src)
        `,
      },
    ],
    'Qbox'
  );

  assert.equal(plan.sourceFramework, 'QBCore');
  assert.equal(plan.targetFramework, 'Qbox');
  assert.ok(plan.mappings.length >= 2);
  assert.ok(plan.dependenciesToAdd.includes('qbx_core'));
  assert.ok(plan.dependenciesToRemove.includes('qb-core'));
});

test('ZIP Inspector blocks path traversal and reads valid text files cleanly', () => {
  assert.equal(isSafeZipEntryPath('../etc/passwd'), false);
  assert.equal(isSafeZipEntryPath('/abs/file.lua'), false);
  assert.equal(isSafeZipEntryPath('server/main.lua'), true);

  const zipBuf = buildZipBuffer([
    { path: 'fxmanifest.lua', content: "fx_version 'cerulean'\ngame 'gta5'\n" },
    { path: '../evil.lua', content: 'os.execute("whoami")' },
    { path: 'server.lua', content: 'print("hello")\n' },
  ]);

  const result = extractSafeZipTextFiles(zipBuf);
  assert.equal(result.files.length, 2);
  assert.ok(result.rejectedEntries.includes('../evil.lua'));
});

test('All 3 built Wave 1 resources pass static Compatibility Doctor and Security Audit cleanly', () => {
  for (const slug of ['sq_startup_planner', 'sq_event_guard', 'sq_inventory_audit']) {
    const files = loadWave1ResourceFiles(slug);
    assert.ok(files.length >= 5, `${slug} should have at least 5 files`);

    const compat = analyzeFiveMResource(files, slug);
    assert.equal(compat.overallStatus, 'PASS', `${slug} failed compatibility: ${JSON.stringify(compat.diagnostics)}`);
    assert.equal(compat.missingFiles.length, 0);

    const sec = auditFiveMResourceSecurity(files, slug);
    assert.equal(sec.status, 'PASS', `${slug} failed security audit: ${JSON.stringify(sec.findings)}`);
  }
});

test('100-item Resource Collection has 100 unique original concepts priced uniformly at $15 USD', () => {
  const summary = getCollectionSummary();
  assert.equal(summary.total, 100);
  assert.equal(summary.built, 3);
  assert.equal(summary.concepts, 97);
  assert.equal(summary.uniformPriceUsd, 15);
  assert.equal(summary.pricingModel, 'one_time_purchase');
  assert.equal(summary.purchaseChannel, 'tebex_official');

  const codes = new Set(RESOURCE_COLLECTION.map((r) => r.code));
  const slugs = new Set(RESOURCE_COLLECTION.map((r) => r.slug));
  assert.equal(codes.size, 100);
  assert.equal(slugs.size, 100);

  for (const item of RESOURCE_COLLECTION) {
    assert.equal(item.priceUsd, 15);
    assert.equal(item.verification.fxServerBoot, 'NOT TESTED');
    assert.equal(item.verification.inGameTest, 'NOT TESTED');
    assert.equal(item.verification.tebexListing, 'BLOCKED');
  }
});
