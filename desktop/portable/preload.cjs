const { contextBridge, ipcRenderer } = require('electron');

// Sandboxed preload: no generic IPC, paths, event objects or Node APIs cross over.
let receive;
const host = {
  listen(callback) {
    if (receive || typeof callback !== 'function') return;
    receive = callback;
    ipcRenderer.on('twin:event', (_event, action, payload) => receive(action, payload));
  },
  postMessage(message) {
    const { action, focus, changes, selected, source } = message ?? {};
    switch (action) {
      case 'ready': case 'open': case 'csv': case 'dirty':
        ipcRenderer.send('twin:request', { action });
        break;
      case 'layer':
        ipcRenderer.send('twin:request', { action, focus });
        break;
      case 'save':
        ipcRenderer.send('twin:request', { action, changes, selected, source });
        break;
      default:
        receive?.('error', `此版本暂不支持该操作：${String(action).slice(0, 64)}`);
    }
  }
};
contextBridge.exposeInMainWorld('webkit', { messageHandlers: { host } });
