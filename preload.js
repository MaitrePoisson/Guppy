// API exposée au renderer (contextBridge) : aucun accès Node, uniquement des canaux IPC nommés.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('guppy', {
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch) => ipcRenderer.invoke('settings:set', patch),
  },
  bookmarks: {
    list: () => ipcRenderer.invoke('bookmarks:list'),
    toggle: () => ipcRenderer.invoke('bookmarks:toggle'), // page de l'onglet actif
  },
  ui: {
    popupMenu: (x, y) => ipcRenderer.invoke('menu:popup', x, y), // menu ⋮ natif
    onFocusOmnibox: (cb) => ipcRenderer.on('ui:focus-omnibox', () => cb()),
  },
  tabs: {
    list: () => ipcRenderer.invoke('tabs:list'),
    create: (url) => ipcRenderer.invoke('tabs:create', url),
    close: (id) => ipcRenderer.invoke('tabs:close', id),
    activate: (id) => ipcRenderer.invoke('tabs:activate', id),
    navigate: (id, input) => ipcRenderer.invoke('tabs:navigate', id, input),
    action: (id, name) => ipcRenderer.invoke('tabs:action', id, name), // back | forward | reload | stop | home
    // Reçoit la liste complète des états d'onglets à chaque changement ; renvoie une fonction de désabonnement.
    onUpdate: (cb) => {
      const h = (_e, tabs) => cb(tabs);
      ipcRenderer.on('tabs:update', h);
      return () => ipcRenderer.removeListener('tabs:update', h);
    },
  },
});
