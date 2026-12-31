import './helpers/load-test-env.mjs';
import { hasLiveTestDatabase } from './helpers/load-test-env.mjs';
import { register } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';

register('./helpers/next-test-loader.mjs', import.meta.url);

function withTempEnv(overrides, fn) {
  const previous = {};
  for (const key of Object.keys(overrides)) {
    previous[key] = process.env[key];
    if (overrides[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = overrides[key];
    }
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const key of Object.keys(overrides)) {
        if (previous[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = previous[key];
        }
      }
    });
}

test('STAGE-INFRA-01: Strict Staging/Production secret validation rejects missing, weak, placeholder, and GEMINI_API_KEY fallbacks', async () => {
  const {
    getSessionSigningSecret,
    getIntegrationEncryptionSecret,
    SecretConfigurationError,
  } = await import('../src/lib/secrets.ts');
  const { encodeSessionCookie, decodeSessionCookie } = await import('../src/lib/oauth.ts');
  const { encryptSecret, decryptSecret } = await import('../src/lib/crypto-vault.ts');
  const { encodeYoutubeState, decodeYoutubeState } = await import('../src/lib/youtube.ts');

  // 1. Staging without SESSION_SECRET or INTEGRATION_ENCRYPTION_KEY must fail even if GEMINI_API_KEY is set
  await withTempEnv(
    {
      NODE_ENV: 'production',
      SIDEQUEST_ENV: 'staging',
      SESSION_SECRET: undefined,
      INTEGRATION_ENCRYPTION_KEY: undefined,
      GEMINI_API_KEY: 'AIzaSyFakeGeminiKeyMustNeverSignCookiesOrEncryptVaultTokens12345',
    },
    async () => {
      assert.throws(() => getSessionSigningSecret(), SecretConfigurationError);
      assert.throws(() => getIntegrationEncryptionSecret(), SecretConfigurationError);
      assert.throws(
        () =>
          encodeSessionCookie({
            uid: 'test:1',
            userId: 1,
            provider: 'discord',
            exp: Date.now() + 60_000,
          }),
        SecretConfigurationError
      );
      assert.throws(() => encryptSecret('oauth-token-123'), SecretConfigurationError);
      assert.throws(
        () =>
          encodeYoutubeState({
            userId: 1,
            origin: 'https://staging.example.com',
            redirectUri: 'https://staging.example.com/auth/youtube/callback',
            exp: Date.now() + 60_000,
            nonce: 'abc',
          }),
        SecretConfigurationError
      );
      // Decode helpers fail closed cleanly (returning null) without crashing SSR
      assert.equal(decodeSessionCookie('invalid.token'), null);
      assert.equal(decodeYoutubeState('invalid.token'), null);
    }
  );

  // 2. Weak or placeholder values in production are rejected
  for (const badSecret of ['short', 'changeme_please_1234567890123456', 'MY_SESSION_SECRET_PLACEHOLDER_00', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa']) {
    await withTempEnv(
      {
        NODE_ENV: 'production',
        SIDEQUEST_ENV: 'production',
        SESSION_SECRET: badSecret,
        INTEGRATION_ENCRYPTION_KEY: badSecret,
      },
      async () => {
        assert.throws(() => getSessionSigningSecret(), SecretConfigurationError);
        assert.throws(() => getIntegrationEncryptionSecret(), SecretConfigurationError);
      }
    );
  }

  // 3. Valid persistent strong secrets succeed in Staging/Production
  const strongSession = crypto.randomBytes(32).toString('hex');
  const strongVaultHex = crypto.randomBytes(32).toString('hex');
  await withTempEnv(
    {
      NODE_ENV: 'production',
      SIDEQUEST_ENV: 'staging',
      SESSION_SECRET: strongSession,
      INTEGRATION_ENCRYPTION_KEY: strongVaultHex,
    },
    async () => {
      assert.equal(getSessionSigningSecret(), strongSession);
      assert.equal(getIntegrationEncryptionSecret(), strongVaultHex);
      const enc = encryptSecret('yt_refresh_secret_token');
      assert.ok(enc.startsWith('enc:v1:'));
      assert.equal(decryptSecret(enc), 'yt_refresh_secret_token');

      const cookie = encodeSessionCookie({
        uid: 'discord:123',
        userId: 7,
        provider: 'discord',
        exp: Date.now() + 60_000,
        jti: 'jti-strong-1',
      });
      const dec = decodeSessionCookie(cookie);
      assert.equal(dec?.userId, 7);
      assert.equal(dec?.jti, 'jti-strong-1');
    }
  );
});

test('STAGE-INFRA-02: Asset storage magic-byte validation, strict Supabase requirement, private metadata, signed URLs & upload failure rollback', async () => {
  const {
    validateAssetPayload,
    buildSafeAssetObjectKey,
    storePrivateAsset,
    loadPrivateAssetBuffer,
    createShortLivedAssetDownloadUrl,
    removeStoredAsset,
    AssetValidationError,
    StorageConfigurationError,
  } = await import('../src/lib/asset-storage.ts');

  // 1. Magic-byte validation: valid vs disguised malware/HTML
  const validBlend = Buffer.concat([Buffer.from('BLENDER-v402', 'ascii'), Buffer.from('mesh-data')]);
  const validated = validateAssetPayload({
    fileName: '../../evil/../my prop v1.blend',
    mimeType: 'application/octet-stream',
    buffer: validBlend,
  });
  assert.equal(validated.safeFileName, 'my_prop_v1.blend');
  assert.equal(validated.ext, '.blend');
  assert.equal(validated.sha256.length, 64);

  const safeKey = buildSafeAssetObjectKey(12, '../../etc/passwd.blend');
  assert.ok(safeKey.startsWith('blender-assets/projects/12/'));
  assert.equal(safeKey.includes('..'), false);

  for (const [name, buf] of [
    ['payload.blend', Buffer.from('MZ\x90\x00PE_EXECUTABLE', 'latin1')],
    ['payload.blend', Buffer.from('\x7fELFexecutable', 'latin1')],
    ['payload.blend', Buffer.from('#!/bin/bash\nrm -rf /', 'utf8')],
    ['payload.gltf', Buffer.from('<script>alert(1)</script>', 'utf8')],
    ['fake.glb', Buffer.from('NOT_A_GLB_HEADER_1234', 'utf8')],
    ['bad.zip', Buffer.from('NOT_A_ZIP_FILE', 'utf8')],
  ]) {
    assert.throws(
      () => validateAssetPayload({ fileName: name, buffer: buf }),
      AssetValidationError,
      `Expected AssetValidationError for ${name}`
    );
  }

  // 2. Strict Staging without Supabase credentials MUST fail cleanly (never write to /tmp)
  await withTempEnv(
    {
      NODE_ENV: 'production',
      SIDEQUEST_ENV: 'staging',
      NEXT_PUBLIC_SUPABASE_URL: undefined,
      SUPABASE_SECRET_KEY: undefined,
    },
    async () => {
      await assert.rejects(
        () =>
          storePrivateAsset({
            projectId: 9,
            userId: 1,
            version: '1.0.0',
            fileName: 'prop.blend',
            buffer: validBlend,
          }),
        StorageConfigurationError
      );
    }
  );

  // 3. Mocked Supabase Storage bucket adapter in Staging verifies private sb:// lifecycle + signed URL + delete rollback
  const fakeStorageObjects = new Map();
  const mockSupabaseAdapter = {
    async putObject({ bucket, objectKey, buffer, contentType, metadata }) {
      assert.equal(bucket, 'sidequest-staging-assets-test');
      assert.equal(metadata.visibility, 'private');
      fakeStorageObjects.set(`sb://${bucket}/${objectKey}`, { buffer, contentType, metadata });
    },
    async getObjectBuffer({ bucket, objectKey }) {
      return fakeStorageObjects.get(`sb://${bucket}/${objectKey}`)?.buffer || null;
    },
    async deleteObject({ bucket, objectKey }) {
      fakeStorageObjects.delete(`sb://${bucket}/${objectKey}`);
    },
    async getSignedReadUrl({ bucket, objectKey, expiresInSec, downloadFileName }) {
      return `https://example.supabase.co/storage/v1/object/sign/${bucket}/${objectKey}?token=signed_${expiresInSec}&download=${encodeURIComponent(downloadFileName)}`;
    },
  };

  await withTempEnv(
    {
      NODE_ENV: 'production',
      SIDEQUEST_ENV: 'staging',
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SECRET_KEY: 'sb_secret_test_key_12345678901234567890',
      SUPABASE_ASSETS_BUCKET: 'sidequest-staging-assets-test',
    },
    async () => {
      const stored = await storePrivateAsset(
        {
          projectId: 9,
          userId: 5,
          version: '2.0.0',
          fileName: 'hero_prop.blend',
          buffer: validBlend,
        },
        mockSupabaseAdapter
      );
      assert.equal(stored.backend, 'supabase');
      assert.ok(stored.storagePath.startsWith('sb://sidequest-staging-assets-test/blender-assets/projects/9/'));
      assert.equal(fakeStorageObjects.size, 1);

      const loaded = await loadPrivateAssetBuffer(stored.storagePath, mockSupabaseAdapter);
      assert.deepEqual(loaded, validBlend);

      const signed = await createShortLivedAssetDownloadUrl(
        { storagePath: stored.storagePath, downloadFileName: stored.safeFileName, expiresInSec: 90 },
        mockSupabaseAdapter
      );
      assert.ok(signed?.includes('token=signed_90'));

      await removeStoredAsset(stored.storagePath, mockSupabaseAdapter);
      assert.equal(fakeStorageObjects.size, 0);
    }
  );
});

test('STAGE-INFRA-03: Blender upload & download route handlers enforce auth, magic-byte validation, SHA-256, and clean up DB + files', async (t) => {
  if (!hasLiveTestDatabase()) {
    t.skip('DATABASE_URL not injected into CLI subshell (run with .env.local, STAGING_DATABASE_URL, or CI Staging secrets)');
    return;
  }

  const { db } = await import('../src/db/index.ts');
  const schema = await import('../src/db/schema.ts');
  const { encodeSessionCookie } = await import('../src/lib/oauth.ts');
  const { NextRequest } = await import('next/server');
  const { removeStoredAsset } = await import('../src/lib/asset-storage.ts');
  const uploadRoute = await import('../app/api/integrations/blender/upload/route.ts');
  const downloadRoute = await import('../app/api/integrations/blender/download/[versionId]/route.ts');

  const nonce = crypto.randomBytes(4).toString('hex');
  const createdUserIds = [];
  const createdProjectIds = [];
  const storedPaths = [];

  try {
    const [owner] = await db
      .insert(schema.users)
      .values({
        uid: `bld_own_${nonce}`,
        email: `bld-own-${nonce}@example.test`,
        displayName: 'Blender Artist',
        handle: `bldown_${nonce}`,
        playerPassSlug: `pass-bldown-${nonce}`,
        roles: ['3D Artist'],
        activeWorkspace: 'asset_studio',
      })
      .returning();
    const [stranger] = await db
      .insert(schema.users)
      .values({
        uid: `bld_str_${nonce}`,
        email: `bld-str-${nonce}@example.test`,
        displayName: 'Blender Stranger',
        handle: `bldstr_${nonce}`,
        playerPassSlug: `pass-bldstr-${nonce}`,
        roles: ['Player'],
        activeWorkspace: 'player',
      })
      .returning();
    createdUserIds.push(owner.id, stranger.id);

    const [proj] = await db
      .insert(schema.assetProjects)
      .values({
        ownerId: owner.id,
        name: `Test Prop ${nonce}`,
        assetType: 'Prop',
      })
      .returning();
    createdProjectIds.push(proj.id);

    const tokOwner = encodeSessionCookie({
      uid: owner.uid,
      userId: owner.id,
      provider: 'discord',
      exp: Date.now() + 600_000,
      jti: `jti_bld_own_${nonce}`,
    });
    const tokStranger = encodeSessionCookie({
      uid: stranger.uid,
      userId: stranger.id,
      provider: 'discord',
      exp: Date.now() + 600_000,
      jti: `jti_bld_str_${nonce}`,
    });

    // 1. Malicious EXE masquerading as .blend must return 400 and insert 0 versions
    const badForm = new FormData();
    badForm.append('assetProjectId', String(proj.id));
    badForm.append('version', '1.0.1');
    badForm.append('file', new Blob([Buffer.from('MZ\x90\x00FAKE_EXE', 'latin1')], { type: 'application/octet-stream' }), 'evil.blend');

    const badRes = await uploadRoute.POST(
      new NextRequest('http://127.0.0.1:3000/api/integrations/blender/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer sq_session:${tokOwner}` },
        body: badForm,
      })
    );
    assert.equal(badRes.status, 400);

    // 2. Valid BLENDER payload uploads cleanly in local dev storage and enforces private download RBAC
    const blendPayload = Buffer.concat([Buffer.from('BLENDER-v402', 'ascii'), crypto.randomBytes(64)]);
    const expectedSha = crypto.createHash('sha256').update(blendPayload).digest('hex');

    const goodForm = new FormData();
    goodForm.append('assetProjectId', String(proj.id));
    goodForm.append('version', '1.0.2');
    goodForm.append('file', new Blob([blendPayload], { type: 'application/octet-stream' }), 'crate.blend');

    const goodRes = await uploadRoute.POST(
      new NextRequest('http://127.0.0.1:3000/api/integrations/blender/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer sq_session:${tokOwner}` },
        body: goodForm,
      })
    );
    assert.equal(goodRes.status, 201);
    const goodJson = await goodRes.json();
    const versionId = goodJson.version.id;
    assert.equal(goodJson.version.sha256, expectedSha);
    assert.equal(goodJson.version.storagePath, undefined);

    const [dbVer] = await db
      .select()
      .from(schema.blenderAssetVersions)
      .where(eq(schema.blenderAssetVersions.id, versionId));
    assert.ok(dbVer);
    storedPaths.push(dbVer.storagePath);

    // Stranger cannot download private version -> 403
    const deniedDl = await downloadRoute.GET(
      new NextRequest(`http://127.0.0.1:3000/api/integrations/blender/download/${versionId}`, {
        method: 'GET',
        headers: { Authorization: `Bearer sq_session:${tokStranger}` },
      }),
      { params: Promise.resolve({ versionId: String(versionId) }) }
    );
    assert.equal(deniedDl.status, 403);

    // Owner downloads exact bytes + sha256 header
    const okDl = await downloadRoute.GET(
      new NextRequest(`http://127.0.0.1:3000/api/integrations/blender/download/${versionId}`, {
        method: 'GET',
        headers: { Authorization: `Bearer sq_session:${tokOwner}` },
      }),
      { params: Promise.resolve({ versionId: String(versionId) }) }
    );
    assert.equal(okDl.status, 200);
    assert.equal(okDl.headers.get('x-content-sha256'), expectedSha);
    const dlBuf = Buffer.from(await okDl.arrayBuffer());
    assert.deepEqual(dlBuf, blendPayload);
  } finally {
    for (const p of storedPaths) {
      await removeStoredAsset(p);
    }
    if (createdProjectIds.length > 0) {
      await db.delete(schema.blenderAssetVersions).where(inArray(schema.blenderAssetVersions.assetProjectId, createdProjectIds));
      await db.delete(schema.assetProjects).where(inArray(schema.assetProjects.id, createdProjectIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(schema.auditLogs).where(inArray(schema.auditLogs.actorUserId, createdUserIds));
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds));
    }
  }
});

test('STAGE-INFRA-04: Centralized Supabase PostgreSQL rate limiter handles multi-instance concurrency, 429 Retry-After, expiry, DB outage fail-closed, hashed IPs, and user-ID spoofing resistance', async () => {
  const {
    checkRateLimit,
    checkEndpointRateLimit,
    hashRateLimitIdentifier,
    getRateLimitBackendStatus,
    rateLimitHeaders,
  } = await import('../src/lib/rate-limit.ts');
  const { assertValidSidequestEnv, SecretConfigurationError } = await import('../src/lib/secrets.ts');

  // 1. SIDEQUEST_ENV validation accepts development/staging/production and rejects unknown values
  for (const validEnv of ['development', 'staging', 'production']) {
    await withTempEnv({ NODE_ENV: 'production', SIDEQUEST_ENV: validEnv }, async () => {
      assert.equal(assertValidSidequestEnv(), validEnv);
    });
  }
  for (const invalidEnv of ['qa', 'prod', 'preview', 'test', 'unknown_env']) {
    await withTempEnv({ NODE_ENV: 'production', SIDEQUEST_ENV: invalidEnv }, async () => {
      assert.throws(() => assertValidSidequestEnv(), SecretConfigurationError);
    });
  }

  // 2. Shared atomic PostgreSQL counter simulator mirroring public.consume_rate_limit row-lock serialization
  const pgCounters = new Map();
  let fakeClockOffset = 0;
  let lockTail = Promise.resolve();

  const sharedPgStore = {
    async consumeRateLimit({ bucketKey, operation, subjectType, subjectHash, maxRequests, windowMs }) {
      const run = lockTail.then(() => {
        const now = Date.now() + fakeClockOffset;
        const safeMax = Math.max(1, maxRequests);
        const existing = pgCounters.get(bucketKey);

        let hitCount = 1;
        let expiresAt = now + Math.max(1000, windowMs);

        if (existing && existing.expiresAt > now) {
          hitCount = Math.min(existing.hitCount + 1, safeMax + 1);
          expiresAt = existing.expiresAt;
        }

        pgCounters.set(bucketKey, {
          bucketKey,
          operation,
          subjectType,
          subjectHash,
          hitCount,
          expiresAt,
        });

        const allowed = hitCount <= safeMax;
        const remaining = allowed ? Math.max(0, safeMax - hitCount) : 0;
        const retryAfterSeconds = allowed
          ? 0
          : Math.max(1, Math.ceil((expiresAt - now) / 1000));
        return { allowed, remaining, retryAfterSeconds, currentCount: hitCount };
      });
      lockTail = run.then(
        () => undefined,
        () => undefined
      );
      return run;
    },
  };

  // 3. Concurrent requests across Instance A (4 calls) and Instance B (4 calls) with maxRequests = 5
  const rawIp = '203.0.113.42';
  const hashedIp = hashRateLimitIdentifier(`ip:${rawIp}`);
  assert.equal(hashedIp.includes(rawIp), false);
  assert.equal(hashedIp.length, 64);

  const instanceACalls = [1, 2, 3, 4].map(() =>
    checkEndpointRateLimit({
      operation: 'obs_pair',
      ip: rawIp,
      maxRequests: 5,
      windowMs: 5_000,
      sensitivity: 'sensitive',
      store: sharedPgStore,
    })
  );
  const instanceBCalls = [1, 2, 3, 4].map(() =>
    checkEndpointRateLimit({
      operation: 'obs_pair',
      ip: rawIp,
      maxRequests: 5,
      windowMs: 5_000,
      sensitivity: 'sensitive',
      store: sharedPgStore,
    })
  );
  const burstResults = await Promise.all([...instanceACalls, ...instanceBCalls]);
  const allowedBurst = burstResults.filter((r) => r.allowed);
  const blockedBurst = burstResults.filter((r) => !r.allowed);

  assert.equal(allowedBurst.length, 5);
  assert.equal(blockedBurst.length, 3);
  assert.equal(blockedBurst[0].backend, 'custom_postgres');
  assert.ok(blockedBurst[0].retryAfterSeconds >= 1);
  assert.equal(rateLimitHeaders(blockedBurst[0])['Retry-After'], String(blockedBurst[0].retryAfterSeconds));
  assert.equal(rateLimitHeaders(blockedBurst[0])['X-RateLimit-Remaining'], '0');

  // Verify raw IP is NEVER stored anywhere in counter keys or subject_hash
  for (const row of pgCounters.values()) {
    assert.equal(row.bucketKey.includes(rawIp), false);
    assert.equal(row.subjectHash.includes(rawIp), false);
  }

  // 4. User cannot bypass IP limit by changing/rotating userId
  const spoofIp = '198.51.100.77';
  const rUser1 = await checkEndpointRateLimit({
    operation: 'issues_post',
    ip: spoofIp,
    userId: 1001,
    maxRequests: 2,
    ipMaxRequests: 2,
    windowMs: 10_000,
    sensitivity: 'standard',
    store: sharedPgStore,
  });
  const rUser2 = await checkEndpointRateLimit({
    operation: 'issues_post',
    ip: spoofIp,
    userId: 2002,
    maxRequests: 2,
    ipMaxRequests: 2,
    windowMs: 10_000,
    sensitivity: 'standard',
    store: sharedPgStore,
  });
  const rUser3Spoofed = await checkEndpointRateLimit({
    operation: 'issues_post',
    ip: spoofIp,
    userId: 9999,
    maxRequests: 2,
    ipMaxRequests: 2,
    windowMs: 10_000,
    sensitivity: 'standard',
    store: sharedPgStore,
  });
  assert.equal(rUser1.allowed, true);
  assert.equal(rUser2.allowed, true);
  assert.equal(rUser3Spoofed.allowed, false);

  // Separate operation (blender_token) remains unaffected for same IP
  const otherOp = await checkEndpointRateLimit({
    operation: 'blender_token',
    ip: spoofIp,
    maxRequests: 2,
    windowMs: 10_000,
    sensitivity: 'sensitive',
    store: sharedPgStore,
  });
  assert.equal(otherOp.allowed, true);

  // 5. Window expiration resets quota cleanly
  fakeClockOffset += 5_500;
  const afterExpiry = await checkEndpointRateLimit({
    operation: 'obs_pair',
    ip: rawIp,
    maxRequests: 5,
    windowMs: 5_000,
    sensitivity: 'sensitive',
    store: sharedPgStore,
  });
  assert.equal(afterExpiry.allowed, true);
  assert.equal(afterExpiry.remaining, 4);

  // 6. Database outage & strict Staging/Production policy:
  //    - No local memory fallback in Staging/Production
  //    - Sensitive operations fail CLOSED
  //    - Non-sensitive standard operations degrade explicitly without opening sensitive routes
  const brokenPgStore = {
    async consumeRateLimit() {
      throw new Error('ECONNREFUSED Supabase PostgreSQL unreachable');
    },
  };

  await withTempEnv(
    {
      NODE_ENV: 'production',
      SIDEQUEST_ENV: 'staging',
      DATABASE_URL: undefined,
    },
    async () => {
      const status = getRateLimitBackendStatus();
      assert.equal(status.backend, 'unavailable');
      assert.equal(status.distributed, false);

      const missingDbSensitive = await checkEndpointRateLimit({
        operation: 'blender_token',
        ip: '203.0.113.9',
        maxRequests: 10,
        windowMs: 10_000,
        sensitivity: 'sensitive',
      });
      assert.equal(missingDbSensitive.allowed, false);
      assert.equal(missingDbSensitive.backend, 'unavailable');
      assert.equal(missingDbSensitive.degraded, true);
    }
  );

  const sensitiveOutage = await checkRateLimit(`sensitive_outage:${Date.now()}`, 10, 10_000, {
    store: brokenPgStore,
    sensitivity: 'sensitive',
  });
  assert.equal(sensitiveOutage.allowed, false);
  assert.equal(sensitiveOutage.backend, 'unavailable');
  assert.equal(sensitiveOutage.degraded, true);
  assert.ok(sensitiveOutage.retryAfterSeconds >= 5);

  const standardOutage = await checkRateLimit(`standard_outage:${Date.now()}`, 10, 10_000, {
    store: brokenPgStore,
    sensitivity: 'standard',
  });
  assert.equal(standardOutage.allowed, true);
  assert.equal(standardOutage.backend, 'unavailable');
  assert.equal(standardOutage.degraded, true);
  assert.equal(standardOutage.remaining, 0);

  // 7. Real route handler HTTP 429 + Retry-After verification (POST /api/integrations/obs/pair)
  if (!process.env.DATABASE_URL) {
    const { NextRequest } = await import('next/server');
    const obsPairRoute = await import('../app/api/integrations/obs/pair/route.ts');
    const burstIp = `203.0.113.${Math.floor(10 + Math.random() * 200)}`;
    let lastRes = null;
    for (let i = 0; i < 16; i += 1) {
      lastRes = await obsPairRoute.POST(
        new NextRequest('http://127.0.0.1:3000/api/integrations/obs/pair', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': burstIp,
          },
          body: JSON.stringify({}),
        })
      );
    }
    assert.equal(lastRes?.status, 429);
    assert.ok(Number(lastRes?.headers.get('retry-after')) >= 1);
    assert.equal(lastRes?.headers.get('x-ratelimit-remaining'), '0');
  }

});

test('STAGE-INFRA-04B: Live Supabase PostgreSQL rate limiter concurrency & cleanup', async (t) => {
  if (!hasLiveTestDatabase()) {
    t.skip('DATABASE_URL not injected into CLI subshell (run with .env.local, STAGING_DATABASE_URL, or CI Staging secrets)');
    return;
  }
  const { checkEndpointRateLimit } = await import('../src/lib/rate-limit.ts');
  const { createPool } = await import('../src/db/index.ts');
  const pool = createPool();
  const liveKey = `live-test-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const liveResults = await Promise.all(
    [1, 2, 3, 4, 5].map(() =>
      checkEndpointRateLimit({
        operation: liveKey,
        ip: '198.51.100.199',
        maxRequests: 3,
        windowMs: 10_000,
        sensitivity: 'sensitive',
      })
    )
  );
  assert.equal(liveResults.filter((r) => r.allowed).length, 3);
  assert.equal(liveResults.filter((r) => !r.allowed).length, 2);
  assert.equal(liveResults[0].backend, 'supabase_postgres');
  await pool.query('DELETE FROM public.rate_limit_counters WHERE operation = $1', [liveKey]);
});

test('STAGE-INFRA-05: /api/health reports Supabase readiness safely and rejects invalid SIDEQUEST_ENV without leaking secrets', async () => {
  const healthRoute = await import('../app/api/health/route.ts');

  await withTempEnv({ NODE_ENV: 'production', SIDEQUEST_ENV: 'invalid_stage' }, async () => {
    const badEnvRes = await healthRoute.GET();
    assert.equal(badEnvRes.status, 503);
    const badEnvBody = await badEnvRes.json();
    assert.equal(badEnvBody.ok, false);
    assert.equal(badEnvBody.sidequestEnvValid, false);
    assert.equal(badEnvBody.stagingReady, false);
  });

  if (!process.env.DATABASE_URL) {
    // Unconfigured runtime must fail closed cleanly with 503 and list missing Supabase vars without exposing secret values
    const res = await healthRoute.GET();
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.provider, 'supabase');
    assert.equal(body.sidequestEnvValid, true);
    assert.equal(body.database, 'unconfigured');
    assert.equal(body.stagingReady, false);
    assert.ok(Array.isArray(body.missingSupabaseVars));
    assert.ok(body.missingSupabaseVars.includes('DATABASE_URL'));
    return;
  }

  const res = await healthRoute.GET();
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.provider, 'supabase');
  assert.equal(body.database, 'connected');
  assert.equal(body.schemaReady, true);
  assert.equal(body.missingTablesCount, 0);
  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes(process.env.DATABASE_URL || 'NEVER_MATCH'), false);
  assert.equal(serialized.includes(process.env.SUPABASE_SECRET_KEY || 'NEVER_MATCH'), false);
});

test('STAGE-INFRA-06: Supabase SQL migrations enforce RLS on all 55 schema tables, lock down rate_limit_counters, remove Upstash/Redis, and enforce email auth guards', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const schemaSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/db/schema.ts'), 'utf8');
  const rlsSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/0002_rls_and_security.sql'),
    'utf8'
  );
  const storageSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/0003_storage_buckets_and_policies.sql'),
    'utf8'
  );
  const rateLimitSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/0004_supabase_rate_limiting.sql'),
    'utf8'
  );
  const migrationsDir = path.resolve(process.cwd(), 'supabase/migrations');
  const combinedRlsSql = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => fs.readFileSync(path.join(migrationsDir, file), 'utf8'))
    .join('\n');

  const tableNames = Array.from(schemaSrc.matchAll(/pgTable\(\s*'([a-z0-9_]+)'/g)).map((m) => m[1]);
  assert.equal(tableNames.length, 107, `Expected 107 pgTable definitions, found ${tableNames.length}`);
  for (const tbl of tableNames) {
    assert.ok(
      combinedRlsSql.includes(`public.${tbl} ENABLE ROW LEVEL SECURITY`),
      `RLS missing on table public.${tbl} in Supabase migrations`
    );
  }

  // rate_limit_counters has zero anon/authenticated policies and revokes all client privileges
  assert.match(rateLimitSql, /CREATE OR REPLACE FUNCTION public\.consume_rate_limit/i);
  assert.match(rateLimitSql, /REVOKE ALL ON TABLE public\.rate_limit_counters FROM PUBLIC, anon, authenticated/i);
  assert.match(rateLimitSql, /REVOKE ALL ON FUNCTION public\.consume_rate_limit/i);
  assert.equal(/CREATE POLICY[^\n]*ON public\.rate_limit_counters[^\n]*TO (anon|authenticated)/i.test(rateLimitSql), false);

  // Confirm complete removal of Redis/Upstash and deprecated control flags
  const rateLimitTs = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/rate-limit.ts'), 'utf8');
  const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
  const pkgJson = fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8');
  for (const forbidden of [
    'ioredis',
    'REDIS_URL',
    'UPSTASH_REDIS_REST_URL',
    'UPSTASH_REDIS_REST_TOKEN',
    'RATE_LIMIT_FAIL_MODE',
    'RATE_LIMIT_ALLOW_MEMORY_SINGLE_INSTANCE',
  ]) {
    assert.equal(rateLimitTs.includes(forbidden), false, `${forbidden} must not exist in src/lib/rate-limit.ts`);
    assert.equal(envExample.includes(forbidden), false, `${forbidden} must not exist in .env.example`);
    assert.equal(pkgJson.includes(forbidden), false, `${forbidden} must not exist in package.json`);
  }
  assert.ok(envExample.includes('SIDEQUEST_ENV='));

  // Private bucket & storage policy checks
  assert.match(storageSql, /'sidequest-assets'/);
  assert.match(storageSql, /public\s*=\s*false/);
  assert.match(rlsSql, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.messages/);
  assert.match(rlsSql, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.notifications/);

  // /api/auth/email enforces privilege escalation 403 and fails closed with 503 when Supabase keys unset
  const { NextRequest } = await import('next/server');
  const emailAuthRoute = await import('../app/api/auth/email/route.ts');

  await withTempEnv(
    {
      NEXT_PUBLIC_SUPABASE_URL: undefined,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: undefined,
    },
    async () => {
      const privRes = await emailAuthRoute.POST(
        new NextRequest('http://127.0.0.1:3000/api/auth/email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'register',
            email: 'esc@example.test',
            password: 'StrongPassword123',
            registration: { roles: ['SIDEQUEST Administrator'] },
          }),
        })
      );
      assert.equal(privRes.status, 403);

      const unconfRes = await emailAuthRoute.POST(
        new NextRequest('http://127.0.0.1:3000/api/auth/email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'signin',
            email: 'user@example.test',
            password: 'StrongPassword123',
          }),
        })
      );
      assert.equal(unconfRes.status, 503);
    }
  );
});

test('STAGE-INFRA-07: Public GET routes return clean setupRequired state without 500s when DATABASE_URL is unset while mutations fail closed', async () => {
  const { NextRequest } = await import('next/server');
  const [
    bootstrapRoute,
    searchRoute,
    activityRoute,
    meRoute,
    issuesRoute,
    serversRoute,
    communitiesRoute,
    resourcesRoute,
    socialRoute,
  ] = await Promise.all([
    import('../app/api/bootstrap/route.ts'),
    import('../app/api/search/route.ts'),
    import('../app/api/activity/route.ts'),
    import('../app/api/me/route.ts'),
    import('../app/api/issues/route.ts'),
    import('../app/api/servers/route.ts'),
    import('../app/api/communities/route.ts'),
    import('../app/api/resources/route.ts'),
    import('../app/api/social/route.ts'),
  ]);

  await withTempEnv({ DATABASE_URL: undefined }, async () => {
    const getChecks = [
      { name: 'bootstrap', res: await bootstrapRoute.GET(new NextRequest('http://127.0.0.1:3000/api/bootstrap')) },
      { name: 'search', res: await searchRoute.GET(new NextRequest('http://127.0.0.1:3000/api/search?q=test')) },
      { name: 'activity', res: await activityRoute.GET(new NextRequest('http://127.0.0.1:3000/api/activity')) },
      { name: 'issues', res: await issuesRoute.GET(new NextRequest('http://127.0.0.1:3000/api/issues')) },
      { name: 'servers', res: await serversRoute.GET(new NextRequest('http://127.0.0.1:3000/api/servers')) },
      { name: 'communities', res: await communitiesRoute.GET(new NextRequest('http://127.0.0.1:3000/api/communities')) },
      { name: 'resources', res: await resourcesRoute.GET(new NextRequest('http://127.0.0.1:3000/api/resources')) },
      { name: 'social', res: await socialRoute.GET(new NextRequest('http://127.0.0.1:3000/api/social')) },
    ];

    for (const check of getChecks) {
      assert.equal(check.res.status, 200, `Expected 200 on ${check.name} when DATABASE_URL unset`);
      const body = await check.res.json();
      assert.equal(body.setupRequired, true, `Expected setupRequired: true on ${check.name}`);
    }

    const meRes = await meRoute.GET(new NextRequest('http://127.0.0.1:3000/api/me'));
    assert.equal(meRes.status, 200);
    const meBody = await meRes.json();
    assert.equal(meBody.user, null);

    // Mutations must still fail closed (401/503) when unauthenticated or unconfigured
    const mePostRes = await meRoute.POST(
      new NextRequest('http://127.0.0.1:3000/api/me', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roles: ['Player'] }),
      })
    );
    assert.equal(mePostRes.status, 401);
  });

  // Malformed/duplicated DATABASE_URL (pasted twice) and nested AggregateError / 3D000 must never cause 500s
  const dbMod = await import('../src/db/index.ts');
  await withTempEnv(
    {
      DATABASE_URL:
        'postgresql://postgres:secret@db.example.supabase.co:5432/postgrespostgresql://postgres:secret@db.example.supabase.co:5432/postgres',
    },
    async () => {
      assert.equal(dbMod.isDatabaseConfigured(), false);
      const dupBootstrap = await bootstrapRoute.GET(
        new NextRequest('http://127.0.0.1:3000/api/bootstrap')
      );
      assert.equal(dupBootstrap.status, 200);
      const dupJson = await dupBootstrap.json();
      assert.equal(dupJson.setupRequired, true);
      assert.equal(dupJson.setupReason, 'database_unconfigured');
    }
  );

  await withTempEnv(
    { DATABASE_URL: 'postgresql://postgres:secret@db.example.supabase.co:5432/postgres' },
    async () => {
      assert.equal(
        dbMod.classifyDatabaseSetupError({
          message: 'Failed query',
          cause: { code: '3D000', message: 'database "bad" does not exist' },
        }),
        'database_unreachable'
      );
      assert.equal(
        dbMod.classifyDatabaseSetupError({
          message: 'Failed query',
          cause: { name: 'AggregateError', errors: [{ code: 'ENETUNREACH', message: 'connect ENETUNREACH' }] },
        }),
        'database_unreachable'
      );
    }
  );
});

test('STAGE-INFRA-08: OAuth diagnostics, callback origin resolution, and Google PKCE popup starter fail safely when unconfigured', async () => {
  const { NextRequest } = await import('next/server');
  const oauthUrlRoute = await import('../app/api/oauth/[provider]/url/route.ts');
  const youtubeOauthRoute = await import('../app/api/integrations/youtube/oauth/route.ts');
  const supabaseStartRoute = await import('../app/auth/supabase/start/route.ts');
  const { PRODUCTION_APP_URL, resolveRequestOrigin } = await import('../src/lib/oauth.ts');

  // Production domain normalization handles trailing slashes and custom origins cleanly
  const prodReq = new NextRequest('https://networkofgta.ai.studio/api/oauth/discord/url', {
    headers: { host: 'networkofgta.ai.studio' },
  });
  assert.equal(resolveRequestOrigin(prodReq, 'https://networkofgta.ai.studio/'), PRODUCTION_APP_URL);

  // Provider status diagnostics work cleanly for discord/github/twitch/youtube
  const statusRes = await oauthUrlRoute.GET(
    new NextRequest('https://networkofgta.ai.studio/api/oauth/status/url'),
    { params: Promise.resolve({ provider: 'status' }) }
  );
  assert.equal(statusRes.status, 200);
  const statusJson = await statusRes.json();
  // Unauthenticated callers receive stripped status without leaking callbackUrls or env var names
  assert.equal(statusJson.authenticated, false);
  assert.equal(statusJson.providers.discord.callbackUrls, undefined);
  assert.equal(statusJson.providers.github.callbackUrls, undefined);
  assert.equal(statusJson.providers.twitch.callbackUrls, undefined);
  assert.equal(typeof statusJson.providers.discord.configured, 'boolean');
  assert.equal(typeof statusJson.providers.github.configured, 'boolean');
  assert.equal(typeof statusJson.providers.twitch.configured, 'boolean');

  await withTempEnv(
    {
      NEXT_PUBLIC_SUPABASE_URL: undefined,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: undefined,
      DATABASE_URL: undefined,
      GOOGLE_YOUTUBE_CLIENT_ID: undefined,
      GOOGLE_YOUTUBE_CLIENT_SECRET: undefined,
    },
    async () => {
      const startRes = await supabaseStartRoute.GET(
        new NextRequest('http://127.0.0.1:3000/auth/supabase/start?popup=1')
      );
      assert.equal(startRes.status, 410);
      const html = await startRes.text();
      assert.ok(html.includes('OAUTH_AUTH_RESULT'));
      assert.match(html, /disabled|removed/i);

      const ytAuthRes = await youtubeOauthRoute.GET(
        new NextRequest('http://127.0.0.1:3000/api/integrations/youtube/oauth?action=authorize')
      );
      assert.equal(ytAuthRes.status, 503);
    }
  );
});
