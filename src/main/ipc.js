const { resolveInput } = require('./url');
const { isInternalSender } = require('./protocol');

// Seul endroit des ipcMain.handle : chaque canal valide ses arguments.
const isId = (v) => Number.isInteger(v);
const isOptString = (v) => v === undefined || v === null || typeof v === 'string';

function registerIpc(ipcMain, { settings, tabs }) {
  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:set', (_e, patch) => settings.set(patch));

  // Canaux des pages guppy:// : refusés à tout autre émetteur (le preload n'est qu'une première barrière).
  const internal = (fn) => (e, ...args) => {
    if (!isInternalSender(e)) throw new Error('émetteur non autorisé');
    return fn(e, ...args);
  };
  ipcMain.handle('internal:settings:get', internal(() => settings.get()));
  ipcMain.handle('internal:settings:set', internal((_e, patch) => settings.set(patch)));
  ipcMain.handle('internal:openUrl', internal((e, input) => {
    const url = typeof input === 'string' && input.length <= 2048 ? resolveInput(input, settings.get().searchEngine) : null;
    if (!url || !/^(https?|guppy):/i.test(url)) throw new Error('url invalide');
    const id = tabs.idOf(e.sender);
    if (id === undefined) throw new Error('onglet inconnu');
    tabs.navigate(id, url);
  }));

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
