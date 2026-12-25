import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DEVELOPER_PRODUCTS,
  DEV_PRODUCT_BUNDLES,
  DEV_PRODUCT_CATEGORIES,
  getDeveloperProductsSummary,
} from '../src/lib/dev-products/catalog.ts';
import {
  evaluateLicenseActivationAllowed,
  hashDeviceFingerprint,
  hashLicenseKey,
  signLicenseVerificationToken,
  verifyLicenseVerificationToken,
} from '../src/lib/dev-products/licensing.ts';
import { analyzeFiveMResource } from '../src/lib/fivem-studio/analyzer.ts';
import { auditFiveMResourceSecurity } from '../src/lib/fivem-studio/security-auditor.ts';
import { analyzePerformance } from '../src/lib/fivem-studio/performance-lab.ts';
import { analyzeSqlAndDatabase } from '../src/lib/fivem-studio/sql-analyzer.ts';
import { checkReleaseReadiness } from '../src/lib/fivem-studio/release-checker.ts';
import { loadWave1ResourceFiles } from '../src/lib/fivem-studio/wave1-loader.ts';

test('Developer Products catalog contains 10 Category Bundles x 10 tools ($100 / 6 months) strictly separated from FiveM resources', () => {
  const summary = getDeveloperProductsSummary();
  assert.equal(summary.total, 100);
  assert.equal(summary.bundleCount, 10);
  assert.deepEqual(summary.tierPricesUsd, [100]);
  assert.equal(summary.toolsPerBundle, 10);
  assert.equal(summary.categoriesCount, 10);
  assert.equal(summary.built, 100);
  assert.equal(summary.planned, 0);
  assert.equal(summary.bundlePriceUsd, 100);
  assert.equal(summary.bundlePriceMinor, 10000);
  assert.equal(summary.billingInterval, '6_months');
  assert.equal(summary.billingIntervalMonths, 6);
  assert.equal(summary.pricingModel, 'semiannual_subscription');
  assert.equal(summary.pricingScope, 'category_bundle_10_tools');
  assert.equal(summary.currency, 'USD');

  assert.equal(DEV_PRODUCT_BUNDLES.length, 10);
  for (const bundle of DEV_PRODUCT_BUNDLES) {
    assert.equal(bundle.productClass, 'standalone_developer_bundle');
    assert.equal(bundle.isFiveMResource, false);
    assert.equal(bundle.grantsCfxEntitlement, false);
    assert.equal(bundle.pricingTier, 'semiannual_100');
    assert.equal(bundle.priceUsd, 100);
    assert.equal(bundle.priceMinor, 10000);
    assert.equal(bundle.billingInterval, '6_months');
    assert.equal(bundle.billingIntervalMonths, 6);
    assert.equal(bundle.pricingModel, 'semiannual_subscription');
    assert.equal(bundle.whopFallbackTierEnvVar, null);
    assert.equal(bundle.toolsCount, 10);
    assert.equal(bundle.productIds.length, 10);
    const matchingTools = DEVELOPER_PRODUCTS.filter((p) => p.bundleId === bundle.bundleId);
    assert.equal(matchingTools.length, 10, `Bundle ${bundle.bundleId} must include exactly 10 tools`);
  }

  for (const catId of Object.keys(DEV_PRODUCT_CATEGORIES)) {
    const count = DEVELOPER_PRODUCTS.filter((p) => p.categoryId === catId).length;
    assert.equal(count, 10, `Category ${catId} must contain exactly 10 unique tools`);
  }

  const ids = new Set(DEVELOPER_PRODUCTS.map((p) => p.productId));
  const slugs = new Set(DEVELOPER_PRODUCTS.map((p) => p.slug));
  const uniqueness = new Set(DEVELOPER_PRODUCTS.map((p) => p.uniquenessProof));
  assert.equal(ids.size, 100);
  assert.equal(slugs.size, 100);
  assert.equal(uniqueness.size, 100);

  for (const p of DEVELOPER_PRODUCTS) {
    assert.equal(p.productClass, 'standalone_developer_tool');
    assert.equal(p.isFiveMResource, false);
    assert.equal(p.grantsCfxEntitlement, false);
    assert.equal(p.pricingScope, 'category_bundle_10_tools');
    assert.equal(p.priceUsd, 100);
    assert.equal(p.priceMinor, 10000);
    assert.equal(p.billingInterval, '6_months');
    assert.equal(p.billingIntervalMonths, 6);
    assert.equal(p.pricingModel, 'semiannual_subscription');
    assert.ok(/^SQB-\d{2}$/.test(p.bundleId));
    assert.ok(p.problemStatement.length > 20);
    assert.ok(p.testPlan.length > 15);
    assert.equal(p.testResults.sandboxPurchase, 'NOT TESTED');
  }
});

test('Free open-source sq_bridge passes static Compatibility Doctor, Security Auditor, and Release Readiness cleanly', () => {
  const files = loadWave1ResourceFiles('sq_bridge');
  assert.ok(files.some((f) => f.path === 'LICENSE'));
  assert.ok(files.some((f) => f.path === 'CHANGELOG.md'));
  assert.ok(files.some((f) => f.path === 'README.md'));

  const compat = analyzeFiveMResource(files, 'sq_bridge');
  assert.equal(compat.overallStatus, 'PASS');

  const sec = auditFiveMResourceSecurity(files, 'sq_bridge');
  assert.equal(sec.status, 'PASS');
  assert.equal(sec.findings.length, 0);

  const rel = checkReleaseReadiness(files);
  assert.equal(rel.overallStatus, 'PASS');
  assert.equal(rel.recommendedTag, 'v1.0.0');

  const serverLua = files.find((f) => f.path === 'server.lua')?.content || '';
  assert.ok(!/\bloadstring\s*\(/.test(serverLua));
  assert.ok(!/WHOP_API_KEY/i.test(serverLua));
  assert.ok(!/os\.execute/i.test(serverLua));
});

test('Performance Lab detects Wait(0), missing-wait loops, GetGamePool, and parses resmon logs', () => {
  const report = analyzePerformance(
    [
      {
        path: 'client.lua',
        content: `
          CreateThread(function()
            while true do
              Wait(0)
              local peds = GetGamePool('CPed')
            end
          end)
        `,
      },
    ],
    'sq_bridge   0.02 ms   1.2 MiB\nheavy_hud   0.78 ms   9.4 MiB\n'
  );

  assert.equal(report.unthrottledWaits, 1);
  assert.equal(report.heavyPoolScans, 1);
  assert.equal(report.resmonEntries.length, 2);
  assert.equal(report.resmonEntries[0].status, 'ok');
  assert.equal(report.resmonEntries[1].status, 'critical');
  assert.ok(report.score < 100);
});

test('SQL Analyzer flags SQL concatenation, legacy MySQL.Async, SELECT *, and unsafe DROP TABLE', () => {
  const report = analyzeSqlAndDatabase(
    [
      {
        path: 'server.lua',
        content: `MySQL.Async.fetchAll("SELECT * FROM users WHERE name = '" .. name .. "'")\n`,
      },
    ],
    'DROP TABLE players;\n'
  );

  assert.equal(report.overallStatus, 'FAIL');
  assert.ok(report.findings.some((f) => f.ruleId === 'LEGACY_MYSQL_ASYNC'));
  assert.ok(report.findings.some((f) => f.ruleId === 'SQL_STRING_CONCATENATION'));
  assert.ok(report.findings.some((f) => f.ruleId === 'SELECT_STAR_QUERY'));
  assert.ok(report.findings.some((f) => f.ruleId === 'DESTRUCTIVE_DDL_STATEMENT'));
});

test('Developer Product licensing helpers hash keys/devices and enforce signed token tamper protection', () => {
  const secret = 'test-signing-secret-must-be-at-least-16-bytes';
  const rawKey = 'SQDEV-AAAA-BBBB-CCCC';
  const kHash = hashLicenseKey(rawKey);
  const dHash = hashDeviceFingerprint('win11-dev-box-01');
  assert.equal(kHash.length, 64);
  assert.equal(dHash.length, 64);
  assert.notEqual(kHash, rawKey);

  const token = signLicenseVerificationToken(
    {
      licenseId: 10,
      productId: 'SQD-001',
      userId: 42,
      deviceHash: dHash,
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000,
      productLine: 'standalone_developer_tool',
      grantsCfxEntitlement: false,
    },
    secret
  );
  assert.ok(token);

  const verified = verifyLicenseVerificationToken(token, secret);
  assert.equal(verified.valid, true);
  assert.equal(verified.payload?.grantsCfxEntitlement, false);

  const tampered = `${token.slice(0, -2)}xx`;
  assert.equal(verifyLicenseVerificationToken(tampered, secret).valid, false);

  assert.equal(evaluateLicenseActivationAllowed('active').allowed, true);
  assert.equal(evaluateLicenseActivationAllowed('refunded').allowed, false);
  assert.equal(evaluateLicenseActivationAllowed('disputed').allowed, false);
  assert.equal(evaluateLicenseActivationAllowed('revoked').allowed, false);
});

test('Desktop Agent contains zero WHOP_API_KEY and migration 0016 enables RLS on all 4 tables', () => {
  const agentCli = fs.readFileSync(
    path.join(process.cwd(), 'packages/sidequest-desktop-agent/src/cli.mjs'),
    'utf8'
  );
  const agentLic = fs.readFileSync(
    path.join(process.cwd(), 'packages/sidequest-desktop-agent/src/license-client.mjs'),
    'utf8'
  );
  const stripComments = (src: string) =>
    src.split(/\r?\n/).filter((l) => !/^\s*(?:\/\/|\*|\/\*)/.test(l)).join('\n');
  assert.ok(!/whop_api_key/i.test(stripComments(agentCli)));
  assert.ok(!/whop_api_key/i.test(stripComments(agentLic)));

  const mig = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/0016_dual_product_lines.sql'),
    'utf8'
  );
  for (const tbl of [
    'dev_product_orders',
    'dev_product_licenses',
    'dev_product_devices',
    'dev_product_downloads',
  ]) {
    assert.ok(
      mig.includes(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY;`),
      `Missing RLS on ${tbl}`
    );
  }
});
