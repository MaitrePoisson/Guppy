// API exposée au renderer : vide pour l'instant (remplie par les jalons suivants).
const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('guppy', {});
