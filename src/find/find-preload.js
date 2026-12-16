// Preload of the find bar overlay: named channels only (never loaded by a web page).
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel, cb) => ipcRenderer.on(channel, (_e, ...args) => cb(...args));

// Same shape as the guppy:// pages' bridge, so the shared i18n script (../internal/i18n.js) works here too.
contextBridge.exposeInMainWorld('guppyInternal', {
  i18n: {
    get: () => ipcRenderer.invoke('find:i18n'),
    onChange: (cb) => on('i18n:changed', cb),
  },
});
contextBridge.exposeInMainWorld('guppyFind', {
  search: (text) => ipcRenderer.invoke('find:search', text),
  matchCase: (on) => ipcRenderer.invoke('find:matchCase', on),
  next: (forward) => ipcRenderer.invoke('find:next', forward),
  close: () => ipcRenderer.invoke('find:close'),
  onResult: (cb) => on('find:result', cb), // counter text, already translated
  onOptions: (cb) => on('find:options', cb), // { matchCase } when the bar opens
  onFocus: (cb) => on('find:focus', cb), // focus and select the field
});
