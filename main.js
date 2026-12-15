const { app, BrowserWindow, ipcMain, session } = require('electron');
const path = require('path');
const { JsonStore } = require('./src/main/store');
const { createSettings } = require('./src/main/settings');
const { createBookmarks } = require('./src/main/bookmarks');
const { createHistory } = require('./src/main/history');
const { createShortcuts } = require('./src/main/shortcuts');
const { registerIpc } = require('./src/main/ipc');
const { createTabManager } = require('./src/main/tabs');
const { registerSchemes, createTabSession } = require('./src/main/protocol');
const { lockUi, denyPermissions } = require('./src/main/security');
const { attachContextMenu } = require('./src/main/context-menu');

registerSchemes(); // avant app.ready

function createWindow() {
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
  attachContextMenu(win.webContents, win); // omnibox : couper/copier/coller
  win.loadFile('index.html');
  return win;
}

app.whenReady().then(() => {
  const settings = createSettings(new JsonStore(path.join(app.getPath('userData'), 'settings.json'), {}));
  const bookmarks = createBookmarks(new JsonStore(path.join(app.getPath('userData'), 'bookmarks.json'), []));
  const history = createHistory(new JsonStore(path.join(app.getPath('userData'), 'history.json'), []));
  const sessionStore = new JsonStore(path.join(app.getPath('userData'), 'session.json'), {});
  const win = createWindow();
  const tabSession = createTabSession();
  denyPermissions(tabSession);
  denyPermissions(session.defaultSession);
  const tabs = createTabManager(win, { settings, bookmarks, history, session: tabSession, onUpdate: (list) => win.webContents.send('tabs:update', list) });
  const shortcuts = createShortcuts(win, { tabs });
  registerIpc(ipcMain, { settings, tabs, bookmarks, history, shortcuts });
  // Premier onglet une fois le renderer chargé (il reçoit ainsi l'événement d'état).
  win.webContents.once('did-finish-load', () => {
    if (!(settings.get().restoreTabs && tabs.restore(sessionStore.read()))) tabs.create();
  });
  // Les vues sont encore vivantes à 'close' : on garde les onglets pour le prochain lancement (ou rien si l'option est coupée).
  win.on('close', () => sessionStore.write(settings.get().restoreTabs ? tabs.snapshot() : {}));
});

// Aucun <webview> : il contournerait les webPreferences des onglets.
app.on('web-contents-created', (_e, wc) => wc.on('will-attach-webview', (ev) => ev.preventDefault()));

// Aussi sur macOS : la fenêtre porte tout l'état (onglets, IPC), on ne la recrée pas à l'activation.
app.on('window-all-closed', () => app.quit());
