const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { computeSignature } = require('../src/verify');
const { createAgentServer } = require('../src/agent');

const SECRET = 'a_very_strong_test_agent_secret_64_chars_long_1234567890abcdef';

async function withServer(options, fn) {
  const opts = typeof options === 'function' ? {} : options;
  const callback = typeof options === 'function' ? options : fn;
  const server = createAgentServer({ secret: SECRET, ...opts });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await callback(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function sendSignedOp(baseUrl, operation, extraPayload = {}) {
  const ts = String(Math.floor(Date.now() / 1000));
  const deliveryId = crypto.randomUUID();
  const rawBody = JSON.stringify({
    clientId: 42,
    clientName: 'Atlas Roleplay',
    operation,
    triggeredBy: 'ops_lead',
    timestamp: new Date().toISOString(),
    ...extraPayload,
  });
  const signature = computeSignature(SECRET, ts, deliveryId, rawBody);
  const res = await fetch(`${baseUrl}/hook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Sidequest-Signature': signature,
      'X-Sidequest-Timestamp': ts,
      'X-Sidequest-Delivery-Id': deliveryId,
    },
    body: rawBody,
  });
  const json = await res.json();
  return { status: res.status, deliveryId, json };
}

test('unconfigured host reports accepted_dry_run honestly without claiming execution', async () => {
  await withServer(
    {
      workspaceRoot: '',
      healthCheckUrl: '',
      pidFile: '',
      backupSourceDir: '',
      backupDestDir: '',
      hookMap: {},
    },
    async (baseUrl) => {
      for (const operation of ['health_check', 'restart', 'backup', 'deploy', 'rollback', 'maintenance_notice']) {
        const { status, deliveryId, json } = await sendSignedOp(baseUrl, operation);
        assert.equal(status, 200);
        assert.equal(json.ok, true);
        assert.equal(json.operation, operation);
        assert.equal(json.deliveryId, deliveryId);
        assert.equal(json.executionState, 'accepted_dry_run');
        assert.equal(json.executed, false);
        assert.match(json.mode, /dry_run|host_metrics_only/);
      }
    }
  );
});

test('executes real backup archive, deploy, rollback, maintenance_notice, health_check, and PID restart inside confined workspace', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-managed-test-'));
  const serverDataDir = path.join(tmpRoot, 'server-data');
  const releasesDir = path.join(tmpRoot, 'releases');
  const rel1 = path.join(releasesDir, 'v1.0.0');
  const rel2 = path.join(releasesDir, 'v1.1.0');
  fs.mkdirSync(path.join(serverDataDir, 'resources'), { recursive: true });
  fs.writeFileSync(path.join(serverDataDir, 'server.cfg'), 'ensure ox_lib\nensure sidequest\n');
  fs.writeFileSync(path.join(serverDataDir, 'resources', 'cfg.json'), '{"ok":true}');
  fs.mkdirSync(rel1, { recursive: true });
  fs.writeFileSync(path.join(rel1, 'version.txt'), '1.0.0');
  fs.mkdirSync(rel2, { recursive: true });
  fs.writeFileSync(path.join(rel2, 'version.txt'), '1.1.0');

  // Local HTTP target for live health_check probe
  const healthProbeTarget = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"status":"ok"}');
  });
  await new Promise((resolve) => healthProbeTarget.listen(0, '127.0.0.1', resolve));
  const probePort = healthProbeTarget.address().port;

  // Harmless child Node process for live PID signal restart test
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], { stdio: 'ignore' });
  const pidFile = path.join(tmpRoot, 'fxserver.pid');
  fs.writeFileSync(pidFile, String(child.pid));

  try {
    await withServer(
      {
        workspaceRoot: tmpRoot,
        healthCheckUrl: `http://127.0.0.1:${probePort}/`,
        pidFile,
        pidSignalMode: 'SIGTERM',
        hookMap: {},
      },
      async (baseUrl) => {
        // 1. Live backup creates real ZIP + .sha256 sidecar
        const backupRes = await sendSignedOp(baseUrl, 'backup');
        assert.equal(backupRes.status, 200);
        assert.equal(backupRes.json.executionState, 'executed');
        assert.equal(backupRes.json.executed, true);
        assert.equal(backupRes.json.mode, 'builtin_backup_archive');
        const artifact = backupRes.json.artifacts[0];
        const zipPath = path.join(tmpRoot, 'backups', artifact.fileName);
        assert.equal(fs.existsSync(zipPath), true);
        assert.equal(fs.existsSync(`${zipPath}.sha256`), true);
        const zipBytes = fs.readFileSync(zipPath);
        assert.equal(zipBytes.subarray(0, 2).toString('ascii'), 'PK');

        // 2. Deploy v1.0.0 then v1.1.0, then rollback -> v1.0.0
        const d1 = await sendSignedOp(baseUrl, 'deploy', { releaseTag: 'v1.0.0' });
        assert.equal(d1.status, 200);
        assert.equal(d1.json.executionState, 'executed');
        assert.equal(fs.realpathSync(path.join(tmpRoot, 'current')), fs.realpathSync(rel1));

        const d2 = await sendSignedOp(baseUrl, 'deploy', { releaseTag: 'v1.1.0' });
        assert.equal(d2.status, 200);
        assert.equal(d2.json.executionState, 'executed');
        assert.equal(fs.realpathSync(path.join(tmpRoot, 'current')), fs.realpathSync(rel2));

        const rb = await sendSignedOp(baseUrl, 'rollback');
        assert.equal(rb.status, 200);
        assert.equal(rb.json.executionState, 'executed');
        assert.equal(rb.json.mode, 'builtin_symlink_rollback');
        assert.equal(fs.realpathSync(path.join(tmpRoot, 'current')), fs.realpathSync(rel1));

        // 3. Maintenance notice writes atomic maintenance.json
        const maint = await sendSignedOp(baseUrl, 'maintenance_notice', {
          message: 'Artifact upgrade in 5 minutes',
        });
        assert.equal(maint.status, 200);
        assert.equal(maint.json.executionState, 'executed');
        const maintJson = JSON.parse(fs.readFileSync(path.join(tmpRoot, 'maintenance.json'), 'utf8'));
        assert.equal(maintJson.active, true);
        assert.equal(maintJson.message, 'Artifact upgrade in 5 minutes');

        // 4. Health check verifies HTTP probe + live PID + workspace
        const hc = await sendSignedOp(baseUrl, 'health_check');
        assert.equal(hc.status, 200);
        assert.equal(hc.json.executionState, 'executed');
        assert.equal(hc.json.mode, 'builtin_health_probe');
        assert.match(hc.json.output, /http_probe:200/);
        assert.match(hc.json.output, /pid_alive:/);

        // 5. Restart sends real signal to supervised child process
        const rst = await sendSignedOp(baseUrl, 'restart');
        assert.equal(rst.status, 200);
        assert.equal(rst.json.executionState, 'executed');
        assert.equal(rst.json.mode, 'builtin_pid_signal_restart');
      }
    );
  } finally {
    try {
      child.kill('SIGKILL');
    } catch {}
    await new Promise((resolve) => healthProbeTarget.close(resolve));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('rejects invalid HMAC signature and duplicate replay delivery ID', async () => {
  await withServer(async (baseUrl) => {
    const ts = String(Math.floor(Date.now() / 1000));
    const deliveryId = 'delivery-replay-check-1';
    const rawBody = JSON.stringify({ clientId: 42, operation: 'restart' });

    const badRes = await fetch(`${baseUrl}/hook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sidequest-Signature': 'sha256=deadbeef',
        'X-Sidequest-Timestamp': ts,
        'X-Sidequest-Delivery-Id': deliveryId,
      },
      body: rawBody,
    });
    assert.equal(badRes.status, 401);

    const validSig = computeSignature(SECRET, ts, deliveryId, rawBody);
    const firstOk = await fetch(`${baseUrl}/hook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sidequest-Signature': validSig,
        'X-Sidequest-Timestamp': ts,
        'X-Sidequest-Delivery-Id': deliveryId,
      },
      body: rawBody,
    });
    assert.equal(firstOk.status, 200);

    const replayRes = await fetch(`${baseUrl}/hook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sidequest-Signature': validSig,
        'X-Sidequest-Timestamp': ts,
        'X-Sidequest-Delivery-Id': deliveryId,
      },
      body: rawBody,
    });
    assert.equal(replayRes.status, 409);
  });
});

test('rejects expired timestamp and disallowed operation commands', async () => {
  await withServer(async (baseUrl) => {
    const staleTs = String(Math.floor(Date.now() / 1000) - 900);
    const bodyStale = JSON.stringify({ clientId: 42, operation: 'restart' });
    const sigStale = computeSignature(SECRET, staleTs, 'stale-1', bodyStale);
    const staleRes = await fetch(`${baseUrl}/hook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sidequest-Signature': sigStale,
        'X-Sidequest-Timestamp': staleTs,
        'X-Sidequest-Delivery-Id': 'stale-1',
      },
      body: bodyStale,
    });
    assert.equal(staleRes.status, 401);

    const freshTs = String(Math.floor(Date.now() / 1000));
    const bodyBadCmd = JSON.stringify({ clientId: 42, operation: 'rm_rf_root' });
    const sigBadCmd = computeSignature(SECRET, freshTs, 'bad-cmd-1', bodyBadCmd);
    const badCmdRes = await fetch(`${baseUrl}/hook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sidequest-Signature': sigBadCmd,
        'X-Sidequest-Timestamp': freshTs,
        'X-Sidequest-Delivery-Id': 'bad-cmd-1',
      },
      body: bodyBadCmd,
    });
    assert.equal(badCmdRes.status, 400);
  });
});

test('enforces allowedClientIds tenant scoping (403 on unauthorized clientId) and exposes /status', async () => {
  await withServer({ allowedClientIds: ['42'] }, async (baseUrl) => {
    const statusRes = await fetch(`${baseUrl}/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.tenantAllowlistActive, true);

    const allowed = await sendSignedOp(baseUrl, 'health_check', { clientId: 42 });
    assert.equal(allowed.status, 200);

    const forbidden = await sendSignedOp(baseUrl, 'health_check', { clientId: 999 });
    assert.equal(forbidden.status, 403);
    assert.match(forbidden.json.error, /not authorized/i);
  });
});
