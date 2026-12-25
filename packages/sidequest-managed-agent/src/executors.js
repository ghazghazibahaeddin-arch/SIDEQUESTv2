const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanPath = String(entry.path || '').replace(/^\/+/, '').replace(/\\/g, '/');
    const nameBuf = Buffer.from(cleanPath, 'utf8');
    const dataBuf = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(String(entry.content || ''), 'utf8');
    const crc = crc32(dataBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function resolveConfinedPath(rootDir, ...segments) {
  const base = path.resolve(rootDir);
  const candidate = path.resolve(base, ...segments);
  if (candidate !== base && !candidate.startsWith(base + path.sep)) {
    throw new Error('Path traversal outside configured SQ_WORKSPACE_ROOT rejected.');
  }
  return candidate;
}

function writeFileAtomic(targetPath, contents) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, contents, { mode: 0o644 });
  fs.renameSync(tmpPath, targetPath);
}

function swapSymlinkAtomic(targetDir, linkPath) {
  const tmpLink = `${linkPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.rmSync(tmpLink, { force: true });
  } catch {}
  fs.symlinkSync(targetDir, tmpLink, 'dir');
  fs.renameSync(tmpLink, linkPath);
}

function runAllowlistedScriptHook(operation, payload, hookPath, workspaceRoot) {
  const resolved = path.resolve(hookPath);
  if (!fs.existsSync(resolved)) {
    return Promise.reject(new Error(`Configured hook executable does not exist: ${path.basename(resolved)}`));
  }
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    execFile(
      resolved,
      [],
      {
        timeout: 15000,
        env: {
          PATH: process.env.PATH || '',
          SQ_OP_NAME: operation,
          SQ_OP_CLIENT_ID: String(payload.clientId ?? ''),
          SQ_OP_CLIENT_NAME: String(payload.clientName || '').slice(0, 80),
          SQ_OP_SERVER_ID: String(payload.serverId ?? ''),
          SQ_WORKSPACE_ROOT: workspaceRoot || '',
        },
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr ? stderr.slice(0, 240) : err.message));
          return;
        }
        resolve({
          executionState: 'executed',
          executed: true,
          mode: 'hook_executed',
          operation,
          durationMs: Date.now() - startedAt,
          output: String(stdout || '').trim().slice(0, 300) || `Executed ${path.basename(resolved)}`,
          artifacts: [],
          recordedAt: new Date().toISOString(),
        });
      }
    );
  });
}

function dryRunResult(operation, payload, reason) {
  return {
    executionState: 'accepted_dry_run',
    executed: false,
    mode: 'dry_run_acknowledged',
    operation,
    durationMs: 0,
    clientId: payload.clientId ?? null,
    clientName: String(payload.clientName || ''),
    serverId: payload.serverId ?? null,
    output: reason,
    artifacts: [],
    recordedAt: new Date().toISOString(),
  };
}

async function executeHealthCheck(payload, config) {
  const startedAt = Date.now();
  const checks = [];
  let hasTarget = false;

  if (config.healthCheckUrl) {
    hasTarget = true;
    const parsed = new URL(config.healthCheckUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('SQ_HEALTHCHECK_URL must use http:// or https://.');
    }
    const res = await fetch(parsed.toString(), {
      method: 'GET',
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      throw new Error(`Health probe ${parsed.hostname} returned HTTP ${res.status}`);
    }
    checks.push(`http_probe:${res.status}`);
  }

  if (config.pidFile && fs.existsSync(config.pidFile)) {
    hasTarget = true;
    const rawPid = fs.readFileSync(config.pidFile, 'utf8').trim();
    const pid = Number(rawPid);
    if (!Number.isInteger(pid) || pid <= 0) {
      throw new Error('SQ_PID_FILE does not contain a valid positive PID.');
    }
    try {
      process.kill(pid, 0);
      checks.push(`pid_alive:${pid}`);
    } catch {
      throw new Error(`FXServer process PID ${pid} is not running.`);
    }
  }

  if (config.workspaceRoot && fs.existsSync(config.workspaceRoot)) {
    hasTarget = true;
    const currentLink = resolveConfinedPath(config.workspaceRoot, 'current');
    if (fs.existsSync(currentLink)) {
      checks.push('current_release:present');
    } else {
      checks.push('workspace_root:present');
    }
  }

  const hostTelemetry = {
    uptimeSec: Math.round(os.uptime()),
    freeMemMb: Math.round(os.freemem() / (1024 * 1024)),
    totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
  };

  if (!hasTarget) {
    return {
      ...dryRunResult(
        'health_check',
        payload,
        `Accepted without runtime target (host free RAM ${hostTelemetry.freeMemMb}/${hostTelemetry.totalMemMb} MB). Set SQ_HEALTHCHECK_URL, SQ_PID_FILE, or SQ_WORKSPACE_ROOT for live probing.`
      ),
      hostTelemetry,
    };
  }

  return {
    executionState: 'executed',
    executed: true,
    mode: 'builtin_health_probe',
    operation: 'health_check',
    durationMs: Date.now() - startedAt,
    output: `Live probe passed (${checks.join(', ')}) · host free RAM ${hostTelemetry.freeMemMb}/${hostTelemetry.totalMemMb} MB`,
    hostTelemetry,
    artifacts: [],
    recordedAt: new Date().toISOString(),
  };
}

function collectBackupEntries(sourceDir, skipNames, maxFiles = 500, maxBytes = 50 * 1024 * 1024) {
  const entries = [];
  let totalBytes = 0;

  const walk = (dir, relBase) => {
    const items = fs.readdirSync(dir, { withFileTypes: true });
    for (const item of items) {
      if (skipNames.has(item.name) || item.name === '.git' || item.name === 'node_modules') continue;
      const fullPath = path.join(dir, item.name);
      const rel = relBase ? `${relBase}/${item.name}` : item.name;
      if (item.isSymbolicLink()) continue;
      if (item.isDirectory()) {
        walk(fullPath, rel);
      } else if (item.isFile()) {
        if (entries.length >= maxFiles) {
          throw new Error(`Backup source exceeds ${maxFiles} file safety cap.`);
        }
        const buf = fs.readFileSync(fullPath);
        totalBytes += buf.length;
        if (totalBytes > maxBytes) {
          throw new Error('Backup source exceeds 50 MB built-in ZIP threshold; configure SQ_CMD_BACKUP for large backups.');
        }
        entries.push({ path: rel, content: buf });
      }
    }
  };

  walk(sourceDir, '');
  return entries;
}

function executeBackup(payload, config) {
  const startedAt = Date.now();
  const sourceDir = config.backupSourceDir
    ? path.resolve(config.backupSourceDir)
    : config.workspaceRoot
    ? resolveConfinedPath(config.workspaceRoot, 'server-data')
    : '';
  const destDir = config.backupDestDir
    ? path.resolve(config.backupDestDir)
    : config.workspaceRoot
    ? resolveConfinedPath(config.workspaceRoot, 'backups')
    : '';

  if (!sourceDir || !destDir) {
    return dryRunResult(
      'backup',
      payload,
      'Accepted dry-run: configure SQ_WORKSPACE_ROOT (with server-data/) or SQ_CMD_BACKUP to create real backup archives.'
    );
  }
  if (!fs.existsSync(sourceDir)) {
    throw new Error(`Backup source directory not found: ${sourceDir}`);
  }

  fs.mkdirSync(destDir, { recursive: true });
  const skipNames = new Set(['backups', path.basename(destDir)]);
  const entries = collectBackupEntries(sourceDir, skipNames);
  const zipBuffer = buildZipBuffer(entries);
  const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');

  const safeClient = String(payload.clientId ?? 'host').replace(/[^a-zA-Z0-9_-]/g, '');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `backup-${safeClient}-${stamp}.zip`;
  const archivePath = resolveConfinedPath(destDir, fileName);
  const checksumPath = resolveConfinedPath(destDir, `${fileName}.sha256`);

  fs.writeFileSync(archivePath, zipBuffer, { mode: 0o600 });
  writeFileAtomic(checksumPath, `${sha256}  ${fileName}\n`);

  return {
    executionState: 'executed',
    executed: true,
    mode: 'builtin_backup_archive',
    operation: 'backup',
    durationMs: Date.now() - startedAt,
    output: `Created ${fileName} (${entries.length} files, ${zipBuffer.length} bytes, SHA-256 ${sha256.slice(0, 12)}…)`,
    artifacts: [
      {
        fileName,
        sha256,
        sizeBytes: zipBuffer.length,
        entryCount: entries.length,
      },
    ],
    recordedAt: new Date().toISOString(),
  };
}

function readDeployState(statePath) {
  if (!fs.existsSync(statePath)) {
    return { currentRevision: null, previousRevision: null, history: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    return {
      currentRevision: parsed.currentRevision || null,
      previousRevision: parsed.previousRevision || null,
      history: Array.isArray(parsed.history) ? parsed.history : [],
    };
  } catch {
    return { currentRevision: null, previousRevision: null, history: [] };
  }
}

function listAvailableRevisions(releasesDir) {
  if (!fs.existsSync(releasesDir)) return [];
  return fs
    .readdirSync(releasesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^[a-zA-Z0-9._-]+$/.test(d.name))
    .map((d) => d.name)
    .sort();
}

function executeDeploy(payload, config) {
  const startedAt = Date.now();
  if (!config.workspaceRoot) {
    return dryRunResult(
      'deploy',
      payload,
      'Accepted dry-run: configure SQ_WORKSPACE_ROOT or SQ_CMD_DEPLOY to switch live releases.'
    );
  }
  const releasesDir = resolveConfinedPath(config.workspaceRoot, 'releases');
  const currentLink = resolveConfinedPath(config.workspaceRoot, 'current');
  const statePath = resolveConfinedPath(config.workspaceRoot, 'deploy-state.json');

  const revisions = listAvailableRevisions(releasesDir);
  if (revisions.length === 0) {
    throw new Error('No release directories found under SQ_WORKSPACE_ROOT/releases/.');
  }

  let targetRevision = String(payload.releaseTag || payload.targetRevision || '').trim();
  if (targetRevision) {
    if (!/^[a-zA-Z0-9._-]+$/.test(targetRevision)) {
      throw new Error('Invalid target release revision name.');
    }
    if (!revisions.includes(targetRevision)) {
      throw new Error(`Target release "${targetRevision}" does not exist under releases/.`);
    }
  } else {
    targetRevision = revisions[revisions.length - 1];
  }

  const targetDir = resolveConfinedPath(releasesDir, targetRevision);
  const state = readDeployState(statePath);
  const previousRevision =
    state.currentRevision && state.currentRevision !== targetRevision
      ? state.currentRevision
      : state.previousRevision;

  swapSymlinkAtomic(targetDir, currentLink);
  const nextState = {
    currentRevision: targetRevision,
    previousRevision,
    updatedAt: new Date().toISOString(),
    history: [
      { action: 'deploy', revision: targetRevision, at: new Date().toISOString() },
      ...state.history.slice(0, 19),
    ],
  };
  writeFileAtomic(statePath, JSON.stringify(nextState, null, 2));

  return {
    executionState: 'executed',
    executed: true,
    mode: 'builtin_symlink_deploy',
    operation: 'deploy',
    durationMs: Date.now() - startedAt,
    output: `Deployed revision "${targetRevision}" (previous: ${previousRevision || 'none'})`,
    artifacts: [{ currentRevision: targetRevision, previousRevision }],
    recordedAt: nextState.updatedAt,
  };
}

function executeRollback(payload, config) {
  const startedAt = Date.now();
  if (!config.workspaceRoot) {
    return dryRunResult(
      'rollback',
      payload,
      'Accepted dry-run: configure SQ_WORKSPACE_ROOT or SQ_CMD_ROLLBACK to execute live release rollbacks.'
    );
  }
  const releasesDir = resolveConfinedPath(config.workspaceRoot, 'releases');
  const currentLink = resolveConfinedPath(config.workspaceRoot, 'current');
  const statePath = resolveConfinedPath(config.workspaceRoot, 'deploy-state.json');

  const state = readDeployState(statePath);
  let targetRevision = String(payload.targetRevision || state.previousRevision || '').trim();
  if (!targetRevision) {
    const revisions = listAvailableRevisions(releasesDir).filter((r) => r !== state.currentRevision);
    targetRevision = revisions[revisions.length - 1] || '';
  }
  if (!targetRevision || !/^[a-zA-Z0-9._-]+$/.test(targetRevision)) {
    throw new Error('No prior release revision available to roll back to.');
  }

  const targetDir = resolveConfinedPath(releasesDir, targetRevision);
  if (!fs.existsSync(targetDir)) {
    throw new Error(`Rollback target "${targetRevision}" is missing from releases/.`);
  }

  swapSymlinkAtomic(targetDir, currentLink);
  const prevCurrent = state.currentRevision;
  const nextState = {
    currentRevision: targetRevision,
    previousRevision: prevCurrent && prevCurrent !== targetRevision ? prevCurrent : null,
    updatedAt: new Date().toISOString(),
    history: [
      { action: 'rollback', revision: targetRevision, from: prevCurrent, at: new Date().toISOString() },
      ...state.history.slice(0, 19),
    ],
  };
  writeFileAtomic(statePath, JSON.stringify(nextState, null, 2));

  return {
    executionState: 'executed',
    executed: true,
    mode: 'builtin_symlink_rollback',
    operation: 'rollback',
    durationMs: Date.now() - startedAt,
    output: `Rolled back active release from "${prevCurrent || 'unknown'}" to "${targetRevision}"`,
    artifacts: [{ currentRevision: targetRevision, rolledBackFrom: prevCurrent }],
    recordedAt: nextState.updatedAt,
  };
}

function executeMaintenanceNotice(payload, config) {
  const startedAt = Date.now();
  if (!config.workspaceRoot) {
    return dryRunResult(
      'maintenance_notice',
      payload,
      'Accepted dry-run: configure SQ_WORKSPACE_ROOT or SQ_CMD_MAINTENANCE to publish host maintenance state.'
    );
  }
  const maintPath = resolveConfinedPath(config.workspaceRoot, 'maintenance.json');
  const record = {
    active: payload.active !== false,
    clientId: payload.clientId ?? null,
    clientName: String(payload.clientName || '').slice(0, 80),
    message: String(payload.message || 'Scheduled host maintenance window active.').slice(0, 280),
    triggeredBy: String(payload.triggeredBy || 'operator').slice(0, 64),
    updatedAt: new Date().toISOString(),
  };
  writeFileAtomic(maintPath, JSON.stringify(record, null, 2));

  return {
    executionState: 'executed',
    executed: true,
    mode: 'builtin_maintenance_banner',
    operation: 'maintenance_notice',
    durationMs: Date.now() - startedAt,
    output: `Published maintenance.json (${record.active ? 'active' : 'cleared'}): ${record.message}`,
    artifacts: [{ fileName: 'maintenance.json', active: record.active }],
    recordedAt: record.updatedAt,
  };
}

function executeRestart(payload, config) {
  const startedAt = Date.now();
  const allowedSignals = new Set(['SIGTERM', 'SIGHUP', 'SIGUSR1', 'SIGUSR2']);
  if (config.pidFile && config.pidSignalMode && allowedSignals.has(config.pidSignalMode)) {
    if (!fs.existsSync(config.pidFile)) {
      throw new Error(`Configured SQ_PID_FILE does not exist: ${config.pidFile}`);
    }
    const pid = Number(fs.readFileSync(config.pidFile, 'utf8').trim());
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) {
      throw new Error('SQ_PID_FILE does not contain a valid target worker PID.');
    }
    process.kill(pid, config.pidSignalMode);
    return {
      executionState: 'executed',
      executed: true,
      mode: 'builtin_pid_signal_restart',
      operation: 'restart',
      durationMs: Date.now() - startedAt,
      output: `Sent ${config.pidSignalMode} to supervised process PID ${pid}`,
      artifacts: [{ pid, signal: config.pidSignalMode }],
      recordedAt: new Date().toISOString(),
    };
  }

  return dryRunResult(
    'restart',
    payload,
    'Accepted dry-run: configure SQ_CMD_RESTART (or SQ_PID_FILE + SQ_PID_SIGNAL_MODE) to restart a live host process.'
  );
}

async function runManagedOperation(operation, payload, options = {}) {
  const hookMap = options.hookMap || {};
  const config = {
    workspaceRoot: options.workspaceRoot !== undefined ? options.workspaceRoot : process.env.SQ_WORKSPACE_ROOT || '',
    healthCheckUrl: options.healthCheckUrl !== undefined ? options.healthCheckUrl : process.env.SQ_HEALTHCHECK_URL || '',
    pidFile: options.pidFile !== undefined ? options.pidFile : process.env.SQ_PID_FILE || '',
    pidSignalMode: options.pidSignalMode !== undefined ? options.pidSignalMode : process.env.SQ_PID_SIGNAL_MODE || '',
    backupSourceDir: options.backupSourceDir !== undefined ? options.backupSourceDir : process.env.SQ_BACKUP_SOURCE_DIR || '',
    backupDestDir: options.backupDestDir !== undefined ? options.backupDestDir : process.env.SQ_BACKUP_DEST_DIR || '',
  };

  if (hookMap[operation]) {
    return runAllowlistedScriptHook(operation, payload, hookMap[operation], config.workspaceRoot);
  }

  switch (operation) {
    case 'health_check':
      return executeHealthCheck(payload, config);
    case 'backup':
      return executeBackup(payload, config);
    case 'deploy':
      return executeDeploy(payload, config);
    case 'rollback':
      return executeRollback(payload, config);
    case 'maintenance_notice':
      return executeMaintenanceNotice(payload, config);
    case 'restart':
      return executeRestart(payload, config);
    default:
      throw new Error(`Unsupported operation: ${operation}`);
  }
}

module.exports = {
  runManagedOperation,
  resolveConfinedPath,
  buildZipBuffer,
};
