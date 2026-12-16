// Application menu (accelerators, also active when focus is in a web view) and native three-dot menu.
const { Menu, BrowserWindow } = require('electron');

// One menu for every window: each action runs on the window that has the focus.
function createShortcuts({ windows, t, settings, newWindow, moveTab }) {
  const ctx = () => windows.focused(BrowserWindow.getFocusedWindow());
  const activeId = () => ctx().tabs.list().find((t) => t.active)?.id;
  const onActive = (name) => () => ctx().tabs.action(activeId(), name);
  const shiftTab = (d) => { const list = ctx().tabs.list(); const i = list.findIndex((t) => t.active); if (i >= 0) ctx().tabs.move(list[i].id, i + d); };
  const open = (name) => () => ctx().tabs.openInternal(name);

  // Definitions: `label` is a translation key, resolved at each menu build (the language can change).
  const defs = {
    newTab: { label: 'menu.newTab', accelerator: 'CmdOrCtrl+T', click: () => ctx().tabs.create() },
    newWindow: { label: 'menu.newWindow', accelerator: 'CmdOrCtrl+N', click: () => newWindow() },
    closeTab: { label: 'menu.closeTab', accelerator: 'CmdOrCtrl+W', click: () => ctx().tabs.close(activeId()) },
    nextTab: { label: 'menu.nextTab', accelerator: 'Ctrl+Tab', click: () => ctx().tabs.cycle(1) },
    prevTab: { label: 'menu.prevTab', accelerator: 'Ctrl+Shift+Tab', click: () => ctx().tabs.cycle(-1) },
    moveTabLeft: { label: 'menu.moveTabLeft', accelerator: 'CmdOrCtrl+Shift+PageUp', click: () => shiftTab(-1) },
    moveTabRight: { label: 'menu.moveTabRight', accelerator: 'CmdOrCtrl+Shift+PageDown', click: () => shiftTab(1) },
    omnibox: { label: 'menu.omnibox', accelerator: 'CmdOrCtrl+L', click: () => { const { win } = ctx(); win.webContents.focus(); win.webContents.send('ui:focus-omnibox'); } },
    reopen: { label: 'menu.reopen', accelerator: 'CmdOrCtrl+Shift+T', click: () => ctx().tabs.reopen() },
    reloadF5: { label: 'menu.reloadF5', accelerator: 'F5', visible: false, click: onActive('reload') },
    reloadHard: { label: 'menu.reloadHard', accelerator: 'CmdOrCtrl+Shift+R', click: onActive('reloadHard') },
    devtools: { label: 'menu.devtools', accelerator: 'F12', click: onActive('devtools') },
    devtoolsAlt: { label: 'menu.devtoolsAlt', accelerator: 'CmdOrCtrl+Shift+I', visible: false, click: onActive('devtools') },
    bookmarksKey: { label: 'menu.bookmarksKey', accelerator: 'CmdOrCtrl+Shift+O', visible: false, click: open('bookmarks') },
    reload: { label: 'toolbar.reload', accelerator: 'CmdOrCtrl+R', click: onActive('reload') },
    back: { label: 'toolbar.back', accelerator: 'Alt+Left', click: onActive('back') },
    forward: { label: 'toolbar.forward', accelerator: 'Alt+Right', click: onActive('forward') },
    zoomIn: { label: 'menu.zoomIn', accelerator: 'CmdOrCtrl+=', click: () => ctx().tabs.zoom(1) },
    zoomInPlus: { label: 'menu.zoomInPlus', accelerator: 'CmdOrCtrl+Plus', visible: false, click: () => ctx().tabs.zoom(1) }, // same action, + key of the AZERTY keyboard
    zoomOut: { label: 'menu.zoomOut', accelerator: 'CmdOrCtrl+-', click: () => ctx().tabs.zoom(-1) },
    zoomReset: { label: 'menu.zoomReset', accelerator: 'CmdOrCtrl+0', click: () => ctx().tabs.zoom(0) },
    bookmark: { label: 'menu.bookmark', accelerator: 'CmdOrCtrl+D', click: () => ctx().tabs.toggleBookmark() },
    bookmarks: { label: 'menu.bookmarks', click: open('bookmarks') },
    history: { label: 'menu.history', accelerator: 'CmdOrCtrl+H', click: open('history') },
    downloads: { label: 'menu.downloads', accelerator: 'CmdOrCtrl+J', click: open('downloads') },
    settings: { label: 'menu.settings', click: open('settings') },
    bookmarksBar: { label: 'menu.bookmarksBarShow', accelerator: 'CmdOrCtrl+Shift+B', click: () => settings.set({ bookmarksBar: !settings.get().bookmarksBar }) }, // label follows the state (see resolved)
    find: { label: 'menu.find', accelerator: 'CmdOrCtrl+F', click: () => { const c = ctx(); const wc = c.tabs.activeWebContents(); if (wc) c.find.open(wc); } },
  };
  const resolved = () => Object.fromEntries(Object.entries(defs).map(([k, d]) => [k, { ...d, label: t(k === 'bookmarksBar' && settings.get().bookmarksBar ? 'menu.bookmarksBarHide' : d.label) }]));

  function applicationMenu() {
    const items = resolved();
    const { newTab, newWindow, closeTab, nextTab, prevTab, moveTabLeft, moveTabRight, reopen, reloadF5, reloadHard, devtools, devtoolsAlt, bookmarksKey, omnibox, reload, back, forward, bookmark, bookmarks, history, downloads, zoomIn, zoomInPlus, zoomOut, zoomReset, find, bookmarksBar } = items;
    return Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
      { label: t('menu.tabs'), submenu: [newTab, newWindow, closeTab, reopen, nextTab, prevTab, moveTabLeft, moveTabRight, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ label: n === 9 ? t('tabs.last') : t('tabs.n', { n }), accelerator: `CmdOrCtrl+${n}`, visible: false, click: () => ctx().tabs.nth(n) }))] },
      { label: t('menu.navigation'), submenu: [omnibox, reload, reloadF5, reloadHard, back, forward] },
      { label: t('menu.bookmarks'), submenu: [bookmark, bookmarks, bookmarksKey, bookmarksBar, history, downloads] },
      { label: t('menu.view'), submenu: [zoomIn, zoomInPlus, zoomOut, zoomReset, devtools, devtoolsAlt] },
      { label: t('menu.edit'), submenu: [
        { role: 'undo', label: t('edit.undo') }, { role: 'redo', label: t('edit.redo') }, { type: 'separator' },
        { role: 'cut', label: t('edit.cut') }, { role: 'copy', label: t('edit.copy') }, { role: 'paste', label: t('edit.paste') }, { role: 'selectAll', label: t('edit.selectAll') }, { type: 'separator' }, find,
      ] },
    ]);
  }

  // Three-dot menu: accelerators are shown but already handled by the application menu.
  function moreMenu() {
    const items = resolved();
    const shown = (k) => ({ ...items[k], registerAccelerator: false });
    return Menu.buildFromTemplate([
      shown('newTab'), shown('newWindow'), { type: 'separator' },
      shown('bookmarksBar'), shown('bookmarks'), shown('history'), shown('downloads'), shown('settings'), { type: 'separator' },
      { label: t('menu.zoom'), submenu: [
        shown('zoomIn'),
        shown('zoomOut'),
        shown('zoomReset'),
      ] },
    ]);
  }

  // Tab context menu: move to a new window, or to another open window (named by its active tab's title).
  const tabLabel = (s) => (s.length > 60 ? s.slice(0, 59) + '…' : s).replace(/&/g, '&&');
  function tabMenu(c, id) {
    const others = windows.all().filter((o) => o !== c && !o.win.isDestroyed());
    return [
      { label: t('tabs.moveToNewWindow'), click: () => moveTab(c, id, null) },
      ...(others.length ? [{ label: t('tabs.moveToWindow'), submenu: others.map((o) => ({ label: tabLabel(o.tabs.list().find((x) => x.active)?.title || o.win.getTitle()), click: () => moveTab(c, id, o) })) }] : []),
    ];
  }

  const rebuild = () => Menu.setApplicationMenu(applicationMenu());
  rebuild();
  return { moreMenu, rebuild, tabMenu, popupTab: (c, id, x, y) => Menu.buildFromTemplate(tabMenu(c, id)).popup({ window: c.win, x, y }), popup: (c, x, y) => moreMenu().popup({ window: c.win, x, y }) };
}

module.exports = { createShortcuts };
