import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DEVELOPER_PRODUCTS, DEV_PRODUCT_BUNDLES, getDeveloperProductsSummary } from '../src/lib/dev-products/catalog.ts';
import { ALL_TOOL_RUNNERS, getToolRunner, runDeveloperTool } from '../src/lib/dev-products/engine/index.ts';
import { sha256Hex } from '../src/lib/dev-products/engine/github-release.ts';

describe('100 Standalone Developer Tool Engines (SQD-001..SQD-100)', () => {
  test('registers exactly 100 distinct tool runners matching every catalog item', () => {
    assert.equal(ALL_TOOL_RUNNERS.length, 100);
    assert.equal(DEVELOPER_PRODUCTS.length, 100);
    assert.equal(DEV_PRODUCT_BUNDLES.length, 10);

    const summary = getDeveloperProductsSummary();
    assert.equal(summary.total, 100);
    assert.equal(summary.built, 100);
    assert.equal(summary.planned, 0);

    const ids = new Set(ALL_TOOL_RUNNERS.map((r) => r.productId));
    const slugs = new Set(ALL_TOOL_RUNNERS.map((r) => r.slug));
    assert.equal(ids.size, 100);
    assert.equal(slugs.size, 100);

    for (const product of DEVELOPER_PRODUCTS) {
      assert.equal(product.stage, 'wave_1_built');
      assert.equal(product.testResults.unitTests, 'NOT TESTED');
      assert.equal(product.testResults.securityScan, 'NOT TESTED');
      assert.equal(product.testResults.windowsPackaging, 'NOT TESTED');
      assert.equal(product.testResults.sandboxPurchase, 'NOT TESTED');

      const byId = getToolRunner(product.productId);
      const bySlug = getToolRunner(product.slug);
      assert.ok(byId);
      assert.ok(bySlug);
      assert.equal(byId.productId, bySlug.productId);
      assert.equal(byId.categoryId, product.categoryId);
    }

    for (const bundle of DEV_PRODUCT_BUNDLES) {
      assert.equal(bundle.builtCount, 10);
      assert.equal(bundle.plannedCount, 0);
    }
  });

  test('executes all 100 tools individually with realistic sample input', () => {
    for (const runner of ALL_TOOL_RUNNERS) {
      const result = runDeveloperTool({
        productId: runner.productId,
        input: runner.sampleInput,
        secondaryInput: runner.sampleSecondaryInput,
      });

      assert.equal(result.ok, true);
      assert.equal(result.productId, runner.productId);
      assert.equal(result.slug, runner.slug);
      assert.ok(result.score >= 0 && result.score <= 100);
      assert.ok(['A', 'B', 'C', 'D', 'F'].includes(result.grade));
      assert.equal(typeof result.summary, 'string');
      assert.ok(result.summary.length > 5);
      assert.ok(result.metrics.length > 0);
      assert.ok(result.findings.length > 0);
      assert.equal(typeof result.executionMs, 'number');
    }
  });

  test('handles empty input gracefully without throwing for all 100 tools', () => {
    for (const runner of ALL_TOOL_RUNNERS) {
      const result = runDeveloperTool({
        productId: runner.productId,
        input: '',
        secondaryInput: '',
      });
      assert.equal(result.ok, true);
      assert.ok(result.score >= 0 && result.score <= 100);
    }
  });

  test('SQD-086 pure-TS SHA-256 matches Node crypto.createHash bit-for-bit', () => {
    const samples = ['', 'abc', 'hello world', 'SIDEQUEST-SHA256-CHECK\nline2\n🚀'];
    for (const s of samples) {
      const expected = crypto.createHash('sha256').update(s, 'utf8').digest('hex');
      assert.equal(sha256Hex(s), expected);
    }
  });

  test('throws clearly for unknown tool IDs', () => {
    assert.throws(() => runDeveloperTool({ productId: 'SQD-999', input: '' }));
  });

  test('security engines catch real critical vulnerabilities', () => {
    const rce = runDeveloperTool({
      productId: 'SQD-037',
      input: 'loadstring(remoteCode)()\nos.execute("rm -rf /")',
    });
    assert.equal(rce.findings.some((f) => f.severity === 'critical'), true);

    const dupe = runDeveloperTool({
      productId: 'SQD-039',
      input: `RegisterNetEvent('bank:transfer', function(target, amt)\n  target.AddMoney('bank', amt)\n  Wait(200)\n  sender.RemoveMoney('bank', amt)\nend)`,
    });
    assert.equal(dupe.findings.some((f) => f.rule === 'credit-before-debit'), true);

    const leak = runDeveloperTool({
      productId: 'SQD-032',
      input: 'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz123456',
    });
    assert.equal(leak.findings.some((f) => f.severity === 'critical'), true);
    assert.match(leak.generatedOutput || '', /REDACTED/);
  });
});
