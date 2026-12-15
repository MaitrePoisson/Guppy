// Preload des pages guppy:// : n'expose rien ailleurs (la session des onglets l'enregistre pour toutes les pages).
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'guppy:') {
  contextBridge.exposeInMainWorld('guppyInternal', {
    settings: {
      get: () => ipcRenderer.invoke('internal:settings:get'),
      set: (patch) => ipcRenderer.invoke('internal:settings:set', patch),
    },
    bookmarks: {
      list: () => ipcRenderer.invoke('internal:bookmarks:list'),
      remove: (id) => ipcRenderer.invoke('internal:bookmarks:remove', id),
    },
    history: {
      list: (q) => ipcRenderer.invoke('internal:history:list', q),
      remove: (id) => ipcRenderer.invoke('internal:history:remove', id),
      clear: () => ipcRenderer.invoke('internal:history:clear'),
      open: (id) => ipcRenderer.invoke('internal:history:open', id),
    },
    // Navigue dans l'onglet courant ; la saisie est résolue et validée côté main (même règle que l'omnibox).
    openUrl: (url) => ipcRenderer.invoke('internal:openUrl', url),
  });
}
