const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  ObsWebSocketV5Client,
  executeAllowlistedCommand,
  computeObsAuthString,
  encodeClientFrame,
  parseServerFrames,
} = require('../src/obs-ws-v5');
const { CredentialStore } = require('../src/credential-store');

test('computeObsAuthString matches OBS WebSocket v5 double-SHA256 base64 protocol', () => {
  const password = 'supersecretpassword';
  const salt = 'somesalt';
  const challenge = 'somechallenge';
  const expectedInner = crypto
    .createHash('sha256')
    .update(password + salt, 'utf8')
    .digest('base64');
  const expected = crypto
    .createHash('sha256')
    .update(expectedInner + challenge, 'utf8')
    .digest('base64');

  assert.equal(computeObsAuthString(password, salt, challenge), expected);
});

test('encodeClientFrame and parseServerFrames roundtrip small (<126) and medium (>=126) WebSocket frames', () => {
  const smallText = JSON.stringify({ op: 1, d: { rpcVersion: 1 } });
  const smallEncoded = encodeClientFrame(0x1, Buffer.from(smallText, 'utf8'));
  const smallParsed = parseServerFrames(smallEncoded);
  assert.equal(smallParsed.remaining.length, 0);
  assert.equal(smallParsed.frames.length, 1);
  assert.equal(smallParsed.frames[0].opcode, 0x1);
  assert.equal(smallParsed.frames[0].payload.toString('utf8'), smallText);

  const mediumText = 'x'.repeat(300);
  const mediumEncoded = encodeClientFrame(0x1, Buffer.from(mediumText, 'utf8'));
  const mediumParsed = parseServerFrames(mediumEncoded);
  assert.equal(mediumParsed.remaining.length, 0);
  assert.equal(mediumParsed.frames.length, 1);
  assert.equal(mediumParsed.frames[0].payload.toString('utf8'), mediumText);
});

test('ObsWebSocketV5Client enforces strict localhost/loopback binding and rejects remote hosts', () => {
  const client = new ObsWebSocketV5Client();
  assert.equal(client.isLocalHost('127.0.0.1'), true);
  assert.equal(client.isLocalHost('localhost'), true);
  assert.equal(client.isLocalHost('::1'), true);

  assert.equal(client.isLocalHost('192.168.1.50'), false);
  assert.equal(client.isLocalHost('169.254.169.254'), false);
  assert.equal(client.isLocalHost('example.com'), false);
  assert.equal(client.isLocalHost(''), false);

  let emittedError = null;
  client.on('error', (err) => {
    emittedError = err;
  });
  client.connect({ host: '192.168.1.50', port: 4455, password: 'test' });
  assert.ok(emittedError instanceof Error);
  assert.match(emittedError.message, /non-local OBS WebSocket host/i);
});

test('CredentialStore encrypts with AES-256-GCM on disk, loads decrypted payload, and wipes cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-obs-vault-'));
  try {
    const store = new CredentialStore(tmpDir, null);
    store.save({
      bridgeToken: 'sq_obs_test_token',
      obsPassword: 'local-obs-password',
      sidequestUrl: 'https://networkofgta.ai.studio',
      allowRemoteControls: true,
    });

    const rawVault = fs.readFileSync(store.filePath, 'utf8');
    assert.ok(rawVault.startsWith('aes2:'), `expected aes2: prefix, got ${rawVault.slice(0, 8)}`);
    assert.ok(fs.existsSync(store.keyFilePath), 'per-install vault key file should exist');
    assert.equal(rawVault.includes('local-obs-password'), false);
    assert.equal(rawVault.includes('sq_obs_test_token'), false);

    const loaded = store.load();
    assert.equal(loaded.bridgeToken, 'sq_obs_test_token');
    assert.equal(loaded.obsPassword, 'local-obs-password');
    assert.equal(loaded.sidequestUrl, 'https://networkofgta.ai.studio');
    assert.equal(loaded.allowRemoteControls, true);

    store.clear();
    assert.equal(fs.existsSync(store.filePath), false);
    assert.deepEqual(store.load(), {});
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ObsWebSocketV5Client.fetchSnapshot extracts telemetry, scene items, and delta stream bitrate', async () => {
  const client = new ObsWebSocketV5Client();
  let streamSampleIdx = 0;
  client.request = async (type, data) => {
    if (type === 'GetSceneList') {
      return {
        currentProgramSceneName: 'Gaming Main',
        scenes: [{ sceneName: 'Gaming Main' }, { sceneName: 'Starting Soon' }],
      };
    }
    if (type === 'GetStreamStatus') {
      streamSampleIdx += 1;
      return {
        outputActive: true,
        outputDuration: streamSampleIdx === 1 ? 10000 : 12000,
        outputBytes: streamSampleIdx === 1 ? 1_000_000 : 1_750_000,
        outputSkippedFrames: 3,
        outputTotalFrames: 1200,
      };
    }
    if (type === 'GetRecordStatus') {
      return { outputActive: true, outputDuration: 15000 };
    }
    if (type === 'GetStats') {
      return {
        activeFps: 59.94,
        cpuUsage: 14.28,
        memoryUsage: 812.4,
        renderSkippedFrames: 1,
        renderTotalFrames: 1200,
      };
    }
    if (type === 'GetSceneItemList' && data.sceneName === 'Gaming Main') {
      return {
        sceneItems: [
          {
            sceneItemId: 7,
            sourceName: 'SIDEQUEST Overlay',
            inputKind: 'browser_source',
            sceneItemEnabled: true,
          },
          {
            sceneItemId: 8,
            sourceName: 'Facecam',
            inputKind: 'dshow_input',
            sceneItemEnabled: false,
          },
        ],
      };
    }
    return {};
  };

  const snap1 = await client.fetchSnapshot();
  assert.equal(snap1.currentScene, 'Gaming Main');
  assert.deepEqual(snap1.scenes, ['Gaming Main', 'Starting Soon']);
  assert.equal(snap1.isStreaming, true);
  assert.equal(snap1.isRecording, true);
  assert.equal(snap1.telemetry.fps, 59.9);
  assert.equal(snap1.telemetry.cpuUsage, 14.3);
  assert.equal(snap1.telemetry.memoryUsageMb, 812);
  assert.equal(snap1.telemetry.outputSkippedFrames, 3);
  assert.equal(snap1.telemetry.streamDurationSec, 10);
  assert.equal(snap1.telemetry.recordDurationSec, 15);
  assert.equal(snap1.telemetry.sceneItems.length, 2);
  assert.equal(snap1.telemetry.sceneItems[0].sourceName, 'SIDEQUEST Overlay');

  // Force elapsed window > 200ms for second bitrate sample
  client._lastStreamSample.ts -= 1000;
  const snap2 = await client.fetchSnapshot();
  assert.ok(snap2.telemetry.streamBitrateKbps > 5000);
});

test('executeAllowlistedCommand enforces localOptIn, server permissions, and allowlists', async () => {
  const calls = [];
  const mockClient = {
    async setCurrentProgramScene(sceneName) {
      calls.push({ fn: 'setCurrentProgramScene', sceneName });
    },
    async setSceneItemEnabled(arg) {
      calls.push({ fn: 'setSceneItemEnabled', ...arg });
    },
    async refreshBrowserSource(sourceName) {
      calls.push({ fn: 'refreshBrowserSource', sourceName });
    },
    async request(type, data) {
      calls.push({ fn: 'request', type, data });
      return { sceneItemId: 42 };
    },
  };

  // 1. Blocked when local opt-in is false
  const blockedLocal = await executeAllowlistedCommand(
    mockClient,
    { commandType: 'switch_scene', payload: { sceneName: 'BRB' } },
    { localOptIn: false, allowSceneSwitch: true, allowedScenes: ['BRB'] }
  );
  assert.equal(blockedLocal.ok, false);
  assert.equal(calls.length, 0);

  // 2. Blocked when command type is not allowlisted
  const blockedUnknown = await executeAllowlistedCommand(
    mockClient,
    { commandType: 'stop_stream', payload: {} },
    { localOptIn: true, allowSceneSwitch: true }
  );
  assert.equal(blockedUnknown.ok, false);
  assert.equal(calls.length, 0);

  // 3. Blocked when scene not in allowedScenes
  const blockedScene = await executeAllowlistedCommand(
    mockClient,
    { commandType: 'switch_scene', payload: { sceneName: 'Private Admin' } },
    { localOptIn: true, allowSceneSwitch: true, allowedScenes: ['Gaming', 'BRB'] }
  );
  assert.equal(blockedScene.ok, false);
  assert.equal(calls.length, 0);

  // 4. Executes allowed scene switch
  const okScene = await executeAllowlistedCommand(
    mockClient,
    { commandType: 'switch_scene', payload: { sceneName: 'BRB' } },
    { localOptIn: true, allowSceneSwitch: true, allowedScenes: ['Gaming', 'BRB'] }
  );
  assert.equal(okScene.ok, true);
  assert.deepEqual(calls[0], { fn: 'setCurrentProgramScene', sceneName: 'BRB' });

  // 5. Executes allowed source toggle (resolving sceneItemId)
  const okSource = await executeAllowlistedCommand(
    mockClient,
    {
      commandType: 'set_source_visibility',
      payload: { sceneName: 'Gaming', sourceName: 'SIDEQUEST Overlay', enabled: false },
    },
    {
      localOptIn: true,
      allowSourceToggle: true,
      allowedScenes: ['Gaming'],
      allowedSources: ['SIDEQUEST Overlay'],
    }
  );
  assert.equal(okSource.ok, true);
  assert.equal(calls[2].fn, 'setSceneItemEnabled');
  assert.equal(calls[2].sceneItemId, 42);
  assert.equal(calls[2].sceneItemEnabled, false);

  // 6. Executes allowed browser source refresh
  const okRefresh = await executeAllowlistedCommand(
    mockClient,
    {
      commandType: 'refresh_browser_source',
      payload: { sourceName: 'SIDEQUEST Overlay' },
    },
    {
      localOptIn: true,
      allowBrowserRefresh: true,
      allowedSources: ['SIDEQUEST Overlay'],
    }
  );
  assert.equal(okRefresh.ok, true);
  assert.deepEqual(calls[3], { fn: 'refreshBrowserSource', sourceName: 'SIDEQUEST Overlay' });
});
