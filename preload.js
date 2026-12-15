// API exposée au renderer (contextBridge) : aucun accès Node, uniquement des canaux IPC nommés.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('guppy', {
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch) => ipcRenderer.invoke('settings:set', patch),
  },
});
