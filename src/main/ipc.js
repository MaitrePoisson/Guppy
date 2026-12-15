// Seul endroit des ipcMain.handle : chaque canal valide ses arguments.
function registerIpc(ipcMain, { settings }) {
  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:set', (_e, patch) => settings.set(patch));
}

module.exports = { registerIpc };
