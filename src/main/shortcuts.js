// Application menu (accelerators, also active when focus is in a web view) and native three-dot menu.
const { Menu } = require('electron');

function createShortcuts(win, { tabs }) {
  const activeId = () => tabs.list().find((t) => t.active)?.id;
  const onActive = (name) => () => tabs.action(activeId(), name);
  const open = (name) => () => tabs.openInternal(name);

  const items = {
    newTab: { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => tabs.create() },
    closeTab: { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => tabs.close(activeId()) },
    nextTab: { label: 'Next Tab', accelerator: 'Ctrl+Tab', click: () => tabs.cycle(1) },
    prevTab: { label: 'Previous Tab', accelerator: 'Ctrl+Shift+Tab', click: () => tabs.cycle(-1) },
    omnibox: { label: 'Address Bar', accelerator: 'CmdOrCtrl+L', click: () => { win.webContents.focus(); win.webContents.send('ui:focus-omnibox'); } },
    reopen: { label: 'Reopen Closed Tab', accelerator: 'CmdOrCtrl+Shift+T', click: () => tabs.reopen() },
    reloadF5: { label: 'Reload (F5)', accelerator: 'F5', visible: false, click: onActive('reload') },
    reloadHard: { label: 'Hard Reload', accelerator: 'CmdOrCtrl+Shift+R', click: onActive('reloadHard') },
    devtools: { label: 'Developer Tools', accelerator: 'F12', click: onActive('devtools') },
    devtoolsAlt: { label: 'Developer Tools (alt.)', accelerator: 'CmdOrCtrl+Shift+I', visible: false, click: onActive('devtools') },
    bookmarksKey: { label: 'Bookmarks (shortcut)', accelerator: 'CmdOrCtrl+Shift+O', visible: false, click: open('bookmarks') },
    reload: { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: onActive('reload') },
    back: { label: 'Back', accelerator: 'Alt+Left', click: onActive('back') },
    forward: { label: 'Forward', accelerator: 'Alt+Right', click: onActive('forward') },
    zoomIn: { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: () => tabs.zoom(1) },
    zoomInPlus: { label: 'Zoom In (+)', accelerator: 'CmdOrCtrl+Plus', visible: false, click: () => tabs.zoom(1) }, // same action, + key of the AZERTY keyboard
    zoomOut: { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => tabs.zoom(-1) },
    zoomReset: { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => tabs.zoom(0) },
    bookmark: { label: 'Add/Remove Bookmark', accelerator: 'CmdOrCtrl+D', click: () => tabs.toggleBookmark() },
    bookmarks: { label: 'Bookmarks', click: open('bookmarks') },
    history: { label: 'History', accelerator: 'CmdOrCtrl+H', click: open('history') },
    settings: { label: 'Settings', click: open('settings') },
  };

  function applicationMenu() {
    const { newTab, closeTab, nextTab, prevTab, reopen, reloadF5, reloadHard, devtools, devtoolsAlt, bookmarksKey, omnibox, reload, back, forward, bookmark, bookmarks, history, zoomIn, zoomInPlus, zoomOut, zoomReset } = items;
    return Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
      { label: 'Tabs', submenu: [newTab, closeTab, reopen, nextTab, prevTab, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ label: `Tab ${n === 9 ? 'last' : n}`, accelerator: `CmdOrCtrl+${n}`, visible: false, click: () => tabs.nth(n) }))] },
      { label: 'Navigation', submenu: [omnibox, reload, reloadF5, reloadHard, back, forward] },
      { label: 'Bookmarks', submenu: [bookmark, bookmarks, bookmarksKey, history] },
      { label: 'View', submenu: [zoomIn, zoomInPlus, zoomOut, zoomReset, devtools, devtoolsAlt] },
      { role: 'editMenu' },
    ]);
  }

  // Three-dot menu: accelerators are shown but already handled by the application menu.
  function moreMenu() {
    const shown = (k) => ({ ...items[k], registerAccelerator: false });
    return Menu.buildFromTemplate([
      shown('newTab'), { type: 'separator' },
      shown('bookmarks'), shown('history'), shown('settings'), { type: 'separator' },
      { label: 'Zoom', submenu: [
        { ...items.zoomIn, label: 'Zoom In', registerAccelerator: false },
        { ...items.zoomOut, label: 'Zoom Out', registerAccelerator: false },
        { ...items.zoomReset, registerAccelerator: false },
      ] },
    ]);
  }

  Menu.setApplicationMenu(applicationMenu());
  return { moreMenu, popup: (x, y) => moreMenu().popup({ window: win, x, y }) };
}

module.exports = { createShortcuts };
