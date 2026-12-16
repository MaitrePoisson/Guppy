const { app, BrowserWindow, dialog, ipcMain, screen, session, shell, webContents } = require('electron');
const path = require('path');
const { JsonStore } = require('./src/main/store');
const { createSettings } = require('./src/main/settings');
const { createBookmarks } = require('./src/main/bookmarks');
const { createHistory } = require('./src/main/history');
const { createDownloads, resolveDir } = require('./src/main/downloads');
const { createShortcuts } = require('./src/main/shortcuts');
const { createWindows, placeWindow } = require('./src/main/windows');
const { createI18n } = require('./src/main/i18n');
const { registerIpc } = require('./src/main/ipc');
const { createTabManager, UI_HEIGHT, BOOKMARKS_BAR_HEIGHT } = require('./src/main/tabs');
const { createBookmarksMenu } = require('./src/main/bookmarks-menu');
const { createBookmarksFile } = require('./src/main/bookmarks-file');
const { createFind } = require('./src/main/find');
const { createAuth } = require('./src/main/auth');
const { registerSchemes, createTabSession } = require('./src/main/protocol');
const { lockUi, denyPermissions } = require('./src/main/security');
const { attachContextMenu } = require('./src/main/context-menu');
const { createUpdater } = require('./src/main/updater');

registerSchemes(); // before app.ready

function createWindow(t, bounds = {}) {
  const win = new BrowserWindow({
    width: 1100,
    height: 720,
    ...bounds,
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
  // A change refreshes the manager pages and the bookmarks bar of every window.
  bookmarks.onChange(() => {
    const uis = windows.all().map((c) => c.win.webContents);
    for (const w of [...uis, ...webContents.getAllWebContents().filter((w) => w.getURL().startsWith('guppy://bookmarks'))]) if (!w.isDestroyed()) w.send('bookmarks:changed');
  });
  const history = createHistory(new JsonStore(path.join(app.getPath('userData'), 'history.json'), []));
  const sessionStore = new JsonStore(path.join(app.getPath('userData'), 'session.json'), {});
  const windows = createWindows();
  // Effective language changed: every window's UI and every guppy:// tab are told, without any reload.
  // The bookmarks bar adds a row to the interface view: tab views, find bar and renderer follow.
  const applyBar = (c) => {
    const on = baseSettings.get().bookmarksBar;
    const height = UI_HEIGHT + (on ? BOOKMARKS_BAR_HEIGHT : 0);
    c.tabs.setChromeHeight(height);
    c.find.setTop(height);
    if (!c.win.isDestroyed()) c.win.webContents.send('ui:bookmarksBar', on);
  };
  const settings = {
    ...baseSettings,
    set(patch) {
      const before = i18n.current();
      const barBefore = baseSettings.get().bookmarksBar;
      const next = baseSettings.set(patch);
      if (patch.autoUpdate !== undefined) updater.refresh();
      if (next.bookmarksBar !== barBefore) { windows.all().forEach(applyBar); shortcuts.rebuild(); } // menu label Show/Hide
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
  // Updates: electron-updater is loaded lazily (never in the unit tests); the state is pushed to every window's UI.
  // Tests (never a packaged build): GUPPY_TEST_UPDATER=fake replaces electron-updater by an EventEmitter they drive (globalThis.__fakeUpdater).
  const fakeUpdater = !app.isPackaged && process.env.GUPPY_TEST_UPDATER === 'fake'
    ? Object.assign(new (require('events'))(), { installs: [], checkForUpdates: async () => {}, quitAndInstall(...a) { this.installs.push(a); } })
    : null;
  globalThis.__fakeUpdater = fakeUpdater;
  const updater = createUpdater({
    autoUpdater: fakeUpdater ?? require('electron-updater').autoUpdater,
    settings: baseSettings,
    isPackaged: app.isPackaged || !!fakeUpdater,
    env: process.env,
    notify: (state) => windows.all().forEach((c) => { if (!c.win.isDestroyed()) c.win.webContents.send('update:state', state); }),
  });
  const shortcuts = createShortcuts({ windows, t: i18n.t, settings, newWindow: () => createWindowContext(), moveTab: (...a) => moveTab(...a) });
  const bookmarksMenu = createBookmarksMenu({ bookmarks, t: i18n.t, refreshAll: () => windows.all().forEach((c) => c.tabs.refresh()) });
  const bookmarksFile = createBookmarksFile({ bookmarks, dialog, t: i18n.t });
  const tabSession = createTabSession();
  const auth = createAuth({ i18n });
  // Files go straight to the downloads folder (no dialog); each change refreshes the guppy://downloads pages.
  const downloads = createDownloads({
    store: new JsonStore(path.join(app.getPath('userData'), 'downloads.json'), []),
    getDir: () => resolveDir({ env: process.env, userData: app.getPath('userData'), fallback: app.getPath('downloads') }),
    shell,
    onChange: () => { for (const w of webContents.getAllWebContents()) if (!w.isDestroyed() && w.getURL().startsWith('guppy://downloads')) w.send('downloads:changed'); },
  });
  downloads.attach(tabSession);
  // Quit with several windows open (app.quit): the focused window's tabs are the saved session, never an empty leftover window.
  // The last window closed by hand already saved its own (window-all-closed → quit finds no window left).
  let quitting = false;
  const saveSession = (ctx) => sessionStore.write(settings.get().restoreTabs ? ctx.tabs.snapshot() : {});
  app.on('before-quit', () => {
    quitting = true;
    if (windows.count() > 0) saveSession(windows.focused(BrowserWindow.getFocusedWindow()));
    downloads.stop(); auth.forget(); updater.dispose();
  });
  denyPermissions(tabSession);
  denyPermissions(session.defaultSession);
  registerIpc(ipcMain, { settings, windows, auth, bookmarks, bookmarksMenu, bookmarksFile, history, downloads, shortcuts, i18n, updater, moveTab: (...a) => moveTab(...a) });

  // One window = one context { win, tabs }; menu, IPC and broadcasts find it through the `windows` registry.
  let firstWindow = true; // session restore and the welcome screen concern the first window only
  // `tab` (a detached tab record) and `bounds`: a window born from a moved tab shows it instead of a new home tab.
  function createWindowContext({ tab, bounds } = {}) {
    const isFirst = firstWindow;
    firstWindow = false;
    const win = createWindow(i18n.t, bounds);
    const find = createFind(win, { t: i18n.t, top: UI_HEIGHT });
    const tabs = createTabManager(win, { onActivate: find.close, settings, bookmarks, history, session: tabSession, t: i18n.t, newId: windows.newTabId, auth, onUpdate: (list) => win.webContents.send('tabs:update', list) });
    const ctx = windows.add({ win, tabs, find });
    applyBar(ctx);
    if (tab) tabs.adopt(tab);
    // First tab once the renderer has loaded (so it receives the state event).
    win.webContents.once('did-finish-load', () => {
      if (tab) return tabs.refresh(); // the renderer was not loaded yet when the tab was adopted
      const restored = isFirst && settings.get().restoreTabs && tabs.restore(sessionStore.read());
      // No language chosen yet (first launch): the welcome screen replaces the home page, or comes on top of the restored tabs.
      if (isFirst && settings.get().language === null) tabs.create('guppy://welcome');
      else if (!restored) tabs.create();
    });
    // Views are still alive at 'close': the last window to close keeps its tabs for the next launch (or nothing if the option is off).
    // shortcut: the saved session is the last window closed's alone, other windows' tabs are not kept.
    win.on('close', () => { if (!quitting && windows.count() === 1) saveSession(ctx); });
    win.on('closed', () => { windows.remove(ctx); find.close(); tabs.dispose(); });
    return ctx;
  }
  // Moves a tab (same webContents, page not reloaded) from `src` to the window `dest`, or to a new window when dest is null or a screen point {x, y}.
  // `index`: position in an existing window. The source window closes once it has no tab left.
  function moveTab(src, id, dest, index) {
    const tab = src.tabs.detach(id);
    let target = dest;
    if (dest?.tabs) dest.tabs.adopt(tab, index);
    else {
      const pt = dest ?? screen.getCursorScreenPoint();
      const work = screen.getDisplayNearestPoint(pt).workArea;
      target = createWindowContext({ tab, bounds: placeWindow(pt, work) });
      target.win.setBounds(placeWindow(pt, work, target.win.getBounds())); // the real frame size is only known once the window exists
    }
    if (src.tabs.list().length === 0) src.win.close();
    target.win.show();
    target.win.focus();
  }

  createWindowContext();
  updater.start();
});

// No <webview>: it would bypass the tabs' webPreferences.
app.on('web-contents-created', (_e, wc) => wc.on('will-attach-webview', (ev) => ev.preventDefault()));

// Also on macOS: the window holds all the state (tabs, IPC), so it is not recreated on activation.
app.on('window-all-closed', () => app.quit());
