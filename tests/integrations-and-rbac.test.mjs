import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

test('Managed Ops: allowlist and HMAC signatures match @sidequest/managed-agent verification', async () => {
  process.env.INTEGRATION_ENCRYPTION_KEY =
    process.env.INTEGRATION_ENCRYPTION_KEY ||
    'test_integration_secret_key_for_hmac_verification_only_123456';

  const {
    ALLOWED_MANAGED_OPERATIONS,
    normalizeManagedOperation,
    deriveManagedAgentSecret,
    buildManagedWebhookSignature,
  } = await import('../src/lib/managed-agent.ts');
  const agentVerify = require('../packages/sidequest-managed-agent/src/verify.js');

  assert.deepEqual(
    [...ALLOWED_MANAGED_OPERATIONS],
    ['health_check', 'restart', 'backup', 'deploy', 'rollback', 'maintenance_notice']
  );
  assert.equal(normalizeManagedOperation('  RESTART '), 'restart');
  assert.equal(normalizeManagedOperation('backup'), 'backup');
  assert.equal(normalizeManagedOperation('rm -rf /'), null);
  assert.equal(normalizeManagedOperation('trigger_backup'), null);

  const secret = deriveManagedAgentSecret(42, 7);
  const ts = String(Math.floor(Date.now() / 1000));
  const deliveryId = crypto.randomUUID();
  const body = JSON.stringify({
    event: 'sidequest.managed_operation',
    operation: 'backup',
    clientId: 42,
    clientName: 'AlphaRP',
    deliveryId,
  });
  const sig = buildManagedWebhookSignature({
    secret,
    timestampSec: ts,
    deliveryId,
    rawBody: body,
  });

  const replayCache = new agentVerify.DeliveryReplayCache(300_000);
  const okRes = agentVerify.verifyAgentRequest({
    headers: {
      'x-sidequest-signature': sig,
      'x-sidequest-timestamp': ts,
      'x-sidequest-delivery-id': deliveryId,
    },
    rawBody: body,
    secret,
    replayCache,
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.operation, 'backup');
  assert.equal(okRes.payload.clientId, 42);

  // Replay attempt must fail with 409
  const replayRes = agentVerify.verifyAgentRequest({
    headers: {
      'x-sidequest-signature': sig,
      'x-sidequest-timestamp': ts,
      'x-sidequest-delivery-id': deliveryId,
    },
    rawBody: body,
    secret,
    replayCache,
  });
  assert.equal(replayRes.ok, false);
  assert.equal(replayRes.status, 409);
});

test('SSRF defense: isSafeExternalWebhookUrl blocks IPv4, IPv6 loopback, ULA, link-local, NAT64, and IPv4-mapped IPv6 targets', async () => {
  const { isSafeExternalWebhookUrl, isDisallowedIpOrHostname } = await import('../src/lib/validation.ts');

  const blocked = [
    'http://127.0.0.1:8080/hook',
    'http://169.254.169.254/latest/meta-data',
    'http://10.0.0.5/hook',
    'http://192.168.1.20/hook',
    'http://[::1]:8080/hook',
    'http://[0:0:0:0:0:0:0:1]/hook',
    'http://[::]/hook',
    'http://[fc00::1]/hook',
    'http://[fd12:3456:789a::1]/hook',
    'http://[fe80::1]/hook',
    'http://[::ffff:127.0.0.1]/hook',
    'http://[::ffff:7f00:1]/hook',
    'http://[64:ff9b::7f00:1]/hook',
    'https://user:pass@agent.example.com/hook',
    'javascript:alert(1)',
  ];

  for (const url of blocked) {
    assert.equal(isSafeExternalWebhookUrl(url, 300), null, `Expected SSRF URL to be rejected: ${url}`);
  }

  assert.equal(isDisallowedIpOrHostname('0:0:0:0:0:0:0:1'), true);
  assert.equal(isDisallowedIpOrHostname('2606:4700:4700::1111'), false);
  assert.equal(
    isSafeExternalWebhookUrl('https://agent.sidequest-hosting.example/hook', 300),
    'https://agent.sidequest-hosting.example/hook'
  );
});

test('Clip Studio: sanitizeClipCues and formatSrtFromCues produce valid bilingual SRT and strip newlines', async () => {
  const { sanitizeClipCues, formatSrtFromCues, normalizeSrtTimestamp } = await import('../src/lib/clips.ts');

  assert.equal(normalizeSrtTimestamp('00:15'), '00:00:15,000');
  assert.equal(normalizeSrtTimestamp('00:01:02.500'), '00:01:02,500');

  const cues = sanitizeClipCues([
    { start: '00:00', end: '00:04.250', text: 'Pursuit start\nline break test' },
    { start: 'invalid', end: '00:08', text: 'drop invalid' },
    { start: '00:04.500', end: '00:08', text: 'لقطة المطاردة' },
    { start: '00:09', end: '00:12', text: '   ' },
  ]);

  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'Pursuit start line break test');
  const srt = formatSrtFromCues(cues);
  assert.match(srt, /^1\n00:00:00,000 --> 00:00:04,250\nPursuit start line break test/);
  assert.match(srt, /2\n00:00:04,500 --> 00:00:08,000\nلقطة المطاردة/);
});

test('FiveM Resource Bundle: public/anonymous zip never embeds plaintext key and separates client/server Lua scopes', async () => {
  const { generateFiveMResourceBundle, buildFiveMResourceZip } = await import('../src/lib/fivem-resource.ts');

  const bundle = generateFiveMResourceBundle({
    serverSlug: 'desert-rp',
    serverId: 99,
    command: '/sqreport',
    endpointUrl: 'https://networkofgta.ai.studio',
    ingestKey: null,
  });

  assert.ok(bundle.serverConfigLua.includes('PASTE_YOUR_ONE_TIME_SIDEQUEST_API_KEY_HERE'));
  assert.ok(!bundle.configLua.includes('IngestKey'));
  assert.ok(bundle.fxmanifest.includes("server_scripts {\n    'server_config.lua',\n    'server.lua'\n}"));
  assert.ok(bundle.serverLua.includes("action = 'heartbeat'"));

  const zipBuf = buildFiveMResourceZip({
    serverSlug: 'desert-rp',
    serverId: 99,
    command: '/sqreport',
    endpointUrl: 'https://networkofgta.ai.studio',
    ingestKey: null,
  });
  // Standard ZIP PK\x03\x04 magic header
  assert.equal(zipBuf[0], 0x50);
  assert.equal(zipBuf[1], 0x4b);
  assert.ok(zipBuf.length > 1000);
});

test('GitHub App: RSA PEM normalization, RS256 JWT issuance, SPKI SHA-256 fingerprint, and webhook HMAC verification', async () => {
  const {
    normalizePemPrivateKey,
    createGitHubAppJwt,
    verifyGitHubWebhookSignature,
    extractFixloopCodesFromText,
  } = await import('../src/lib/github.ts');

  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });

  const singleLineEscaped = privateKey.replace(/\n/g, '\\n');
  const normalized = normalizePemPrivateKey(singleLineEscaped);
  assert.ok(normalized.includes('-----BEGIN RSA PRIVATE KEY-----'));
  crypto.createPrivateKey(normalized);

  const jwt = createGitHubAppJwt({ appId: '2811402', privateKey: normalized }, 1_700_000_000);
  assert.ok(jwt);
  const parts = jwt.split('.');
  assert.equal(parts.length, 3);
  const payloadJson = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  assert.equal(payloadJson.iss, '2811402');

  const expectedSig = crypto
    .createHash('sha256')
    .update(publicKey)
    .digest('base64')
    .replace(/=+$/, '');
  const derivedPub = crypto
    .createPublicKey(crypto.createPrivateKey(normalized))
    .export({ type: 'spki', format: 'der' });
  const actualSig = crypto.createHash('sha256').update(derivedPub).digest('base64').replace(/=+$/, '');
  assert.equal(actualSig, expectedSig);

  const rawBody = JSON.stringify({ zen: 'Keep it logically awesome.' });
  const hmacHex = crypto.createHmac('sha256', 'whsec_test_123').update(rawBody).digest('hex');
  assert.equal(verifyGitHubWebhookSignature(rawBody, `sha256=${hmacHex}`, 'whsec_test_123'), true);
  assert.equal(verifyGitHubWebhookSignature(rawBody, `sha256=${'0'.repeat(64)}`, 'whsec_test_123'), false);

  assert.deepEqual(
    extractFixloopCodesFromText('Release v1.4.2 resolves sq-1042 and SQ-2088'),
    ['SQ-1042', 'SQ-2088']
  );
});

test('Test Env Loader: STAGING_DATABASE_URL populates DATABASE_URL cleanly', async () => {
  const prevStaging = process.env.STAGING_DATABASE_URL;
  const prevDb = process.env.DATABASE_URL;
  try {
    delete process.env.DATABASE_URL;
    process.env.STAGING_DATABASE_URL = 'postgresql://postgres:secret@db.staging.supabase.co:5432/postgres';
    const { resolveTestDatabaseUrl } = await import('./helpers/load-test-env.mjs');
    const resolved = resolveTestDatabaseUrl();
    assert.equal(resolved, 'postgresql://postgres:secret@db.staging.supabase.co:5432/postgres');
    assert.equal(process.env.DATABASE_URL, 'postgresql://postgres:secret@db.staging.supabase.co:5432/postgres');
  } finally {
    if (prevStaging === undefined) delete process.env.STAGING_DATABASE_URL;
    else process.env.STAGING_DATABASE_URL = prevStaging;
    if (prevDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDb;
  }
});

