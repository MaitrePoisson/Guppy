const { resolveInput } = require('./url');
const { isInternalSender } = require('./protocol');

// The only place for ipcMain.handle: each channel validates its arguments.
const isId = (v) => Number.isInteger(v);
const isOptString = (v) => v === undefined || v === null || typeof v === 'string';

function registerIpc(ipcMain, { settings, tabs, bookmarks, history, shortcuts, i18n }) {
  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:set', (_e, patch) => settings.set(patch));
  ipcMain.handle('i18n:get', (_e, lang) => i18n.get(lang)); // lang validated by the service

  // guppy:// page channels: refused to any other sender (the preload is only a first barrier).
  const internal = (fn) => (e, ...args) => {
    if (!isInternalSender(e)) throw new Error('unauthorized sender');
    return fn(e, ...args);
  };
  ipcMain.handle('internal:i18n:get', internal((_e, lang) => i18n.get(lang)));
  ipcMain.handle('internal:settings:get', internal(() => settings.get()));
  ipcMain.handle('internal:settings:set', internal((_e, patch) => settings.set(patch)));
  ipcMain.handle('internal:bookmarks:list', internal(() => bookmarks.list()));
  ipcMain.handle('internal:bookmarks:remove', internal((_e, id) => {
    if (typeof id !== 'string') throw new Error('invalid id');
    const done = bookmarks.remove(id);
    tabs.refresh(); // the active tab's star follows
    return done;
  }));
  ipcMain.handle('internal:history:list', internal((_e, q) => history.list(q)));
  ipcMain.handle('internal:history:remove', internal((_e, id) => {
    if (typeof id !== 'string') throw new Error('invalid id');
    return history.remove(id);
  }));
  ipcMain.handle('internal:history:clear', internal(() => history.clear()));
  // Opens an entry by its id: the URL comes from the history on the main side (file: allowed here, not via openUrl).
  ipcMain.handle('internal:history:open', internal((e, id) => {
    const entry = typeof id === 'string' ? history.get(id) : undefined;
    const tab = tabs.idOf(e.sender);
    if (!entry || tab === undefined) throw new Error('unknown entry or tab');
    tabs.navigate(tab, entry.url);
  }));
  ipcMain.handle('internal:openUrl', internal((e, input) => {
    const url = typeof input === 'string' && input.length <= 2048 ? resolveInput(input, settings.get().searchEngine) : null;
    if (!url || !/^(https?|guppy):/i.test(url)) throw new Error('invalid url');
    const id = tabs.idOf(e.sender);
    if (id === undefined) throw new Error('unknown tab');
    tabs.navigate(id, url);
  }));

  ipcMain.handle('bookmarks:list', () => bookmarks.list());
  ipcMain.handle('bookmarks:toggle', () => tabs.toggleBookmark());

  const isCoord = (v) => Number.isInteger(v) && v >= 0 && v < 10000;
  ipcMain.handle('menu:popup', (_e, x, y) => {
    if (!isCoord(x) || !isCoord(y)) throw new Error('invalid coordinates');
    shortcuts.popup(x, y);
  });

  ipcMain.handle('tabs:list', () => tabs.list());
  ipcMain.handle('tabs:create', (_e, url) => {
    if (!isOptString(url)) throw new Error('invalid url');
    return tabs.create(url || undefined);
  });
  ipcMain.handle('tabs:close', (_e, id) => { if (!isId(id)) throw new Error('invalid id'); tabs.close(id); });
  ipcMain.handle('tabs:activate', (_e, id) => { if (!isId(id)) throw new Error('invalid id'); tabs.activate(id); });
  ipcMain.handle('tabs:navigate', (_e, id, input) => {
    if (!isId(id) || typeof input !== 'string') throw new Error('invalid arguments');
    tabs.navigate(id, input);
  });
  ipcMain.handle('tabs:action', (_e, id, name) => {
    if (!isId(id) || typeof name !== 'string') throw new Error('invalid arguments');
    tabs.action(id, name);
  });
}

module.exports = { registerIpc };
