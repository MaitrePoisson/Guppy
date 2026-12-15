const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const { JsonStore } = require('./src/main/store');
const { createSettings } = require('./src/main/settings');
const { registerIpc } = require('./src/main/ipc');
const { createTabManager } = require('./src/main/tabs');
const { registerSchemes, createTabSession } = require('./src/main/protocol');

registerSchemes(); // avant app.ready

function createWindow() {
  const win = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 600,
    minHeight: 400,
    backgroundColor: '#14161a',
    title: 'Guppy',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile('index.html');
  return win;
}

app.whenReady().then(() => {
  const settings = createSettings(new JsonStore(path.join(app.getPath('userData'), 'settings.json'), {}));
  const win = createWindow();
  const tabs = createTabManager(win, { settings, session: createTabSession(), onUpdate: (list) => win.webContents.send('tabs:update', list) });
  registerIpc(ipcMain, { settings, tabs });
  // Premier onglet une fois le renderer chargé (il reçoit ainsi l'événement d'état).
  win.webContents.once('did-finish-load', () => tabs.create());
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
