const { app, BrowserWindow, ipcMain, session, webContents } = require('electron');
const path = require('path');
const { JsonStore } = require('./src/main/store');
const { createSettings } = require('./src/main/settings');
const { createBookmarks } = require('./src/main/bookmarks');
const { createHistory } = require('./src/main/history');
const { createShortcuts } = require('./src/main/shortcuts');
const { createWindows } = require('./src/main/windows');
const { createI18n } = require('./src/main/i18n');
const { registerIpc } = require('./src/main/ipc');
const { createTabManager, UI_HEIGHT } = require('./src/main/tabs');
const { createFind } = require('./src/main/find');
const { registerSchemes, createTabSession } = require('./src/main/protocol');
const { lockUi, denyPermissions } = require('./src/main/security');
const { attachContextMenu } = require('./src/main/context-menu');

registerSchemes(); // before app.ready

function createWindow(t) {
  const win = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 600,
    minHeight: 400,
    backgroundColor: '#14161a',
    title: 'Guppy',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  lockUi(win.webContents);
  attachContextMenu(win.webContents, win, { t }); // omnibox : couper/copier/coller
  win.loadFile('index.html');
  return win;
}

app.whenReady().then(() => {
  const baseSettings = createSettings(new JsonStore(path.join(app.getPath('userData'), 'settings.json'), {}));
  const i18n = createI18n({ settings: baseSettings, getLocale: () => app.getLocale() });
  const bookmarks = createBookmarks(new JsonStore(path.join(app.getPath('userData'), 'bookmarks.json'), []));
  bookmarks.onChange(() => webContents.getAllWebContents().filter((w) => !w.isDestroyed() && w.getURL().startsWith('guppy://bookmarks')).forEach((w) => w.send('bookmarks:changed')));
  const history = createHistory(new JsonStore(path.join(app.getPath('userData'), 'history.json'), []));
  const sessionStore = new JsonStore(path.join(app.getPath('userData'), 'session.json'), {});
  const windows = createWindows();
  const shortcuts = createShortcuts({ windows, t: i18n.t });
  // Effective language changed: every window's UI and every guppy:// tab are told, without any reload.
  const settings = {
    ...baseSettings,
    set(patch) {
      const before = i18n.current();
      const next = baseSettings.set(patch);
      if (i18n.current() !== before) {
        const data = i18n.get();
        const uis = windows.all().flatMap((c) => [c.win.webContents, c.find.webContents()]).filter(Boolean); // find bars too
        for (const wc of [...uis, ...webContents.getAllWebContents().filter((w) => w.getURL().startsWith('guppy://'))]) if (!wc.isDestroyed()) wc.send('i18n:changed', data);
        shortcuts.rebuild(); // menu labels
        windows.all().forEach((c) => { c.tabs.refresh(); c.find.relabel(); }); // title of empty tabs, counter text
      }
      return next;
    },
  };
  const tabSession = createTabSession();
  denyPermissions(tabSession);
  denyPermissions(session.defaultSession);
  registerIpc(ipcMain, { settings, windows, bookmarks, history, shortcuts, i18n });

  // One window = one context { win, tabs }; menu, IPC and broadcasts find it through the `windows` registry.
  function createWindowContext() {
    const win = createWindow(i18n.t);
    const find = createFind(win, { t: i18n.t, top: UI_HEIGHT });
    const tabs = createTabManager(win, { onActivate: find.close, settings, bookmarks, history, session: tabSession, t: i18n.t, newId: windows.newTabId, onUpdate: (list) => win.webContents.send('tabs:update', list) });
    const ctx = windows.add({ win, tabs, find });
    // First tab once the renderer has loaded (so it receives the state event).
    win.webContents.once('did-finish-load', () => {
      const restored = settings.get().restoreTabs && tabs.restore(sessionStore.read());
      // No language chosen yet (first launch): the welcome screen replaces the home page, or comes on top of the restored tabs.
      if (settings.get().language === null) tabs.create('guppy://welcome');
      else if (!restored) tabs.create();
    });
    // Views are still alive at 'close': the last window to close keeps its tabs for the next launch (or nothing if the option is off).
    win.on('close', () => { if (windows.count() === 1) sessionStore.write(settings.get().restoreTabs ? tabs.snapshot() : {}); });
    win.on('closed', () => windows.remove(ctx));
    return ctx;
  }
  createWindowContext();
});

// No <webview>: it would bypass the tabs' webPreferences.
app.on('web-contents-created', (_e, wc) => wc.on('will-attach-webview', (ev) => ev.preventDefault()));

// Also on macOS: the window holds all the state (tabs, IPC), so it is not recreated on activation.
app.on('window-all-closed', () => app.quit());
