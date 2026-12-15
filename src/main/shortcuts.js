// Menu applicatif (accélérateurs, actifs aussi quand le focus est dans une vue web) et menu ⋮ natif.
const { Menu } = require('electron');

function createShortcuts(win, { tabs }) {
  const activeId = () => tabs.list().find((t) => t.active)?.id;
  const onActive = (name) => () => tabs.action(activeId(), name);
  const open = (name) => () => tabs.openInternal(name);

  const items = {
    newTab: { label: 'Nouvel onglet', accelerator: 'CmdOrCtrl+T', click: () => tabs.create() },
    closeTab: { label: "Fermer l'onglet", accelerator: 'CmdOrCtrl+W', click: () => tabs.close(activeId()) },
    nextTab: { label: 'Onglet suivant', accelerator: 'Ctrl+Tab', click: () => tabs.cycle(1) },
    prevTab: { label: 'Onglet précédent', accelerator: 'Ctrl+Shift+Tab', click: () => tabs.cycle(-1) },
    omnibox: { label: "Barre d'adresse", accelerator: 'CmdOrCtrl+L', click: () => { win.webContents.focus(); win.webContents.send('ui:focus-omnibox'); } },
    reopen: { label: "Rouvrir l'onglet fermé", accelerator: 'CmdOrCtrl+Shift+T', click: () => tabs.reopen() },
    reloadF5: { label: 'Actualiser (F5)', accelerator: 'F5', visible: false, click: onActive('reload') },
    reloadHard: { label: 'Actualiser sans le cache', accelerator: 'CmdOrCtrl+Shift+R', click: onActive('reloadHard') },
    devtools: { label: 'Outils de développement', accelerator: 'F12', click: onActive('devtools') },
    devtoolsAlt: { label: 'Outils de développement (alt.)', accelerator: 'CmdOrCtrl+Shift+I', visible: false, click: onActive('devtools') },
    bookmarksKey: { label: 'Favoris (raccourci)', accelerator: 'CmdOrCtrl+Shift+O', visible: false, click: open('bookmarks') },
    reload: { label: 'Actualiser', accelerator: 'CmdOrCtrl+R', click: onActive('reload') },
    back: { label: 'Précédent', accelerator: 'Alt+Left', click: onActive('back') },
    forward: { label: 'Suivant', accelerator: 'Alt+Right', click: onActive('forward') },
    zoomIn: { label: 'Zoom avant', accelerator: 'CmdOrCtrl+=', click: () => tabs.zoom(1) },
    zoomInPlus: { label: 'Zoom avant (+)', accelerator: 'CmdOrCtrl+Plus', visible: false, click: () => tabs.zoom(1) }, // même action, touche + du clavier AZERTY
    zoomOut: { label: 'Zoom arrière', accelerator: 'CmdOrCtrl+-', click: () => tabs.zoom(-1) },
    zoomReset: { label: 'Taille réelle', accelerator: 'CmdOrCtrl+0', click: () => tabs.zoom(0) },
    bookmark: { label: 'Ajouter/retirer des favoris', accelerator: 'CmdOrCtrl+D', click: () => tabs.toggleBookmark() },
    bookmarks: { label: 'Favoris', click: open('bookmarks') },
    history: { label: 'Historique', accelerator: 'CmdOrCtrl+H', click: open('history') },
    settings: { label: 'Réglages', click: open('settings') },
  };

  function applicationMenu() {
    const { newTab, closeTab, nextTab, prevTab, reopen, reloadF5, reloadHard, devtools, devtoolsAlt, bookmarksKey, omnibox, reload, back, forward, bookmark, bookmarks, history, zoomIn, zoomInPlus, zoomOut, zoomReset } = items;
    return Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
      { label: 'Onglets', submenu: [newTab, closeTab, reopen, nextTab, prevTab, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ label: `Onglet ${n === 9 ? 'final' : n}`, accelerator: `CmdOrCtrl+${n}`, visible: false, click: () => tabs.nth(n) }))] },
      { label: 'Navigation', submenu: [omnibox, reload, reloadF5, reloadHard, back, forward] },
      { label: 'Favoris', submenu: [bookmark, bookmarks, bookmarksKey, history] },
      { label: 'Affichage', submenu: [zoomIn, zoomInPlus, zoomOut, zoomReset, devtools, devtoolsAlt] },
      { role: 'editMenu' },
    ]);
  }

  // Menu ⋮ : les accélérateurs sont affichés mais déjà portés par le menu applicatif.
  function moreMenu() {
    const shown = (k) => ({ ...items[k], registerAccelerator: false });
    return Menu.buildFromTemplate([
      shown('newTab'), { type: 'separator' },
      shown('bookmarks'), shown('history'), shown('settings'), { type: 'separator' },
      { label: 'Zoom', submenu: [
        { ...items.zoomIn, label: 'Agrandir', registerAccelerator: false },
        { ...items.zoomOut, label: 'Réduire', registerAccelerator: false },
        { ...items.zoomReset, registerAccelerator: false },
      ] },
    ]);
  }

  Menu.setApplicationMenu(applicationMenu());
  return { moreMenu, popup: (x, y) => moreMenu().popup({ window: win, x, y }) };
}

module.exports = { createShortcuts };
