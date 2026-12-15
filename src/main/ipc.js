const { resolveInput } = require('./url');
const { isInternalSender } = require('./protocol');

// Seul endroit des ipcMain.handle : chaque canal valide ses arguments.
const isId = (v) => Number.isInteger(v);
const isOptString = (v) => v === undefined || v === null || typeof v === 'string';

function registerIpc(ipcMain, { settings, tabs, bookmarks, history }) {
  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:set', (_e, patch) => settings.set(patch));

  // Canaux des pages guppy:// : refusés à tout autre émetteur (le preload n'est qu'une première barrière).
  const internal = (fn) => (e, ...args) => {
    if (!isInternalSender(e)) throw new Error('émetteur non autorisé');
    return fn(e, ...args);
  };
  ipcMain.handle('internal:settings:get', internal(() => settings.get()));
  ipcMain.handle('internal:settings:set', internal((_e, patch) => settings.set(patch)));
  ipcMain.handle('internal:bookmarks:list', internal(() => bookmarks.list()));
  ipcMain.handle('internal:bookmarks:remove', internal((_e, id) => {
    if (typeof id !== 'string') throw new Error('id invalide');
    const done = bookmarks.remove(id);
    tabs.refresh(); // l'étoile de l'onglet actif suit
    return done;
  }));
  ipcMain.handle('internal:history:list', internal((_e, q) => history.list(q)));
  ipcMain.handle('internal:history:remove', internal((_e, id) => {
    if (typeof id !== 'string') throw new Error('id invalide');
    return history.remove(id);
  }));
  ipcMain.handle('internal:history:clear', internal(() => history.clear()));
  // Ouvre une entrée par son id : l'URL vient de l'historique côté main (file: permis ici, pas via openUrl).
  ipcMain.handle('internal:history:open', internal((e, id) => {
    const entry = typeof id === 'string' ? history.get(id) : undefined;
    const tab = tabs.idOf(e.sender);
    if (!entry || tab === undefined) throw new Error('entrée ou onglet inconnu');
    tabs.navigate(tab, entry.url);
  }));
  ipcMain.handle('internal:openUrl', internal((e, input) => {
    const url = typeof input === 'string' && input.length <= 2048 ? resolveInput(input, settings.get().searchEngine) : null;
    if (!url || !/^(https?|guppy):/i.test(url)) throw new Error('url invalide');
    const id = tabs.idOf(e.sender);
    if (id === undefined) throw new Error('onglet inconnu');
    tabs.navigate(id, url);
  }));

  ipcMain.handle('bookmarks:list', () => bookmarks.list());
  // Bascule le favori de la page de l'onglet actif (titre et URL pris côté main, jamais fournis par le renderer).
  ipcMain.handle('bookmarks:toggle', () => {
    const t = tabs.list().find((x) => x.active);
    if (!t) throw new Error('aucun onglet actif');
    const on = bookmarks.toggle(t.url, t.title);
    tabs.refresh();
    return on;
  });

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
