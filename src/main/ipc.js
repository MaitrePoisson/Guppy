// Seul endroit des ipcMain.handle : chaque canal valide ses arguments.
const isId = (v) => Number.isInteger(v);
const isOptString = (v) => v === undefined || v === null || typeof v === 'string';

function registerIpc(ipcMain, { settings, tabs }) {
  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:set', (_e, patch) => settings.set(patch));

  ipcMain.handle('tabs:list', () => tabs.list());
  ipcMain.handle('tabs:create', (_e, url) => {
    if (!isOptString(url)) throw new Error('url invalide');
    return tabs.create(url || undefined);
  });
  ipcMain.handle('tabs:close', (_e, id) => { if (!isId(id)) throw new Error('id invalide'); tabs.close(id); });
  ipcMain.handle('tabs:activate', (_e, id) => { if (!isId(id)) throw new Error('id invalide'); tabs.activate(id); });
  ipcMain.handle('tabs:navigate', (_e, id, input) => {
    if (!isId(id) || typeof input !== 'string') throw new Error('arguments invalides');
    tabs.navigate(id, input);
  });
  ipcMain.handle('tabs:action', (_e, id, name) => {
    if (!isId(id) || typeof name !== 'string') throw new Error('arguments invalides');
    tabs.action(id, name);
  });
}

module.exports = { registerIpc };
