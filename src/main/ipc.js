const { resolveInput } = require('./url');
const { isInternalSender } = require('./protocol');

// The only place for ipcMain.handle: each channel validates its arguments.
const isId = (v) => Number.isInteger(v);
const isOptString = (v) => v === undefined || v === null || typeof v === 'string';

function registerIpc(ipcMain, { settings, windows, auth, bookmarks, bookmarksMenu, bookmarksFile, history, downloads, shortcuts, i18n, updater, moveTab }) {
  // The window context ({win, tabs}) of the sender: the UI view or one of its tab views.
  const ctxOf = (e) => {
    const ctx = windows.contextFor(e.sender);
    if (!ctx) throw new Error('unknown window');
    return ctx;
  };
  const refreshAll = () => windows.all().forEach((c) => c.tabs.refresh());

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
  const isStr = (v) => typeof v === 'string' && v.length > 0 && v.length <= 100;
  const isParent = (v) => v === null || isStr(v);
  ipcMain.handle('internal:bookmarks:tree', internal(() => bookmarks.tree()));
  ipcMain.handle('internal:bookmarks:rename', internal((_e, id, title) => {
    if (!isStr(id) || typeof title !== 'string') throw new Error('invalid arguments');
    return bookmarks.rename(id, title);
  }));
  ipcMain.handle('internal:bookmarks:addFolder', internal((_e, title, parentId = null) => {
    if (typeof title !== 'string' || !isParent(parentId)) throw new Error('invalid arguments');
    return bookmarks.addFolder(title, parentId);
  }));
  ipcMain.handle('internal:bookmarks:move', internal((_e, id, parentId, index) => {
    if (!isStr(id) || !isParent(parentId) || !Number.isInteger(index) || index < 0 || index > 5000) throw new Error('invalid arguments');
    return bookmarks.move(id, parentId, index);
  }));
  ipcMain.handle('internal:bookmarks:remove', internal((_e, id) => {
    if (typeof id !== 'string') throw new Error('invalid id');
    const done = bookmarks.remove(id);
    refreshAll(); // the active tab's star follows
    return done;
  }));
  // Dialogs and files stay on the main side: no argument, so the page can never name a path.
  ipcMain.handle('internal:bookmarks:import', internal((e) => bookmarksFile.import(ctxOf(e).win).then((r) => { if (r.status === 'ok') refreshAll(); return r; })));
  ipcMain.handle('internal:bookmarks:export', internal((e) => bookmarksFile.export(ctxOf(e).win)));
  // Downloads are named by id only; the paths stay on the main side.
  ipcMain.handle('internal:downloads:list', internal(() => downloads.list()));
  for (const action of ['pause', 'resume', 'cancel', 'open', 'showInFolder', 'remove']) {
    ipcMain.handle(`internal:downloads:${action}`, internal((_e, id) => {
      if (typeof id !== 'string' || id.length > 100) throw new Error('invalid id');
      return downloads[action](id);
    }));
  }
  ipcMain.handle('internal:downloads:clearFinished', internal(() => downloads.clearFinished()));
  ipcMain.handle('internal:history:list', internal((_e, q) => history.list(q)));
  ipcMain.handle('internal:history:remove', internal((_e, id) => {
    if (typeof id !== 'string') throw new Error('invalid id');
    return history.remove(id);
  }));
  ipcMain.handle('internal:history:clear', internal(() => history.clear()));
  // Opens an entry by its id: the URL comes from the history on the main side (file: allowed here, not via openUrl).
  ipcMain.handle('internal:history:open', internal((e, id) => {
    const entry = typeof id === 'string' ? history.get(id) : undefined;
    const { tabs } = ctxOf(e);
    const tab = tabs.idOf(e.sender);
    if (!entry || tab === undefined) throw new Error('unknown entry or tab');
    tabs.navigate(tab, entry.url);
  }));
  ipcMain.handle('internal:openUrl', internal((e, input) => {
    const url = typeof input === 'string' && input.length <= 2048 ? resolveInput(input, settings.get().searchEngine) : null;
    if (!url || !/^(https?|guppy):/i.test(url)) throw new Error('invalid url');
    const { tabs } = ctxOf(e);
    const id = tabs.idOf(e.sender);
    if (id === undefined) throw new Error('unknown tab');
    tabs.navigate(id, url);
  }));

  ipcMain.handle('bookmarks:list', () => bookmarks.list());
  ipcMain.handle('bookmarks:toggle', (e) => ctxOf(e).tabs.toggleBookmark());

  const isCoord = (v) => Number.isInteger(v) && v >= 0 && v < 10000;
  // Bookmarks bar (main window UI): the renderer names items by id, URLs and titles come from the store.
  const barItem = (id, x, y) => {
    if (!isStr(id) || !isCoord(x) || !isCoord(y)) throw new Error('invalid arguments');
  };
  ipcMain.handle('bookmarks:tree', () => bookmarks.tree());
  ipcMain.handle('bookmarks:open', (e, id) => { if (!isStr(id)) throw new Error('invalid id'); bookmarksMenu.open(ctxOf(e), id); });
  ipcMain.handle('bookmarks:folderMenu', (e, id, x, y) => { barItem(id, x, y); bookmarksMenu.folder(ctxOf(e), id, x, y); });
  ipcMain.handle('bookmarks:itemMenu', (e, id, x, y) => { barItem(id, x, y); bookmarksMenu.item(ctxOf(e), id, x, y); });
  ipcMain.handle('bookmarks:overflowMenu', (e, ids, x, y) => {
    if (!Array.isArray(ids) || ids.length > 5000 || !ids.every(isStr) || !isCoord(x) || !isCoord(y)) throw new Error('invalid arguments');
    bookmarksMenu.overflow(ctxOf(e), ids, x, y);
  });
  ipcMain.handle('menu:popup', (e, x, y) => {
    if (!isCoord(x) || !isCoord(y)) throw new Error('invalid coordinates');
    shortcuts.popup(ctxOf(e), x, y);
  });

  // Find bar overlay: only its own view may drive the search of its window.
  const findOf = (e) => {
    const { find } = ctxOf(e);
    if (!find.owns(e.sender)) throw new Error('unauthorized sender');
    return find;
  };
  ipcMain.handle('find:i18n', (e) => { findOf(e); return i18n.get(); });
  ipcMain.handle('find:search', (e, text) => { if (typeof text !== 'string') throw new Error('invalid text'); findOf(e).search(text); });
  ipcMain.handle('find:next', (e, forward) => { if (typeof forward !== 'boolean') throw new Error('invalid direction'); findOf(e).next(forward); });
  ipcMain.handle('find:matchCase', (e, on) => { if (typeof on !== 'boolean') throw new Error('invalid option'); findOf(e).setMatchCase(on); });
  ipcMain.handle('find:close', (e) => findOf(e).close());

  // HTTP authentication dialog: only the open dialog's own renderer may read its request or answer it.
  const authOnly = (fn) => (e, ...args) => {
    if (!auth.owns(e.sender)) throw new Error('unauthorized sender');
    return fn(e, ...args);
  };
  ipcMain.handle('auth:info', authOnly((e) => auth.info(e.sender)));
  ipcMain.handle('auth:answer', authOnly((e, answer) => auth.answer(e.sender, answer)));

  // Updates: only a window's own UI (never a page, a tab view or the find bar) reads the state or drives the update; no argument to validate.
  const uiOnly = (fn) => (e) => {
    if (!windows.all().some((c) => c.win.webContents === e.sender)) throw new Error('unauthorized sender');
    return fn();
  };
  ipcMain.handle('update:get', uiOnly(() => updater.getState()));
  ipcMain.handle('update:check', uiOnly(async () => { await updater.check(); return updater.getState(); }));
  ipcMain.handle('update:install', uiOnly(() => updater.installNow()));

  ipcMain.handle('window:id', (e) => ctxOf(e).win.id); // put in the drag payload so another window knows where the tab comes from
  ipcMain.handle('tabs:list', (e) => ctxOf(e).tabs.list());
  ipcMain.handle('tabs:create', (e, url) => {
    if (!isOptString(url)) throw new Error('invalid url');
    return ctxOf(e).tabs.create(url || undefined);
  });
  ipcMain.handle('tabs:close', (e, id) => { if (!isId(id)) throw new Error('invalid id'); ctxOf(e).tabs.close(id); });
  ipcMain.handle('tabs:activate', (e, id) => { if (!isId(id)) throw new Error('invalid id'); ctxOf(e).tabs.activate(id); });
  ipcMain.handle('tabs:move', (e, id, index) => {
    if (!isId(id) || !Number.isInteger(index)) throw new Error('invalid arguments');
    ctxOf(e).tabs.move(id, index);
  });
  const isScreenCoord = (v) => Number.isInteger(v) && v > -20000 && v < 20000; // multi-monitor: negative coordinates exist
  // Detach: the tab becomes the only tab of a new window at the pointer. Adopt: the tab of another window joins the sender's window.
  ipcMain.handle('tabs:detach', (e, id, x, y) => {
    if (!isId(id) || !isScreenCoord(x) || !isScreenCoord(y)) throw new Error('invalid arguments');
    const ctx = ctxOf(e);
    if (!ctx.tabs.has(id)) throw new Error(`Unknown tab: ${id}`);
    moveTab(ctx, id, { x, y });
  });
  ipcMain.handle('tabs:adopt', (e, sourceWindowId, id, index) => {
    if (!isId(sourceWindowId) || !isId(id) || (index !== undefined && !Number.isInteger(index))) throw new Error('invalid arguments');
    const dest = ctxOf(e);
    const src = windows.all().find((c) => c.win.id === sourceWindowId);
    if (!src || src === dest || !src.tabs.has(id)) throw new Error('unknown source tab');
    moveTab(src, id, dest, index);
  });
  ipcMain.handle('tabs:menu', (e, id, x, y) => {
    if (!isId(id) || !isCoord(x) || !isCoord(y)) throw new Error('invalid arguments');
    const ctx = ctxOf(e);
    if (!ctx.tabs.has(id)) throw new Error(`Unknown tab: ${id}`);
    shortcuts.popupTab(ctx, id, x, y);
  });
  ipcMain.handle('tabs:navigate', (e, id, input) => {
    if (!isId(id) || typeof input !== 'string') throw new Error('invalid arguments');
    ctxOf(e).tabs.navigate(id, input);
  });
  ipcMain.handle('tabs:action', (e, id, name) => {
    if (!isId(id) || typeof name !== 'string') throw new Error('invalid arguments');
    ctxOf(e).tabs.action(id, name);
  });
}

module.exports = { registerIpc };
