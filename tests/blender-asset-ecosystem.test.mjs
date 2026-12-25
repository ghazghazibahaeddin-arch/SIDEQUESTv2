import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

test('Blender Asset Storage: validates all 9 allowlisted extensions, magic bytes, SHA-256, and rejects executables', async () => {
  const {
    ALLOWED_ASSET_EXTENSIONS,
    MAX_ASSET_BYTES,
    validateAssetPayload,
    buildSafeAssetObjectKey,
    parseSupabaseStorageUri,
    AssetValidationError,
  } = await import('../src/lib/asset-storage.ts');

  assert.equal(MAX_ASSET_BYTES, 100 * 1024 * 1024);
  assert.deepEqual(
    [...ALLOWED_ASSET_EXTENSIONS].sort(),
    ['.blend', '.fbx', '.glb', '.gltf', '.obj', '.ydr', '.yft', '.ytd', '.zip']
  );

  const validPayloads = [
    { fileName: 'mlo_station.blend', buffer: Buffer.from('BLENDER-v402\x00test', 'latin1') },
    { fileName: 'compressed.blend', buffer: Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x20, 0x00]) },
    {
      fileName: 'prop.glb',
      buffer: Buffer.concat([Buffer.from('glTF', 'ascii'), Buffer.alloc(12, 0)]),
    },
    {
      fileName: 'scene.gltf',
      buffer: Buffer.from(JSON.stringify({ asset: { version: '2.0' } }), 'utf8'),
    },
    {
      fileName: 'char.fbx',
      buffer: Buffer.from('Kaydara FBX Binary  \x00\x1a\x00', 'latin1'),
    },
    { fileName: 'crate.obj', buffer: Buffer.from('v 0.0 0.0 0.0\nv 1.0 0.0 0.0\n', 'utf8') },
    { fileName: 'bundle.zip', buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]) },
    { fileName: 'interior.ydr', buffer: Buffer.from('RSC7\x00\x00\x00\x01', 'latin1') },
    { fileName: 'vehicle.yft', buffer: Buffer.from('RSC8\x00\x00\x00\x01', 'latin1') },
    { fileName: 'textures.ytd', buffer: Buffer.from('<TextureDictionary></TextureDictionary>', 'utf8') },
  ];

  for (const sample of validPayloads) {
    const res = validateAssetPayload(sample);
    const expectedSha = crypto.createHash('sha256').update(sample.buffer).digest('hex');
    assert.equal(res.sha256, expectedSha, `SHA-256 mismatch for ${sample.fileName}`);
    assert.equal(res.safeFileName, sample.fileName);
  }

  // Reject executable masquerading as .blend or .zip
  assert.throws(
    () =>
      validateAssetPayload({
        fileName: 'trojan.blend',
        buffer: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]),
      }),
    AssetValidationError
  );

  // Reject HTML XSS disguised as .obj
  assert.throws(
    () =>
      validateAssetPayload({
        fileName: 'xss.obj',
        buffer: Buffer.from('<script>alert(1)</script>', 'utf8'),
      }),
    AssetValidationError
  );

  // Reject unsupported extension
  assert.throws(
    () =>
      validateAssetPayload({
        fileName: 'script.exe',
        buffer: Buffer.from('hello', 'utf8'),
      }),
    AssetValidationError
  );

  // Safe object key & URI parsing
  const key = buildSafeAssetObjectKey(42, '../../weird name.ydr');
  assert.ok(key.includes('/projects/42/'));
  assert.ok(!key.includes('..'));
  const parsed = parseSupabaseStorageUri(`sb://sidequest-assets/${key}`);
  assert.deepEqual(parsed, { bucket: 'sidequest-assets', objectKey: key });
});

test('Asset Storage: storePrivateAsset -> loadPrivateAssetBuffer -> removeStoredAsset round-trip in dev mode', async () => {
  const prevAppEnv = process.env.SIDEQUEST_ENV;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevSbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevSbKey = process.env.SUPABASE_SECRET_KEY;

  try {
    process.env.SIDEQUEST_ENV = 'development';
    process.env.NODE_ENV = 'test';
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SECRET_KEY;

    const { storePrivateAsset, loadPrivateAssetBuffer, removeStoredAsset } = await import(
      '../src/lib/asset-storage.ts'
    );

    const payload = Buffer.from('BLENDER-v402\x00roundtrip-test', 'latin1');
    const stored = await storePrivateAsset({
      projectId: 901,
      userId: 7,
      version: '1.0.0',
      fileName: 'police_mlo.blend',
      mimeType: 'application/octet-stream',
      buffer: payload,
    });

    assert.equal(stored.backend, 'local_dev');
    assert.ok(stored.storagePath.startsWith('local://901/'));

    const loaded = await loadPrivateAssetBuffer(stored.storagePath);
    assert.ok(loaded);
    assert.equal(Buffer.compare(loaded, payload), 0);

    await removeStoredAsset(stored.storagePath);
    const afterDelete = await loadPrivateAssetBuffer(stored.storagePath);
    assert.equal(afterDelete, null);
  } finally {
    if (prevAppEnv === undefined) delete process.env.SIDEQUEST_ENV;
    else process.env.SIDEQUEST_ENV = prevAppEnv;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevSbUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevSbUrl;
    if (prevSbKey === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = prevSbKey;
  }
});

test('FIXLOOP Asset RBAC: enforces assetProjectId visibility, collaborator triage, and private channel boundaries', async () => {
  const {
    canUserAccessIssue,
    canUserViewPrivateIssueComment,
    canUserTriageIssue,
  } = await import('../src/lib/issue-access.ts');

  const privateAssetIssue = {
    isPublic: false,
    serverId: null,
    resourceId: null,
    assetProjectId: 55,
    reporterUserId: 101,
    assignedStaffId: null,
    assignedDeveloperId: null,
  };

  const emptyScope = {
    ownedServerIds: new Set(),
    ownedResourceIds: new Set(),
    managedAssetIds: new Set(),
    accessibleAssetIds: new Set(),
  };

  const viewerScope = {
    ownedServerIds: new Set(),
    ownedResourceIds: new Set(),
    managedAssetIds: new Set(),
    accessibleAssetIds: new Set([55]),
  };

  const teamMaintainerScope = {
    ownedServerIds: new Set(),
    ownedResourceIds: new Set(),
    managedAssetIds: new Set([55]),
    accessibleAssetIds: new Set([55]),
  };

  const outsider = { id: 999, roles: ['3D Artist'] };
  const viewerUser = { id: 202, roles: ['Asset Team Member'] };
  const teamReviewer = { id: 303, roles: ['Asset Team Member'] };
  const staffAdmin = { id: 404, roles: ['SIDEQUEST Administrator'] };

  // Outsider even with '3D Artist' role cannot access or triage private asset issue
  assert.equal(canUserAccessIssue(outsider, privateAssetIssue, emptyScope), false);
  assert.equal(canUserTriageIssue(outsider, privateAssetIssue, emptyScope), false);

  // Collaborator with 'viewer' role can view issue + internal notes, but cannot triage
  assert.equal(canUserAccessIssue(viewerUser, privateAssetIssue, viewerScope), true);
  assert.equal(canUserTriageIssue(viewerUser, privateAssetIssue, viewerScope), false);
  assert.equal(
    canUserViewPrivateIssueComment(
      viewerUser,
      { visibility: 'developer_channel', authorUserId: 303 },
      privateAssetIssue,
      viewerScope
    ),
    true
  );

  // Asset owner / contributor / reviewer / admin (in managedAssetIds) can access and triage
  assert.equal(canUserAccessIssue(teamReviewer, privateAssetIssue, teamMaintainerScope), true);
  assert.equal(canUserTriageIssue(teamReviewer, privateAssetIssue, teamMaintainerScope), true);

  // Global moderator/admin can access & triage
  assert.equal(canUserAccessIssue(staffAdmin, privateAssetIssue, emptyScope), true);
  assert.equal(canUserTriageIssue(staffAdmin, privateAssetIssue, emptyScope), true);
});

test('Blender 4.2+ Extension Archive & Honest UI Guardrails: zip present and marketplace/studio policies enforced', () => {
  const zipPath = path.resolve(process.cwd(), 'public/downloads/sidequest-blender-extension.zip');
  assert.equal(fs.existsSync(zipPath), true, 'Expected downloadable Blender 4.2+ ZIP at public/downloads/');
  const zipBuf = fs.readFileSync(zipPath);
  assert.ok(zipBuf.length > 5000, 'Blender extension ZIP should not be empty');
  assert.equal(zipBuf[0], 0x50);
  assert.equal(zipBuf[1], 0x4b);

  const discoverSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/DiscoverView.tsx'), 'utf8');
  assert.ok(
    discoverSrc.includes("a.visibility === 'public' && (a.reviewStatus === 'published' || a.status === 'published')"),
    'DiscoverView marketplace must strictly filter for published approved public assets only'
  );
  assert.ok(
    !discoverSrc.includes('Stripe') && !discoverSrc.includes('Checkout'),
    'DiscoverView must not expose fake payment or checkout UI'
  );

  const studioSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CreatorsAndStudioView.tsx'),
    'utf8'
  );
  assert.ok(
    studioSrc.includes('Metadata & Storage Check Only'),
    'WorkspaceStudioView must honestly label web-side QA checks as metadata & storage only'
  );
});
