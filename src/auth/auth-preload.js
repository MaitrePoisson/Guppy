// Preload of the authentication dialog: two channels only (never loaded by a web page).
const { contextBridge, ipcRenderer } = require('electron');

const info = () => ipcRenderer.invoke('auth:info'); // { site, realm, proxy, i18n }
// Same shape as the guppy:// pages' bridge, so the shared i18n script works here too (the dialog is short-lived: no live language change).
contextBridge.exposeInMainWorld('guppyInternal', { i18n: { get: () => info().then((i) => i.i18n), onChange: () => {} } });
contextBridge.exposeInMainWorld('guppyAuth', {
  info,
  answer: (credentials) => ipcRenderer.invoke('auth:answer', credentials), // { user, pass } or null (cancel)
});
