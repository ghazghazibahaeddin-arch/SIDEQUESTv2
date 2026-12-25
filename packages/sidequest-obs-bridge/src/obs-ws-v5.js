const net = require('node:net');
const crypto = require('node:crypto');
const EventEmitter = require('node:events');

const ALLOWED_COMMAND_TYPES = new Set([
  'switch_scene',
  'set_source_visibility',
  'refresh_browser_source',
]);

/**
 * Pure Node.js RFC 6455 WebSocket + OBS WebSocket v5 (OBS Studio 28+) client.
 * Keeps connections strictly local to 127.0.0.1 / localhost by default.
 */
function computeObsAuthString(password, salt, challenge) {
  const secretHash = crypto
    .createHash('sha256')
    .update(String(password || '') + String(salt || ''), 'utf8')
    .digest('base64');
  return crypto
    .createHash('sha256')
    .update(secretHash + String(challenge || ''), 'utf8')
    .digest('base64');
}

function encodeClientFrame(opcode, payloadBuf) {
  const maskKey = crypto.randomBytes(4);
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(6);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | len;
    maskKey.copy(header, 2);
  } else if (len < 65536) {
    header = Buffer.alloc(8);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
    maskKey.copy(header, 4);
  } else {
    header = Buffer.alloc(14);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
    maskKey.copy(header, 10);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i += 1) {
    masked[i] = payloadBuf[i] ^ maskKey[i % 4];
  }
  return Buffer.concat([header, masked]);
}

function parseServerFrames(buffer) {
  const frames = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const first = buffer[offset];
    const second = buffer[offset + 1];
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let payloadLen = second & 0x7f;
    let headerLen = 2;

    if (payloadLen === 126) {
      if (offset + 4 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(offset + 2);
      headerLen = 4;
    } else if (payloadLen === 127) {
      if (offset + 10 > buffer.length) break;
      const bigLen = buffer.readBigUInt64BE(offset + 2);
      if (bigLen > BigInt(16 * 1024 * 1024)) {
        throw new Error('OBS WebSocket frame exceeds 16 MB safety limit.');
      }
      payloadLen = Number(bigLen);
      headerLen = 10;
    }

    const maskOffset = masked ? 4 : 0;
    const totalLen = headerLen + maskOffset + payloadLen;
    if (offset + totalLen > buffer.length) break;

    let payload = buffer.subarray(offset + headerLen + maskOffset, offset + totalLen);
    if (masked) {
      const maskKey = buffer.subarray(offset + headerLen, offset + headerLen + 4);
      const unmasked = Buffer.alloc(payload.length);
      for (let i = 0; i < payload.length; i += 1) {
        unmasked[i] = payload[i] ^ maskKey[i % 4];
      }
      payload = unmasked;
    }

    frames.push({ opcode, payload });
    offset += totalLen;
  }

  return { frames, remaining: buffer.subarray(offset) };
}

async function executeAllowlistedCommand(client, command, permissions = {}) {
  const cmdType = String(command?.commandType || '');
  const payload = command?.payload && typeof command.payload === 'object' ? command.payload : {};

  if (!permissions || permissions.localOptIn !== true) {
    return {
      ok: false,
      message: 'Remote OBS controls are disabled locally in SIDEQUEST OBS Bridge.',
    };
  }

  if (!ALLOWED_COMMAND_TYPES.has(cmdType)) {
    return {
      ok: false,
      message: `Command type "${cmdType}" is not on the local Bridge allowlist.`,
    };
  }

  if (cmdType === 'switch_scene') {
    if (!permissions.allowSceneSwitch) {
      return { ok: false, message: 'Scene switching permission is disabled in Creator Hub.' };
    }
    const sceneName = String(payload.sceneName || '').trim();
    if (!sceneName) {
      return { ok: false, message: 'Missing sceneName.' };
    }
    const allowedScenes = Array.isArray(permissions.allowedScenes) ? permissions.allowedScenes : [];
    if (allowedScenes.length > 0 && !allowedScenes.includes(sceneName)) {
      return { ok: false, message: `Scene "${sceneName}" is not in allowedScenes.` };
    }
    await client.setCurrentProgramScene(sceneName);
    return { ok: true, message: `Switched active OBS scene to "${sceneName}".` };
  }

  if (cmdType === 'set_source_visibility') {
    if (!permissions.allowSourceToggle) {
      return { ok: false, message: 'Source visibility toggle permission is disabled in Creator Hub.' };
    }
    const sceneName = String(payload.sceneName || '').trim();
    const sourceName = String(payload.sourceName || '').trim();
    const enabled = Boolean(payload.enabled);
    if (!sceneName || !sourceName) {
      return { ok: false, message: 'Missing sceneName or sourceName.' };
    }
    const allowedScenes = Array.isArray(permissions.allowedScenes) ? permissions.allowedScenes : [];
    if (allowedScenes.length > 0 && !allowedScenes.includes(sceneName)) {
      return { ok: false, message: `Scene "${sceneName}" is not in allowedScenes.` };
    }
    const allowedSources = Array.isArray(permissions.allowedSources) ? permissions.allowedSources : [];
    if (allowedSources.length > 0 && !allowedSources.includes(sourceName)) {
      return { ok: false, message: `Source "${sourceName}" is not in allowedSources.` };
    }

    let sceneItemId = Number(payload.sceneItemId);
    if (!Number.isFinite(sceneItemId) || sceneItemId <= 0) {
      const lookup = await client.request('GetSceneItemId', { sceneName, sourceName });
      sceneItemId = Number(lookup?.sceneItemId);
    }
    if (!Number.isFinite(sceneItemId) || sceneItemId <= 0) {
      return { ok: false, message: `Could not resolve sceneItemId for "${sourceName}".` };
    }

    await client.setSceneItemEnabled({
      sceneName,
      sceneItemId,
      sceneItemEnabled: enabled,
    });
    return { ok: true, message: `Set "${sourceName}" visibility to ${enabled ? 'visible' : 'hidden'}.` };
  }

  if (cmdType === 'refresh_browser_source') {
    if (!permissions.allowBrowserRefresh) {
      return { ok: false, message: 'Browser source refresh permission is disabled in Creator Hub.' };
    }
    const sourceName = String(payload.sourceName || '').trim();
    if (!sourceName) {
      return { ok: false, message: 'Missing sourceName for browser refresh.' };
    }
    const allowedSources = Array.isArray(permissions.allowedSources) ? permissions.allowedSources : [];
    if (allowedSources.length > 0 && !allowedSources.includes(sourceName)) {
      return { ok: false, message: `Source "${sourceName}" is not in allowedSources.` };
    }
    await client.refreshBrowserSource(sourceName);
    return { ok: true, message: `Refreshed OBS Browser Source "${sourceName}".` };
  }

  return { ok: false, message: 'Unsupported command.' };
}

class ObsWebSocketV5Client extends EventEmitter {
  constructor() {
    super();
    this.socket = null;
    this.handshakeComplete = false;
    this.identified = false;
    this.manualDisconnect = false;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.pendingRequests = new Map();
    this.recvBuffer = Buffer.alloc(0);
    this.options = { host: '127.0.0.1', port: 4455, password: '' };
    this._lastStreamSample = null;
  }

  isLocalHost(host) {
    const clean = String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
    return clean === '127.0.0.1' || clean === 'localhost' || clean === '::1';
  }

  connect({ host = '127.0.0.1', port = 4455, password = '' }) {
    if (!this.isLocalHost(host)) {
      const err = new Error('Refusing non-local OBS WebSocket host. OBS Bridge only connects locally.');
      this.emit('error', err);
      return;
    }
    const cleanHost = String(host).trim().replace(/^\[|\]$/g, '');
    this.options = { host: cleanHost, port: Number(port) || 4455, password: String(password || '') };
    this.manualDisconnect = false;
    this._lastStreamSample = null;
    this._clearReconnect();
    this._openSocket();
  }

  disconnect() {
    this.manualDisconnect = true;
    this._lastStreamSample = null;
    this._clearReconnect();
    this._rejectPending(new Error('Disconnected by user'));
    if (this.socket) {
      try {
        if (this.handshakeComplete) {
          this.socket.write(encodeClientFrame(0x8, Buffer.alloc(0)));
        }
        this.socket.destroy();
      } catch {}
      this.socket = null;
    }
    this.handshakeComplete = false;
    this.identified = false;
    this.emit('disconnected', { manual: true });
  }

  _clearReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  _rejectPending(err) {
    for (const [, pending] of this.pendingRequests) {
      clearTimeout(pending.timer);
      pending.reject(err);
    }
    this.pendingRequests.clear();
  }

  _scheduleReconnect() {
    if (this.manualDisconnect) return;
    this._clearReconnect();
    const delayMs = Math.min(30000, 2000 * Math.pow(1.6, this.reconnectAttempts));
    this.reconnectAttempts += 1;
    this.emit('reconnecting', { attempt: this.reconnectAttempts, delayMs: Math.round(delayMs) });
    this.reconnectTimer = setTimeout(() => {
      if (!this.manualDisconnect) this._openSocket();
    }, delayMs);
  }

  _openSocket() {
    if (this.socket) {
      try { this.socket.destroy(); } catch {}
    }
    this.handshakeComplete = false;
    this.identified = false;
    this.recvBuffer = Buffer.alloc(0);

    const wsKey = crypto.randomBytes(16).toString('base64');
    const socket = net.createConnection({ host: this.options.host, port: this.options.port });
    this.socket = socket;

    const expectedAccept = crypto
      .createHash('sha1')
      .update(`${wsKey}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    socket.on('connect', () => {
      if (this.socket !== socket) return;
      const hostHdr = this.options.host.includes(':') ? `[${this.options.host}]` : this.options.host;
      const req = [
        `GET / HTTP/1.1`,
        `Host: ${hostHdr}:${this.options.port}`,
        `Upgrade: websocket`,
        `Connection: Upgrade`,
        `Sec-WebSocket-Key: ${wsKey}`,
        `Sec-WebSocket-Version: 13`,
        '',
        '',
      ].join('\r\n');
      socket.write(req);
    });

    socket.on('data', (chunk) => {
      if (this.socket !== socket) return;
      this.recvBuffer = Buffer.concat([this.recvBuffer, chunk]);
      if (!this.handshakeComplete) {
        const idx = this.recvBuffer.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const headerStr = this.recvBuffer.subarray(0, idx).toString('utf8');
        this.recvBuffer = this.recvBuffer.subarray(idx + 4);
        const acceptMatch = headerStr.match(/^sec-websocket-accept:\s*(.+)$/im);
        if (
          !/^HTTP\/1\.1 101/i.test(headerStr) ||
          !acceptMatch ||
          acceptMatch[1].trim() !== expectedAccept
        ) {
          socket.destroy();
          this.emit('error', new Error('OBS WebSocket upgrade rejected or invalid Sec-WebSocket-Accept'));
          return;
        }
        this.handshakeComplete = true;
      }

      let parsed;
      try {
        parsed = parseServerFrames(this.recvBuffer);
      } catch (err) {
        socket.destroy();
        this.emit('error', err);
        return;
      }
      const { frames, remaining } = parsed;
      this.recvBuffer = remaining;
      for (const frame of frames) {
        if (frame.opcode === 0x8) {
          socket.end();
          return;
        }
        if (frame.opcode === 0x9) {
          socket.write(encodeClientFrame(0xA, frame.payload));
          continue;
        }
        if (frame.opcode === 0x1) {
          try {
            const msg = JSON.parse(frame.payload.toString('utf8'));
            this._handleObsMessage(msg);
          } catch {}
        }
      }
    });

    socket.on('error', (err) => {
      if (this.socket !== socket) return;
      this.emit('error', err);
    });

    socket.on('close', () => {
      if (this.socket !== socket) return;
      const wasIdentified = this.identified;
      this.handshakeComplete = false;
      this.identified = false;
      this._lastStreamSample = null;
      this._rejectPending(new Error('OBS WebSocket connection closed'));
      if (!this.manualDisconnect) {
        this.emit('disconnected', { manual: false, wasIdentified });
        this._scheduleReconnect();
      }
    });
  }

  _sendJson(obj) {
    if (!this.socket || !this.handshakeComplete) return;
    const buf = Buffer.from(JSON.stringify(obj), 'utf8');
    this.socket.write(encodeClientFrame(0x1, buf));
  }

  _handleObsMessage(msg) {
    const op = msg.op;
    const d = msg.d || {};

    // Op 0: Hello
    if (op === 0) {
      const identify = {
        op: 1,
        d: {
          rpcVersion: 1,
          // General (1) | Scenes (4) | Outputs (64) | SceneItems (128)
          eventSubscriptions: 1 | 4 | 64 | 128,
        },
      };
      if (d.authentication && d.authentication.challenge && d.authentication.salt) {
        identify.d.authentication = computeObsAuthString(
          this.options.password,
          d.authentication.salt,
          d.authentication.challenge
        );
      }
      this._sendJson(identify);
      return;
    }

    // Op 2: Identified
    if (op === 2) {
      this.identified = true;
      this.reconnectAttempts = 0;
      this.emit('identified', { rpcVersion: d.negotiatedRpcVersion });
      return;
    }

    // Op 5: Event
    if (op === 5) {
      this.emit('obsEvent', { eventType: d.eventType, eventData: d.eventData || {} });
      return;
    }

    // Op 7: RequestResponse
    if (op === 7) {
      const reqId = d.requestId;
      const pending = this.pendingRequests.get(reqId);
      if (!pending) return;
      this.pendingRequests.delete(reqId);
      clearTimeout(pending.timer);
      if (d.requestStatus && d.requestStatus.result) {
        pending.resolve(d.responseData || {});
      } else {
        const comment = d.requestStatus?.comment || `OBS error ${d.requestStatus?.code || 'unknown'}`;
        pending.reject(new Error(comment));
      }
    }
  }

  request(requestType, requestData = {}) {
    return new Promise((resolve, reject) => {
      if (!this.identified) {
        reject(new Error('OBS WebSocket not identified yet'));
        return;
      }
      const requestId = crypto.randomUUID();
      const timer = setTimeout(() => {
        this.pendingRequests.delete(requestId);
        reject(new Error(`OBS request ${requestType} timed out`));
      }, 5000);
      this.pendingRequests.set(requestId, { resolve, reject, timer });
      this._sendJson({
        op: 6,
        d: { requestType, requestId, requestData },
      });
    });
  }

  async setCurrentProgramScene(sceneName) {
    return this.request('SetCurrentProgramScene', { sceneName: String(sceneName || '') });
  }

  async setSceneItemEnabled({ sceneName, sceneItemId, sceneItemEnabled }) {
    return this.request('SetSceneItemEnabled', {
      sceneName: String(sceneName || ''),
      sceneItemId: Number(sceneItemId),
      sceneItemEnabled: Boolean(sceneItemEnabled),
    });
  }

  async refreshBrowserSource(inputName) {
    return this.request('PressInputPropertiesButton', {
      inputName: String(inputName || ''),
      propertyName: 'refreshnocache',
    });
  }

  async fetchSnapshot() {
    const [sceneList, streamStatus, recordStatus, stats] = await Promise.all([
      this.request('GetSceneList'),
      this.request('GetStreamStatus').catch(() => ({ outputActive: false })),
      this.request('GetRecordStatus').catch(() => ({ outputActive: false })),
      this.request('GetStats').catch(() => ({})),
    ]);

    const currentScene = String(sceneList.currentProgramSceneName || '');
    const scenes = Array.isArray(sceneList.scenes)
      ? sceneList.scenes.map((s) => String(s.sceneName || '')).filter(Boolean)
      : [];
    const isStreaming = Boolean(streamStatus.outputActive);
    const isRecording = Boolean(recordStatus.outputActive);

    let sceneItems = [];
    if (currentScene) {
      const itemResp = await this.request('GetSceneItemList', { sceneName: currentScene }).catch(() => ({
        sceneItems: [],
      }));
      if (Array.isArray(itemResp.sceneItems)) {
        sceneItems = itemResp.sceneItems
          .slice(0, 40)
          .map((item) => ({
            sceneName: currentScene,
            sceneItemId: Number(item.sceneItemId) || 0,
            sourceName: String(item.sourceName || ''),
            inputKind: item.inputKind ? String(item.inputKind) : null,
            enabled: Boolean(item.sceneItemEnabled),
          }))
          .filter((item) => item.sceneItemId > 0 && item.sourceName);
      }
    }

    const nowMs = Date.now();
    const outputBytes = Number(streamStatus.outputBytes);
    let streamBitrateKbps = 0;
    if (isStreaming && Number.isFinite(outputBytes) && outputBytes >= 0) {
      if (this._lastStreamSample && outputBytes >= this._lastStreamSample.bytes) {
        const dtMs = nowMs - this._lastStreamSample.ts;
        if (dtMs > 200) {
          streamBitrateKbps = Math.round(((outputBytes - this._lastStreamSample.bytes) * 8) / dtMs);
        }
      }
      this._lastStreamSample = { bytes: outputBytes, ts: nowMs };
    } else {
      this._lastStreamSample = null;
    }

    const streamDurationSec = isStreaming
      ? Math.max(0, Math.round(Number(streamStatus.outputDuration || 0) / 1000))
      : 0;
    const recordDurationSec = isRecording
      ? Math.max(0, Math.round(Number(recordStatus.outputDuration || 0) / 1000))
      : 0;

    const toRounded = (val, decimals = 1) => {
      const num = Number(val);
      if (!Number.isFinite(num) || num < 0) return 0;
      const factor = Math.pow(10, decimals);
      return Math.round(num * factor) / factor;
    };

    const telemetry = {
      fps: toRounded(stats.activeFps, 1),
      cpuUsage: toRounded(stats.cpuUsage, 1),
      memoryUsageMb: Math.round(Number(stats.memoryUsage || 0) || 0),
      renderSkippedFrames: Math.max(0, Math.round(Number(stats.renderSkippedFrames || 0) || 0)),
      renderTotalFrames: Math.max(0, Math.round(Number(stats.renderTotalFrames || 0) || 0)),
      outputSkippedFrames: Math.max(
        0,
        Math.round(Number(streamStatus.outputSkippedFrames ?? stats.outputSkippedFrames ?? 0) || 0)
      ),
      outputTotalFrames: Math.max(
        0,
        Math.round(Number(streamStatus.outputTotalFrames ?? stats.outputTotalFrames ?? 0) || 0)
      ),
      streamBitrateKbps: Math.max(0, streamBitrateKbps),
      streamDurationSec,
      recordDurationSec,
      sceneItems,
    };

    return {
      currentScene,
      scenes,
      isStreaming,
      isRecording,
      telemetry,
    };
  }
}

module.exports = {
  ObsWebSocketV5Client,
  ALLOWED_COMMAND_TYPES,
  executeAllowlistedCommand,
  computeObsAuthString,
  encodeClientFrame,
  parseServerFrames,
};
