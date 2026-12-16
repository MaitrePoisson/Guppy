// API exposed to the renderer (contextBridge): no Node access, only named IPC channels.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('guppy', {
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch) => ipcRenderer.invoke('settings:set', patch),
  },
  i18n: {
    get: (lang) => ipcRenderer.invoke('i18n:get', lang), // {lang, messages, languages}; lang = preview, nothing stored
    // Called with the same payload whenever the effective language changes; returns an unsubscribe function.
    onChange: (cb) => {
      const h = (_e, data) => cb(data);
      ipcRenderer.on('i18n:changed', h);
      return () => ipcRenderer.removeListener('i18n:changed', h);
    },
  },
  bookmarks: {
    list: () => ipcRenderer.invoke('bookmarks:list'),
    toggle: () => ipcRenderer.invoke('bookmarks:toggle'), // page of the active tab
    // Bookmarks bar: items are named by id; native menus and navigation are driven from the main side.
    barItems: () => ipcRenderer.invoke('bookmarks:tree'), // read-only tree for the bar (the v2 channels stay internal)
    open: (id) => ipcRenderer.invoke('bookmarks:open', id),
    folderMenu: (id, x, y) => ipcRenderer.invoke('bookmarks:folderMenu', id, x, y),
    itemMenu: (id, x, y) => ipcRenderer.invoke('bookmarks:itemMenu', id, x, y),
    overflowMenu: (ids, x, y) => ipcRenderer.invoke('bookmarks:overflowMenu', ids, x, y),
    onChange: (cb) => ipcRenderer.on('bookmarks:changed', () => cb()),
  },
  ui: {
    popupMenu: (x, y) => ipcRenderer.invoke('menu:popup', x, y), // native three-dot menu
    onBookmarksBar: (cb) => ipcRenderer.on('ui:bookmarksBar', (_e, on) => cb(on)), // bar shown or hidden
    onFocusOmnibox: (cb) => ipcRenderer.on('ui:focus-omnibox', () => cb()),
  },
  update: {
    get: () => ipcRenderer.invoke('update:get'), // {status, progress?, version?, error?}
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install'), // true when an update was ready (the app restarts)
    onState: (cb) => {
      const h = (_e, state) => cb(state);
      ipcRenderer.on('update:state', h);
      return () => ipcRenderer.removeListener('update:state', h);
    },
  },
  windowId: () => ipcRenderer.invoke('window:id'),
  tabs: {
    list: () => ipcRenderer.invoke('tabs:list'),
    create: (url) => ipcRenderer.invoke('tabs:create', url),
    close: (id) => ipcRenderer.invoke('tabs:close', id),
    activate: (id) => ipcRenderer.invoke('tabs:activate', id),
    move: (id, index) => ipcRenderer.invoke('tabs:move', id, index), // new position (0 = first)
    detach: (id, x, y) => ipcRenderer.invoke('tabs:detach', id, x, y), // new window at screen point (x, y)
    adopt: (sourceWindowId, id, index) => ipcRenderer.invoke('tabs:adopt', sourceWindowId, id, index), // tab of another window joins this one (at index, default last)
    menu: (id, x, y) => ipcRenderer.invoke('tabs:menu', id, x, y), // native tab menu (move to a window)
    navigate: (id, input) => ipcRenderer.invoke('tabs:navigate', id, input),
    action: (id, name) => ipcRenderer.invoke('tabs:action', id, name), // back | forward | reload | stop | home
    // Receives the full list of tab states on every change; returns an unsubscribe function.
    onUpdate: (cb) => {
      const h = (_e, tabs) => cb(tabs);
      ipcRenderer.on('tabs:update', h);
      return () => ipcRenderer.removeListener('tabs:update', h);
    },
  },
});
