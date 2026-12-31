const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sidequestBridge', {
  getState: () => ipcRenderer.invoke('bridge:getState'),
  pair: (payload) => ipcRenderer.invoke('bridge:pair', payload),
  connectObs: (payload) => ipcRenderer.invoke('bridge:connectObs', payload),
  disconnectObs: () => ipcRenderer.invoke('bridge:disconnectObs'),
  setAllowRemoteControls: (enabled) => ipcRenderer.invoke('bridge:setAllowRemoteControls', Boolean(enabled)),
  unpair: () => ipcRenderer.invoke('bridge:unpair'),
  copyOverlayUrl: () => ipcRenderer.invoke('bridge:copyOverlayUrl'),
  submitMarker: (payload) => ipcRenderer.invoke('bridge:submitMarker', payload),
  setMarkerHotkey: (payload) => ipcRenderer.invoke('bridge:setMarkerHotkey', payload),
  flushMarkerOutbox: () => ipcRenderer.invoke('bridge:flushMarkerOutbox'),
  onState: (cb) => {
    const handler = (_event, state) => cb(state);
    ipcRenderer.on('bridge:state', handler);
    return () => ipcRenderer.removeListener('bridge:state', handler);
  },
});
