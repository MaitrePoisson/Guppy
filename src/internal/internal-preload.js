// Preload for guppy:// pages: exposes nothing elsewhere (the tab session registers it for every page).
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'guppy:') {
  contextBridge.exposeInMainWorld('guppyInternal', {
    settings: {
      get: () => ipcRenderer.invoke('internal:settings:get'),
      set: (patch) => ipcRenderer.invoke('internal:settings:set', patch),
    },
    i18n: {
      get: (lang) => ipcRenderer.invoke('internal:i18n:get', lang),
      onChange: (cb) => {
        const h = (_e, data) => cb(data);
        ipcRenderer.on('i18n:changed', h);
        return () => ipcRenderer.removeListener('i18n:changed', h);
      },
    },
    bookmarks: {
      list: () => ipcRenderer.invoke('internal:bookmarks:list'),
      tree: () => ipcRenderer.invoke('internal:bookmarks:tree'),
      addFolder: (title, parentId) => ipcRenderer.invoke('internal:bookmarks:addFolder', title, parentId ?? null),
      rename: (id, title) => ipcRenderer.invoke('internal:bookmarks:rename', id, title),
      move: (id, parentId, index) => ipcRenderer.invoke('internal:bookmarks:move', id, parentId ?? null, index),
      remove: (id) => ipcRenderer.invoke('internal:bookmarks:remove', id),
      import: () => ipcRenderer.invoke('internal:bookmarks:import'),
      export: () => ipcRenderer.invoke('internal:bookmarks:export'),
      onChange: (cb) => { ipcRenderer.on('bookmarks:changed', () => cb()); },
    },
    history: {
      list: (q) => ipcRenderer.invoke('internal:history:list', q),
      remove: (id) => ipcRenderer.invoke('internal:history:remove', id),
      clear: () => ipcRenderer.invoke('internal:history:clear'),
      open: (id) => ipcRenderer.invoke('internal:history:open', id),
      onChange: (cb) => { ipcRenderer.on('history:changed', () => cb()); },
    },
    downloads: {
      list: () => ipcRenderer.invoke('internal:downloads:list'),
      ...Object.fromEntries(['pause', 'resume', 'cancel', 'open', 'showInFolder', 'remove'].map((a) => [a, (id) => ipcRenderer.invoke(`internal:downloads:${a}`, id)])),
      clearFinished: () => ipcRenderer.invoke('internal:downloads:clearFinished'),
      onChange: (cb) => { ipcRenderer.on('downloads:changed', () => cb()); },
    },
    // Navigates the current tab; the input is resolved and validated in main (same rule as the omnibox).
    openUrl: (url) => ipcRenderer.invoke('internal:openUrl', url),
  });
}
