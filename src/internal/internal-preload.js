// Preload for guppy:// pages: exposes nothing elsewhere (the tab session registers it for every page).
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
    // Navigates the current tab; the input is resolved and validated in main (same rule as the omnibox).
    openUrl: (url) => ipcRenderer.invoke('internal:openUrl', url),
  });
}
