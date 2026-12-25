import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canTransitionResourceToPublished,
  evaluateFiveMDirectCommerceGate,
  getFutureWhopLicensePolicy,
  isCompleteApprovalRecord,
} from '../src/lib/commerce/cfx-policy-gate.ts';
import { attemptFiveMResourceDirectCheckout } from '../src/lib/commerce/whop-resource-checkout.ts';
import { buildCodeProtectionReport } from '../src/lib/commerce/protection-report.ts';
import type { CfxApprovalRecord } from '../src/lib/commerce/types.ts';
import { loadWave1ResourceFiles } from '../src/lib/fivem-studio/wave1-loader.ts';

const VALID_FUTURE_APPROVAL: CfxApprovalRecord = {
  id: 'appr_test_001',
  approvalAuthority: 'Cfx.re / Rockstar Games Legal',
  writtenApprovalReference: 'CFX-LETTER-2027-001',
  approvalDate: '2026-12-01T00:00:00.000Z',
  approvedPaymentMethod: 'whop_one_time_usd',
  approvedDistributionMethod: 'authorized_direct_escrow',
  approvedProductScope: 'all_original_sidequest_resources',
  expiryOrReviewDate: '2029-12-31T00:00:00.000Z',
  internalReviewer: 'Legal Ops Reviewer',
  coversWhopPayment: true,
  coversNonTebexEscrowDistribution: true,
};

test('Cfx policy gate defaults to BLOCKED_PENDING_CFX_APPROVAL with both flags false', () => {
  const gate = evaluateFiveMDirectCommerceGate(null, { paymentFlag: false, distributionFlag: false });
  assert.equal(gate.status, 'BLOCKED_PENDING_CFX_APPROVAL');
  assert.equal(gate.directWhopSaleAllowed, false);
  assert.equal(gate.nonTebexEscrowDistributionAllowed, false);
  assert.ok(gate.blockingReasons.length >= 3);

  const lic = getFutureWhopLicensePolicy(gate);
  assert.equal(lic.active, false);
  assert.equal(lic.replacesCfxEntitlement, false);
  assert.equal(lic.whopApiKeyInClientAllowed, false);
  assert.equal(lic.storeRawKeyAtRest, false);
});

test('Env flags set to true WITHOUT a written CfxApprovalRecord remain BLOCKED', () => {
  const gate = evaluateFiveMDirectCommerceGate(null, { paymentFlag: true, distributionFlag: true });
  assert.equal(gate.status, 'BLOCKED_PENDING_CFX_APPROVAL');
  assert.equal(gate.directWhopSaleAllowed, false);
  assert.equal(gate.nonTebexEscrowDistributionAllowed, false);
});

test('Incomplete or expired CfxApprovalRecord is rejected', () => {
  assert.equal(isCompleteApprovalRecord({ ...VALID_FUTURE_APPROVAL, writtenApprovalReference: '' }), false);
  assert.equal(
    isCompleteApprovalRecord({
      ...VALID_FUTURE_APPROVAL,
      expiryOrReviewDate: '2020-01-01T00:00:00.000Z',
    }),
    false
  );
  const expiredGate = evaluateFiveMDirectCommerceGate(
    { ...VALID_FUTURE_APPROVAL, expiryOrReviewDate: '2020-01-01T00:00:00.000Z' },
    { paymentFlag: true, distributionFlag: true }
  );
  assert.equal(expiredGate.status, 'BLOCKED_PENDING_CFX_APPROVAL');
});

test('Partial approval (payment only) does NOT unlock non-Tebex Escrow distribution', () => {
  const gate = evaluateFiveMDirectCommerceGate(
    { ...VALID_FUTURE_APPROVAL, coversWhopPayment: true, coversNonTebexEscrowDistribution: false },
    { paymentFlag: true, distributionFlag: true }
  );
  assert.equal(gate.directWhopSaleAllowed, true);
  assert.equal(gate.nonTebexEscrowDistributionAllowed, false);
  assert.equal(gate.status, 'BLOCKED_PENDING_CFX_APPROVAL');
});

test('Complete approval with both env flags true unlocks APPROVED_FOR_SANDBOX_REVIEW only', () => {
  const gate = evaluateFiveMDirectCommerceGate(VALID_FUTURE_APPROVAL, {
    paymentFlag: true,
    distributionFlag: true,
  });
  assert.equal(gate.status, 'APPROVED_FOR_SANDBOX_REVIEW');
  assert.equal(gate.directWhopSaleAllowed, true);
  assert.equal(gate.nonTebexEscrowDistributionAllowed, true);

  const lic = getFutureWhopLicensePolicy(gate);
  assert.equal(lic.active, false);
});

test('attemptFiveMResourceDirectCheckout ignores client price/variant tampering and fails closed', async () => {
  const res = await attemptFiveMResourceDirectCheckout({
    userId: 1,
    workspaceType: 'personal',
    workspaceId: 1,
    resourceSlug: 'sq_event_guard',
    clientSubmittedPriceMinor: 1,
    clientSubmittedVariantId: 'var_fake_free',
  });
  assert.equal(res.allowed, false);
  assert.equal(res.httpStatus, 403);
  assert.equal(res.status, 'BLOCKED_PENDING_CFX_APPROVAL');
  assert.equal(res.priceMinor, 1500);
  assert.equal(res.currency, 'USD');
  assert.equal(res.checkoutUrl, null);
  assert.equal(res.licenseIssued, false);
  assert.equal(res.cfxEntitlementGranted, false);
});

test('canTransitionResourceToPublished blocks publishing when any required gate fails', () => {
  const blocked = canTransitionResourceToPublished({
    currentStatus: 'BLOCKED_PENDING_CFX_APPROVAL',
    paymentPolicyApproved: false,
    distributionPolicyApproved: false,
    codeProtectionReviewed: false,
    hasSecretLeaks: true,
    fxServerVerified: false,
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reasons.length, 5);

  const ok = canTransitionResourceToPublished({
    currentStatus: 'READY_FOR_AUTHORIZED_DISTRIBUTION',
    paymentPolicyApproved: true,
    distributionPolicyApproved: true,
    codeProtectionReviewed: true,
    hasSecretLeaks: false,
    fxServerVerified: true,
  });
  assert.equal(ok.allowed, true);
});

test('buildCodeProtectionReport classifies Lua54, models, NUI, escrow_ignore, and catches secret leaks', () => {
  const report = buildCodeProtectionReport([
    {
      path: 'fxmanifest.lua',
      content: `fx_version 'cerulean'\ngame 'gta5'\nlua54 'yes'\nescrow_ignore { 'config.lua' }\n`,
    },
    { path: 'server.lua', content: `local WHOP_API_KEY = "whop_live_supersecret_key_12345"\n` },
    { path: 'config.lua', content: `Config = { debug = false }\n` },
    { path: 'html/index.html', content: `<html><body>UI</body></html>\n` },
    { path: 'stream/prop.ydr', content: '' },
    { path: 'README.md', content: '# Docs\n' },
  ]);

  assert.equal(report.neverClaimFullyUnbreakable, true);
  assert.equal(report.overallProtectionLevel, 'secret_leak_detected');
  assert.equal(report.escrowEligibleCount, 2); // server.lua + prop.ydr
  assert.equal(report.ignoredEditableCount, 1); // config.lua
  assert.equal(report.nuiUnencryptedCount, 1); // html/index.html
  assert.ok(report.secretFindings.some((f) => f.rule === 'WHOP_API_KEY_LITERAL'));
});

test('All 3 built Wave 1 resources have 0 secret leaks and partial Escrow eligibility', () => {
  for (const slug of ['sq_startup_planner', 'sq_event_guard', 'sq_inventory_audit']) {
    const files = loadWave1ResourceFiles(slug);
    const report = buildCodeProtectionReport(files);
    assert.equal(report.secretFindings.length, 0, `${slug} leaked secrets: ${JSON.stringify(report.secretFindings)}`);
    assert.equal(report.overallProtectionLevel, 'escrow_candidate_partial');
    assert.equal(report.badgeLabel, 'Escrow Eligible (Partial)');
    assert.ok(report.escrowEligibleCount >= 1);
    assert.ok(report.ignoredEditableCount >= 1);
  }
});
