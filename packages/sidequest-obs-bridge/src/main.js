const { app, BrowserWindow, ipcMain, safeStorage, clipboard, globalShortcut } = require('electron');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { ObsWebSocketV5Client, executeAllowlistedCommand } = require('./obs-ws-v5');
const { CredentialStore } = require('./credential-store');

let mainWindow = null;
let store = null;
let syncTimer = null;
let heartbeatTick = 0;
let isPushingSync = false;
const processedCommandIds = new Set();
const pendingCommandResults = new Map();
const obsClient = new ObsWebSocketV5Client();

const DEFAULT_TELEMETRY = {
  fps: 0,
  cpuUsage: 0,
  memoryUsageMb: 0,
  renderSkippedFrames: 0,
  renderTotalFrames: 0,
  outputSkippedFrames: 0,
  outputTotalFrames: 0,
  streamBitrateKbps: 0,
  streamDurationSec: 0,
  recordDurationSec: 0,
  sceneItems: [],
};

const runtimeState = {
  paired: false,
  sidequestUrl: '',
  deviceId: '',
  deviceName: os.hostname() || 'Creator PC',
  overlayUrl: '',
  obsHost: '127.0.0.1',
  obsPort: 4455,
  obsConnected: false,
  currentScene: '',
  scenes: [],
  isStreaming: false,
  isRecording: false,
  allowRemoteControls: false,
  serverPermissions: {
    allowSceneSwitch: false,
    allowSourceToggle: false,
    allowBrowserRefresh: false,
    allowedScenes: [],
    allowedSources: [],
  },
  telemetry: { ...DEFAULT_TELEMETRY },
  lastCommandLog: '',
  lastSyncAt: null,
  lastError: null,
  markerHotkey: '',
  markerStatus: 'idle', // 'idle' | 'Queued locally' | 'Syncing' | 'Saved' | 'Failed'
  markerOutboxCount: 0,
  markerRejectedCount: 0,
  lastMarkerMessage: '',
};

function validateSidequestBaseUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLoopback)) {
    return parsed.origin;
  }
  return null;
}

function emitState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('bridge:state', { ...runtimeState });
  }
}

function rememberCommandId(id) {
  if (processedCommandIds.size >= 200) {
    const first = processedCommandIds.values().next().value;
    if (first) processedCommandIds.delete(first);
  }
  processedCommandIds.add(id);
}

async function processPendingCommands(pendingCommands) {
  if (!Array.isArray(pendingCommands) || pendingCommands.length === 0) return [];
  const results = [];

  for (const cmd of pendingCommands) {
    if (!cmd || !cmd.id || processedCommandIds.has(cmd.id) || pendingCommandResults.has(cmd.id)) continue;

    if (!obsClient.identified) {
      results.push({
        commandId: cmd.id,
        status: 'failed',
        message: 'OBS Studio is not currently connected to the Bridge.',
      });
      continue;
    }

    try {
      const outcome = await executeAllowlistedCommand(obsClient, cmd, {
        localOptIn: runtimeState.allowRemoteControls,
        ...runtimeState.serverPermissions,
      });
      runtimeState.lastCommandLog = `${new Date().toLocaleTimeString()}: ${outcome.message}`;
      results.push({
        commandId: cmd.id,
        status: outcome.ok ? 'executed' : 'failed',
        message: outcome.message,
      });
    } catch (err) {
      const msg = err?.message || 'OBS rejected command.';
      runtimeState.lastCommandLog = `${new Date().toLocaleTimeString()}: ${msg}`;
      results.push({
        commandId: cmd.id,
        status: 'failed',
        message: msg,
      });
    }
  }

  emitState();
  return results;
}

const VALID_MARKER_CATEGORIES = new Set([
  'highlight',
  'funny',
  'bug',
  'question',
  'sponsor',
  'editor_note',
]);
let registeredMarkerHotkey = '';

function unregisterMarkerHotkey() {
  if (registeredMarkerHotkey) {
    try {
      globalShortcut.unregister(registeredMarkerHotkey);
    } catch {}
    registeredMarkerHotkey = '';
  }
}

function registerMarkerHotkey(accelerator) {
  unregisterMarkerHotkey();
  const clean = String(accelerator || '').trim();
  if (!clean) {
    runtimeState.markerHotkey = '';
    return { ok: true, enabled: false, hotkey: '' };
  }
  try {
    const ok = globalShortcut.register(clean, () => {
      void submitMarker({
        category: 'highlight',
        note: 'Marked via OBS Bridge hotkey',
        sceneName: runtimeState.currentScene || undefined,
      });
    });
    if (!ok) {
      runtimeState.lastMarkerMessage = `Could not register hotkey "${clean}" (already in use).`;
      emitState();
      return { ok: false, error: runtimeState.lastMarkerMessage };
    }
    registeredMarkerHotkey = clean;
    runtimeState.markerHotkey = clean;
    emitState();
    return { ok: true, enabled: true, hotkey: clean };
  } catch (err) {
    return { ok: false, error: err?.message || 'Invalid shortcut accelerator.' };
  }
}

const MAX_MARKER_OUTBOX_SIZE = 50;
const MAX_REJECTED_HISTORY = 50;
let markerOutboxChain = Promise.resolve();

function withMarkerOutboxLock(fn) {
  const run = markerOutboxChain.then(fn, fn);
  markerOutboxChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function flushMarkerOutbox() {
  return withMarkerOutboxLock(async () => {
    const creds = store.load();
    const outbox = Array.isArray(creds.markerOutbox) ? [...creds.markerOutbox] : [];
    const rejectedHistory = Array.isArray(creds.markerRejected) ? [...creds.markerRejected] : [];
    if (outbox.length === 0 || !creds.bridgeToken || !creds.sidequestUrl) {
      runtimeState.markerOutboxCount = outbox.length;
      runtimeState.markerRejectedCount = rejectedHistory.length;
      return {
        ok: true,
        sent: 0,
        queued: outbox.length,
        rejected: 0,
        remaining: outbox.length,
        rejectedItems: rejectedHistory,
        error: null,
      };
    }

    runtimeState.markerStatus = 'Syncing';
    emitState();

    const remaining = [];
    const newlyRejected = [];
    let sent = 0;
    let lastError = '';
    const endpoint = `${creds.sidequestUrl.replace(/\/+$/, '')}/api/integrations/obs/markers`;

    for (const marker of outbox) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${creds.bridgeToken}`,
          },
          body: JSON.stringify(marker),
        });
        if (res.ok) {
          sent += 1;
          continue;
        }
        if (res.status === 409) {
          const reason = 'No active OBS stream session — marker rejected by server (HTTP 409).';
          lastError = reason;
          newlyRejected.push({ ...marker, httpStatus: 409, reason, rejectedAt: new Date().toISOString() });
          continue;
        }
        if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404) {
          const reason = `Marker permanently rejected by server (HTTP ${res.status}).`;
          lastError = reason;
          newlyRejected.push({ ...marker, httpStatus: res.status, reason, rejectedAt: new Date().toISOString() });
          continue;
        }
        remaining.push(marker);
      } catch (err) {
        lastError = err?.message || 'Network error syncing marker.';
        remaining.push(marker);
      }
    }

    // Re-read latest store inside lock so concurrent edits to other keys are preserved.
    const latest = store.load();
    const combinedRejected = [...rejectedHistory, ...newlyRejected].slice(-MAX_REJECTED_HISTORY);
    store.save({ ...latest, markerOutbox: remaining, markerRejected: combinedRejected });

    runtimeState.markerOutboxCount = remaining.length;
    runtimeState.markerRejectedCount = combinedRejected.length;

    if (newlyRejected.length > 0 && sent === 0) {
      runtimeState.markerStatus = 'Failed';
      runtimeState.lastMarkerMessage = `${newlyRejected.length} marker(s) rejected: ${lastError}`;
    } else if (remaining.length > 0) {
      runtimeState.markerStatus = 'Queued locally';
      runtimeState.lastMarkerMessage = `${remaining.length} marker(s) queued locally awaiting connection${newlyRejected.length ? ` (${newlyRejected.length} rejected)` : ''}.`;
    } else if (sent > 0) {
      runtimeState.markerStatus = 'Saved';
      runtimeState.lastMarkerMessage = `Saved ${sent} marker(s) to SIDEQUEST${newlyRejected.length ? ` (${newlyRejected.length} rejected — kept in history)` : ''}.`;
    }
    emitState();

    return {
      ok: remaining.length === 0 && newlyRejected.length === 0 && !lastError,
      sent,
      queued: remaining.length,
      rejected: newlyRejected.length,
      remaining: remaining.length,
      rejectedItems: newlyRejected,
      error: lastError || null,
    };
  });
}

async function submitMarker(input = {}) {
  const category = VALID_MARKER_CATEGORIES.has(String(input.category || 'highlight'))
    ? String(input.category || 'highlight')
    : 'highlight';
  const note = String(input.note || '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 240);
  const sceneName = String(input.sceneName ?? runtimeState.currentScene ?? '').trim().slice(0, 120) || null;
  const marker = {
    idempotencyKey: `obs_${crypto.randomBytes(12).toString('base64url')}`,
    category,
    note,
    sceneName,
    capturedAt: new Date().toISOString(),
  };

  const enqueueResult = await withMarkerOutboxLock(async () => {
    const current = store.load();
    const outbox = Array.isArray(current.markerOutbox) ? [...current.markerOutbox] : [];
    // Backpressure: never silently drop queued markers via slice(-50) (Item 37).
    if (outbox.length >= MAX_MARKER_OUTBOX_SIZE) {
      const msg = `Marker outbox is full (${outbox.length}/${MAX_MARKER_OUTBOX_SIZE}). Sync or clear rejected items before adding more.`;
      runtimeState.markerStatus = 'Failed';
      runtimeState.lastMarkerMessage = msg;
      runtimeState.markerOutboxCount = outbox.length;
      emitState();
      return { ok: false, sent: 0, queued: outbox.length, rejected: 0, remaining: outbox.length, error: msg };
    }
    const nextOutbox = [...outbox, marker];
    store.save({ ...current, markerOutbox: nextOutbox });
    runtimeState.markerStatus = 'Queued locally';
    runtimeState.markerOutboxCount = nextOutbox.length;
    emitState();
    return null;
  });

  if (enqueueResult) return enqueueResult;
  return flushMarkerOutbox();
}

async function pushSyncToSidequest(commandResults = [], isFollowUpAck = false) {
  const creds = store.load();
  if (!creds.bridgeToken || !creds.sidequestUrl) return;
  if (isPushingSync && !isFollowUpAck) return;

  const outboundResults = commandResults.length > 0
    ? commandResults
    : Array.from(pendingCommandResults.values()).slice(0, 10);
  const ackedIds = outboundResults.map((r) => r && r.commandId).filter(Boolean);

  isPushingSync = true;
  try {
    const endpoint = `${creds.sidequestUrl.replace(/\/+$/, '')}/api/integrations/obs/sync`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creds.bridgeToken}`,
      },
      body: JSON.stringify({
        obsConnected: runtimeState.obsConnected,
        obsWebsocketVersion: '5.x',
        currentScene: runtimeState.currentScene,
        scenes: runtimeState.scenes,
        isStreaming: runtimeState.isStreaming,
        isRecording: runtimeState.isRecording,
        lastError: runtimeState.lastError,
        localRemoteControlsEnabled: runtimeState.allowRemoteControls,
        telemetry: runtimeState.telemetry,
        commandResults: outboundResults,
      }),
    });

    if (res.status === 401) {
      runtimeState.paired = false;
      runtimeState.lastError = 'Bridge token was revoked in SIDEQUEST Creator Hub.';
      const next = { ...creds };
      delete next.bridgeToken;
      store.save(next);
      emitState();
      return;
    }

    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      for (const id of ackedIds) {
        pendingCommandResults.delete(id);
        rememberCommandId(id);
      }
      if (json.overlayUrl) runtimeState.overlayUrl = json.overlayUrl;
      if (json.controlPermissions && typeof json.controlPermissions === 'object') {
        runtimeState.serverPermissions = {
          allowSceneSwitch: Boolean(json.controlPermissions.allowSceneSwitch),
          allowSourceToggle: Boolean(json.controlPermissions.allowSourceToggle),
          allowBrowserRefresh: Boolean(json.controlPermissions.allowBrowserRefresh),
          allowedScenes: Array.isArray(json.controlPermissions.allowedScenes)
            ? json.controlPermissions.allowedScenes
            : [],
          allowedSources: Array.isArray(json.controlPermissions.allowedSources)
            ? json.controlPermissions.allowedSources
            : [],
        };
      }
      runtimeState.lastSyncAt = new Date().toISOString();
      if (
        runtimeState.lastError &&
        (runtimeState.lastError.startsWith('Cloud sync unreachable:') ||
          runtimeState.lastError.startsWith('Cloud sync failed'))
      ) {
        runtimeState.lastError = null;
      }
      emitState();
      if (runtimeState.markerOutboxCount > 0) {
        void flushMarkerOutbox();
      }

      if (Array.isArray(json.pendingCommands) && json.pendingCommands.length > 0) {
        const execResults = await processPendingCommands(json.pendingCommands);
        if (execResults.length > 0) {
          for (const item of execResults) {
            if (item && item.commandId) {
              pendingCommandResults.set(item.commandId, item);
            }
          }
          if (obsClient.identified) {
            const snap = await obsClient.fetchSnapshot().catch(() => null);
            if (snap) {
              runtimeState.currentScene = snap.currentScene;
              runtimeState.scenes = snap.scenes;
              runtimeState.isStreaming = snap.isStreaming;
              runtimeState.isRecording = snap.isRecording;
              runtimeState.telemetry = snap.telemetry;
            }
          }
          await pushSyncToSidequest(execResults, true);
        }
      }
    } else {
      runtimeState.lastError = `Cloud sync failed (HTTP ${res.status}): ${json.error || 'Unknown error'}`;
      emitState();
    }
  } catch (err) {
    runtimeState.lastError = `Cloud sync unreachable: ${err.message}`;
    emitState();
  } finally {
    if (!isFollowUpAck) {
      isPushingSync = false;
    }
  }
}

async function refreshObsSnapshot() {
  if (!obsClient.identified) return;
  try {
    const snap = await obsClient.fetchSnapshot();
    runtimeState.obsConnected = true;
    runtimeState.currentScene = snap.currentScene;
    runtimeState.scenes = snap.scenes;
    runtimeState.isStreaming = snap.isStreaming;
    runtimeState.isRecording = snap.isRecording;
    runtimeState.telemetry = snap.telemetry || { ...DEFAULT_TELEMETRY };
    runtimeState.lastError = null;
    emitState();
    await pushSyncToSidequest();
  } catch (err) {
    runtimeState.lastError = err.message;
    emitState();
  }
}

function setupObsListeners() {
  obsClient.on('identified', async () => {
    runtimeState.obsConnected = true;
    runtimeState.lastError = null;
    await refreshObsSnapshot();
  });

  obsClient.on('obsEvent', async ({ eventType, eventData }) => {
    if (eventType === 'CurrentProgramSceneChanged') {
      runtimeState.currentScene = String(eventData.sceneName || '');
      await refreshObsSnapshot();
    } else if (eventType === 'SceneListChanged' || eventType === 'SceneItemEnableStateChanged') {
      await refreshObsSnapshot();
    } else if (eventType === 'StreamStateChanged') {
      runtimeState.isStreaming = Boolean(eventData.outputActive);
      await refreshObsSnapshot();
    } else if (eventType === 'RecordStateChanged') {
      runtimeState.isRecording = Boolean(eventData.outputActive);
      await refreshObsSnapshot();
    }
  });

  obsClient.on('reconnecting', ({ attempt, delayMs }) => {
    runtimeState.obsConnected = false;
    runtimeState.lastError = `OBS disconnected — reconnecting (#${attempt} in ${Math.round(delayMs / 1000)}s)...`;
    emitState();
  });

  obsClient.on('disconnected', async ({ manual }) => {
    runtimeState.obsConnected = false;
    runtimeState.isStreaming = false;
    runtimeState.isRecording = false;
    runtimeState.telemetry = { ...DEFAULT_TELEMETRY };
    if (manual) {
      runtimeState.lastError = null;
    }
    emitState();
    await pushSyncToSidequest();
  });

  obsClient.on('error', (err) => {
    runtimeState.obsConnected = false;
    runtimeState.lastError = err.message;
    emitState();
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 660,
    height: 820,
    backgroundColor: '#0B0F17',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.webContents.on('did-finish-load', () => {
    emitState();
  });
}

app.whenReady().then(() => {
  store = new CredentialStore(app.getPath('userData'), safeStorage);
  const saved = store.load();
  if (!saved.deviceId) {
    saved.deviceId = `obs-${crypto.randomUUID()}`;
    store.save(saved);
  }
  runtimeState.deviceId = saved.deviceId;
  runtimeState.paired = Boolean(saved.bridgeToken);
  runtimeState.allowRemoteControls = Boolean(saved.allowRemoteControls);
  if (saved.sidequestUrl) runtimeState.sidequestUrl = saved.sidequestUrl;
  if (saved.overlayUrl) runtimeState.overlayUrl = saved.overlayUrl;
  if (saved.obsHost) runtimeState.obsHost = saved.obsHost;
  if (saved.obsPort) runtimeState.obsPort = saved.obsPort;
  runtimeState.markerOutboxCount = Array.isArray(saved.markerOutbox) ? saved.markerOutbox.length : 0;
  runtimeState.markerRejectedCount = Array.isArray(saved.markerRejected) ? saved.markerRejected.length : 0;
  // Hotkey is DISABLED by default so it never conflicts with game bindings unless user explicitly enables it.
  if (saved.markerHotkeyEnabled && saved.markerHotkey) {
    registerMarkerHotkey(saved.markerHotkey);
  }

  setupObsListeners();
  createWindow();

  if (saved.obsAutoConnect && saved.obsPort) {
    obsClient.connect({
      host: saved.obsHost || '127.0.0.1',
      port: saved.obsPort || 4455,
      password: saved.obsPassword || '',
    });
  }

  syncTimer = setInterval(() => {
    heartbeatTick += 1;
    if (!runtimeState.paired) return;
    if (runtimeState.obsConnected && obsClient.identified) {
      refreshObsSnapshot();
    } else if (heartbeatTick % 6 === 0) {
      pushSyncToSidequest();
    }
  }, 5000);
});

app.on('will-quit', () => {
  unregisterMarkerHotkey();
});

app.on('before-quit', () => {
  if (syncTimer) clearInterval(syncTimer);
  unregisterMarkerHotkey();
  obsClient.disconnect();
});

ipcMain.handle('bridge:getState', () => ({ ...runtimeState }));

ipcMain.handle('bridge:setAllowRemoteControls', async (_evt, enabled) => {
  const saved = store.load();
  const nextVal = Boolean(enabled);
  store.save({ ...saved, allowRemoteControls: nextVal });
  runtimeState.allowRemoteControls = nextVal;
  emitState();
  if (runtimeState.paired) {
    await pushSyncToSidequest();
  }
  return { ok: true, allowRemoteControls: nextVal };
});

ipcMain.handle('bridge:pair', async (_evt, { sidequestUrl, pairingCode, deviceName }) => {
  const cleanUrl = validateSidequestBaseUrl(sidequestUrl);
  const code = String(pairingCode || '').trim().toUpperCase();
  if (!cleanUrl) {
    return {
      ok: false,
      error: 'SIDEQUEST URL must use https:// (or http://127.0.0.1 / localhost for local dev) without embedded credentials.',
    };
  }
  if (!code) {
    return { ok: false, error: 'SIDEQUEST URL and pairing code are required.' };
  }
  const saved = store.load();
  let res;
  try {
    res = await fetch(`${cleanUrl}/api/integrations/obs/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: code,
        deviceId: saved.deviceId || runtimeState.deviceId,
        deviceName: deviceName || runtimeState.deviceName,
        platform: process.platform,
        bridgeVersion: '1.1.0',
      }),
    });
  } catch (err) {
    return { ok: false, error: `Could not reach ${cleanUrl}: ${err.message}` };
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.bridgeToken) {
    return { ok: false, error: json.error || `Pairing failed (HTTP ${res.status})` };
  }

  store.save({
    ...saved,
    sidequestUrl: cleanUrl,
    bridgeToken: json.bridgeToken,
    overlayUrl: json.overlayUrl || '',
  });
  runtimeState.paired = true;
  runtimeState.sidequestUrl = cleanUrl;
  runtimeState.overlayUrl = json.overlayUrl || '';
  runtimeState.lastError = null;
  emitState();
  await pushSyncToSidequest();
  return { ok: true, overlayUrl: runtimeState.overlayUrl };
});

ipcMain.handle('bridge:connectObs', async (_evt, { host, port, password }) => {
  const saved = store.load();
  const cleanHost = String(host || '127.0.0.1').trim();
  const cleanPort = Number(port || 4455);
  store.save({
    ...saved,
    obsHost: cleanHost,
    obsPort: cleanPort,
    obsPassword: String(password || ''),
    obsAutoConnect: true,
  });
  runtimeState.obsHost = cleanHost;
  runtimeState.obsPort = cleanPort;
  obsClient.connect({ host: cleanHost, port: cleanPort, password: String(password || '') });
  return { ok: true };
});

ipcMain.handle('bridge:disconnectObs', async () => {
  const saved = store.load();
  store.save({ ...saved, obsAutoConnect: false });
  obsClient.disconnect();
  return { ok: true };
});

ipcMain.handle('bridge:unpair', async () => {
  const saved = store.load();
  if (saved.bridgeToken && saved.sidequestUrl) {
    await fetch(`${saved.sidequestUrl.replace(/\/+$/, '')}/api/integrations/obs/sync`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${saved.bridgeToken}` },
    }).catch(() => {});
  }
  obsClient.disconnect();
  store.save({ deviceId: saved.deviceId });
  runtimeState.paired = false;
  runtimeState.overlayUrl = '';
  runtimeState.obsConnected = false;
  runtimeState.currentScene = '';
  runtimeState.scenes = [];
  runtimeState.allowRemoteControls = false;
  runtimeState.telemetry = { ...DEFAULT_TELEMETRY };
  emitState();
  return { ok: true };
});

ipcMain.handle('bridge:copyOverlayUrl', () => {
  if (runtimeState.overlayUrl) {
    clipboard.writeText(runtimeState.overlayUrl);
    return true;
  }
  return false;
});

ipcMain.handle('bridge:submitMarker', async (_evt, payload) => submitMarker(payload || {}));

ipcMain.handle('bridge:setMarkerHotkey', async (_evt, { enabled, hotkey }) => {
  const saved = store.load();
  const useHotkey = Boolean(enabled) && String(hotkey || '').trim().length > 0;
  if (!useHotkey) {
    unregisterMarkerHotkey();
    store.save({ ...saved, markerHotkeyEnabled: false, markerHotkey: '' });
    runtimeState.markerHotkey = '';
    emitState();
    return { ok: true, enabled: false, hotkey: '' };
  }
  const result = registerMarkerHotkey(String(hotkey).trim());
  if (result.ok) {
    store.save({ ...saved, markerHotkeyEnabled: true, markerHotkey: result.hotkey });
  }
  return result;
});

ipcMain.handle('bridge:flushMarkerOutbox', async () => flushMarkerOutbox());
