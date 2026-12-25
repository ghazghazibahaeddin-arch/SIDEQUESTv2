import { register } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

register('./helpers/next-test-loader.mjs', import.meta.url);

test('PLAYER-PASS-01: sanitizePlayerPassPrivacy preserves defaults, validates booleans, and ignores invalid inputs', async () => {
  const { DEFAULT_PLAYER_PASS_PRIVACY, sanitizePlayerPassPrivacy } = await import(
    '../src/lib/player-pass.ts'
  );

  assert.deepEqual(sanitizePlayerPassPrivacy(null), DEFAULT_PLAYER_PASS_PRIVACY);
  assert.deepEqual(sanitizePlayerPassPrivacy(['invalid']), DEFAULT_PLAYER_PASS_PRIVACY);

  const custom = sanitizePlayerPassPrivacy({
    showBio: false,
    showOAuthAccounts: false,
    showCredentials: true,
    rogueFlag: 'hacked',
  });
  assert.equal(custom.showBio, false);
  assert.equal(custom.showOAuthAccounts, false);
  assert.equal(custom.showCredentials, true);
  assert.equal(custom.showRoles, true);
  assert.equal('rogueFlag' in custom, false);
});

test('PLAYER-PASS-02: computeVerifiedPlayerAchievements only returns DB-backed milestones and never fabricates Rockstar/Xbox/PlayStation claims', async () => {
  const { computeVerifiedPlayerAchievements } = await import('../src/lib/player-pass.ts');

  const empty = computeVerifiedPlayerAchievements({
    fixesVerified: 0,
    issuesReported: 0,
    compatTestsRun: 0,
    resmonBenchmarksLogged: 0,
    resourcesMaintained: 0,
    publishedAssetsCount: 0,
    verifiedCampaignEntriesCount: 0,
    activePublicCommunityCount: 0,
    oauthProviders: [],
  });
  assert.equal(empty.length, 0);

  const earned = computeVerifiedPlayerAchievements({
    fixesVerified: 6,
    issuesReported: 2,
    compatTestsRun: 3,
    resmonBenchmarksLogged: 1,
    resourcesMaintained: 1,
    publishedAssetsCount: 2,
    verifiedCampaignEntriesCount: 1,
    activePublicCommunityCount: 3,
    oauthProviders: ['Discord', 'GitHub'],
  });
  assert.equal(earned.length, 8);
  for (const item of earned) {
    assert.equal(item.verified, true);
    assert.ok(item.verificationSource.startsWith('Verified via '));
    assert.equal(/rockstar|xbox|playstation/i.test(item.title), false);
    assert.equal(/rockstar|xbox|playstation/i.test(item.verificationSource), false);
  }
});

test('MANAGED-HOSTING-01: Client Portal operations are strictly bounded to health_check, restart, and backup; provider capabilities sanitize unsafe URLs', async () => {
  const {
    ALLOWED_MANAGED_OPERATIONS,
    ALLOWED_CLIENT_PORTAL_OPERATIONS,
    isClientPortalAllowedOperation,
    sanitizeHostingCapabilities,
    deriveManagedAgentSecret,
    buildManagedWebhookSignature,
  } = await import('../src/lib/managed-agent.ts');

  assert.deepEqual([...ALLOWED_CLIENT_PORTAL_OPERATIONS], ['health_check', 'restart', 'backup']);
  assert.equal(ALLOWED_MANAGED_OPERATIONS.length, 6);

  assert.equal(isClientPortalAllowedOperation('health_check'), true);
  assert.equal(isClientPortalAllowedOperation('restart'), true);
  assert.equal(isClientPortalAllowedOperation('backup'), true);
  assert.equal(isClientPortalAllowedOperation('deploy'), false);
  assert.equal(isClientPortalAllowedOperation('rollback'), false);
  assert.equal(isClientPortalAllowedOperation('maintenance_notice'), false);
  assert.equal(isClientPortalAllowedOperation('rm_rf'), false);

  const caps = sanitizeHostingCapabilities({
    regions: ['EU-Central', 'US-East', 'AP-South'],
    slaTarget: '99.95% Uptime',
    supportHours: '24/7 Discord',
    websiteUrl: 'javascript:alert(1)',
  });
  assert.deepEqual(caps.regions, ['EU-Central', 'US-East', 'AP-South']);
  assert.equal(caps.slaTarget, '99.95% Uptime');
  assert.equal(caps.websiteUrl, '');

  const validCaps = sanitizeHostingCapabilities({
    websiteUrl: 'https://hosting.example.com',
  });
  assert.equal(validCaps.websiteUrl, 'https://hosting.example.com');

  const secret = deriveManagedAgentSecret(42, 7);
  assert.equal(secret.length, 64);
  const sig = buildManagedWebhookSignature({
    secret,
    timestampSec: '1700000000',
    deliveryId: 'deliv-1',
    rawBody: '{"operation":"health_check"}',
  });
  assert.ok(sig.startsWith('sha256='));
  assert.equal(sig.length, 7 + 64);
});

test('MANAGED-HOSTING-02: Migration 0008 enables RLS & tenant policies for managed_hosting_plans and managed_operations', () => {
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/0008_player_pass_and_managed_hosting.sql'),
    'utf8'
  );
  assert.match(sql, /ADD COLUMN IF NOT EXISTS player_pass_privacy jsonb/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS hosting_capabilities jsonb/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.managed_hosting_plans/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.managed_operations/i);
  assert.match(sql, /ALTER TABLE public\.managed_hosting_plans ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /ALTER TABLE public\.managed_operations ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.managed_operations/i);
});
