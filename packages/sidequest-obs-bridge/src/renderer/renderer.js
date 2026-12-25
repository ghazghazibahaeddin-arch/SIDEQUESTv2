const sqUrlInput = document.getElementById('sq-url');
const pairingCodeInput = document.getElementById('pairing-code');
const pairStatus = document.getElementById('pair-status');
const overlayWrap = document.getElementById('overlay-wrap');
const overlayUrlInput = document.getElementById('overlay-url');
const obsHostInput = document.getElementById('obs-host');
const obsPortInput = document.getElementById('obs-port');
const obsPassInput = document.getElementById('obs-pass');
const obsStatus = document.getElementById('obs-status');
const telemetryLine = document.getElementById('telemetry-line');
const scenesList = document.getElementById('scenes-list');
const errorBanner = document.getElementById('error-banner');
const allowRemoteCheckbox = document.getElementById('allow-remote-controls');
const statFps = document.getElementById('stat-fps');
const statCpu = document.getElementById('stat-cpu');
const statBitrate = document.getElementById('stat-bitrate');
const statDropped = document.getElementById('stat-dropped');
const commandLog = document.getElementById('command-log');

function renderState(state) {
  if (!sqUrlInput.value && state.sidequestUrl) sqUrlInput.value = state.sidequestUrl;
  if (!obsHostInput.value && state.obsHost) obsHostInput.value = state.obsHost;
  if (!obsPortInput.value && state.obsPort) obsPortInput.value = String(state.obsPort);

  allowRemoteCheckbox.checked = Boolean(state.allowRemoteControls);

  if (state.paired) {
    pairStatus.textContent = 'Paired';
    pairStatus.className = 'pill ok';
  } else {
    pairStatus.textContent = 'Not paired';
    pairStatus.className = 'pill warn';
  }

  if (state.overlayUrl) {
    overlayWrap.style.display = 'block';
    overlayUrlInput.value = state.overlayUrl;
  } else {
    overlayWrap.style.display = 'none';
  }

  if (state.obsConnected) {
    obsStatus.textContent = 'OBS Connected (v5)';
    obsStatus.className = 'pill ok';
  } else {
    obsStatus.textContent = 'OBS Disconnected';
    obsStatus.className = 'pill warn';
  }

  const t = state.telemetry || {};
  telemetryLine.textContent =
    `Current Scene: ${state.currentScene || '—'} · Streaming: ${state.isStreaming ? 'LIVE' : 'No'} · Recording: ${state.isRecording ? 'REC' : 'No'}`;

  statFps.textContent = `${Number(t.fps || 0).toFixed(1)}`;
  statCpu.textContent = `${Number(t.cpuUsage || 0).toFixed(1)}%`;
  statBitrate.textContent = `${Math.round(Number(t.streamBitrateKbps || 0))} kbps`;
  statDropped.textContent = `${Number(t.outputSkippedFrames || 0) + Number(t.renderSkippedFrames || 0)}`;

  scenesList.innerHTML = '';
  (state.scenes || []).forEach((scene) => {
    const span = document.createElement('span');
    span.className = 'scene-tag' + (scene === state.currentScene ? ' active' : '');
    span.textContent = scene;
    scenesList.appendChild(span);
  });

  commandLog.textContent = state.lastCommandLog ? `Last Control Action — ${state.lastCommandLog}` : '';

  if (state.lastError) {
    errorBanner.textContent = state.lastError;
    errorBanner.style.display = 'inline-block';
  } else {
    errorBanner.style.display = 'none';
  }
}

window.sidequestBridge.getState().then(renderState);
window.sidequestBridge.onState(renderState);

allowRemoteCheckbox.addEventListener('change', async () => {
  await window.sidequestBridge.setAllowRemoteControls(allowRemoteCheckbox.checked);
});

document.getElementById('pair-btn').addEventListener('click', async () => {
  errorBanner.style.display = 'none';
  const res = await window.sidequestBridge.pair({
    sidequestUrl: sqUrlInput.value.trim(),
    pairingCode: pairingCodeInput.value.trim(),
  });
  if (!res.ok) {
    errorBanner.textContent = res.error || 'Pairing failed.';
    errorBanner.style.display = 'inline-block';
  } else {
    pairingCodeInput.value = '';
  }
});

document.getElementById('unpair-btn').addEventListener('click', async () => {
  await window.sidequestBridge.unpair();
});

document.getElementById('connect-obs-btn').addEventListener('click', async () => {
  errorBanner.style.display = 'none';
  await window.sidequestBridge.connectObs({
    host: obsHostInput.value.trim() || '127.0.0.1',
    port: Number(obsPortInput.value || 4455),
    password: obsPassInput.value,
  });
});

document.getElementById('disconnect-obs-btn').addEventListener('click', async () => {
  await window.sidequestBridge.disconnectObs();
});

document.getElementById('copy-overlay-btn').addEventListener('click', async () => {
  const ok = await window.sidequestBridge.copyOverlayUrl();
  if (ok) {
    const btn = document.getElementById('copy-overlay-btn');
    btn.textContent = 'Copied!';
    setTimeout(() => { btn.textContent = 'Copy URL'; }, 1600);
  }
});
