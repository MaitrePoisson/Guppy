// Tab management on the main side: one WebContentsView per tab, only the active one is attached to the window.
const { WebContentsView } = require('electron');
const { resolveInput } = require('./url');
const { guardTab } = require('./security');
const { attachContextMenu } = require('./context-menu');

const WELCOME = 'guppy://welcome';
const UI_HEIGHT = 80; // tab bar 36 + navigation bar 44 (DESIGN.md Interface section)
const BOOKMARKS_BAR_HEIGHT = 32; // added under the navigation bar when the bookmarks bar is shown

function createTabManager(win, { settings, bookmarks, history, session, onUpdate, t: tr, newId, onActivate, auth }) {
  const tabs = new Map(); // id → { id, view, favicon, owner }
  let localId = 1;
  const nextId = newId ?? (() => localId++); // shared counter between windows (ids stay unique)
  let activeId = null;
  let chrome = UI_HEIGHT; // height of the interface view above the page
  const closed = []; // URLs of closed tabs (Ctrl+Shift+T), most recent last

  // Error page guppy://error?u=<failed address>: show (and reload) the original address.
  const shownUrl = (wc) => {
    const url = wc.getURL();
    const u = url.startsWith('guppy://error') ? new URL(url).searchParams.get('u') : null;
    return /^(https?|file):/i.test(u) ? u : url; // never javascript:/data: typed by hand into guppy://error?u=
  };

  const state = (t) => {
    const wc = t.view.webContents;
    const url = shownUrl(wc);
    return {
      id: t.id,
      title: (url === wc.getURL() && wc.getTitle()) || url || tr('tabs.new'), // error page: the failed address
      url: url.replace(/^(guppy:\/\/[a-z]+)\/$/, '$1'), // guppy://home/ → guppy://home
      favicon: t.favicon,
      loading: wc.isLoading(),
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
      active: t.id === activeId,
      bookmarked: bookmarks.has(url),
    };
  };
  const list = () => [...tabs.values()].map(state);
  const emit = () => { if (!win.isDestroyed()) onUpdate(list()); };

  function layout() {
    const t = tabs.get(activeId);
    if (!t || win.isDestroyed()) return;
    const [width, height] = win.getContentSize();
    t.view.setBounds({ x: 0, y: chrome, width, height: Math.max(0, height - chrome) });
  }

  function setChromeHeight(px) { chrome = px; layout(); }

  function load(t, input) {
    const url = resolveInput(input, settings.get().searchEngine) || settings.get().homepage;
    // An interrupted load (new navigation, stop) rejects the promise: no effect here.
    t.view.webContents.loadURL(url).catch(() => {});
  }

  function activate(id) {
    const t = tabs.get(id);
    if (!t) throw new Error(`Unknown tab: ${id}`);
    const prev = tabs.get(activeId);
    if (prev && prev !== t) win.contentView.removeChildView(prev.view);
    activeId = id;
    win.contentView.addChildView(t.view); // idempotent: brings the view to the front
    layout();
    t.view.webContents.focus();
    onActivate?.(); // the find bar belongs to the previous tab
    emit();
  }

  function create(input) {
    const view = new WebContentsView({ webPreferences: { session, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    const t = { id: nextId(), view, favicon: null, owner: self }; // owner: manager of the window that shows the tab (changes on detach/adopt)
    tabs.set(t.id, t);
    const wc = view.webContents;
    wc.on('page-title-updated', (_e, title) => { history.setTitle(wc.getURL(), title); t.owner.emit(); });
    wc.on('did-finish-load', () => {
      if (wc.getURL().startsWith('guppy://error')) {
        // Entries of the failed address (and of a previous error for it) precede this one: remove them so "back" returns to the earlier page.
        const nav = wc.navigationHistory;
        const shown = shownUrl(wc);
        for (let i = nav.getActiveIndex() - 1; i >= 0; i--) {
          const e = nav.getEntryAtIndex(i).url;
          if (e === shown || (e.startsWith('guppy://error') && new URL(e).searchParams.get('u') === shown)) nav.removeEntryAtIndex(i); else break;
        }
      } else if (!t.failed) history.add(wc.getURL(), wc.getTitle()); // main frame; guppy:// and errors ignored
    });
    wc.on('did-navigate-in-page', (_e, url, isMain) => { if (isMain) history.add(url, wc.getTitle()); });
    // Load failure (except cancellation -3): internal error page, never history.
    wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
      // -3 = cancelled; a page that is already newer (another navigation started meanwhile) must not be overwritten.
      if (!isMain || code === -3 || url.startsWith('guppy:') || t.navUrl !== url) return;
      t.failed = true;
      wc.loadURL('guppy://error?' + new URLSearchParams({ u: url, d: desc })).catch(() => {});
    });
    wc.on('page-favicon-updated', (_e, favicons) => { t.favicon = favicons[0] || null; t.owner.emit(); });
    wc.on('did-redirect-navigation', (_e, redirected, _inPlace, isMain) => { if (isMain) t.navUrl = redirected; }); // the failure may concern a redirect target
    wc.on('did-start-navigation', (_e, navUrl, inPlace, isMain) => { if (isMain && !inPlace) { t.favicon = null; t.navUrl = navUrl; if (!navUrl.startsWith('guppy://error')) t.failed = false; t.owner.emit(); } });
    for (const ev of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page']) wc.on(ev, () => t.owner.emit());
    // 401/407 with a challenge: the modal dialog answers; without `auth` Chromium's default (cancel) applies.
    if (auth) wc.on('login', (e, details, authInfo, callback) => { e.preventDefault(); auth.request(t.owner.win, wc, details, authInfo, callback); });
    guardTab(wc, { openTab: (url) => t.owner.create(url) });
    attachContextMenu(wc, () => t.owner.win, { openTab: (url) => t.owner.create(url), reload: () => ACTIONS.reload(wc), t: tr });
    load(t, input || settings.get().homepage);
    activate(t.id);
    return t.id;
  }

  function close(id) {
    const t = tabs.get(id);
    if (!t) throw new Error(`Unknown tab: ${id}`);
    const ids = [...tabs.keys()];
    const neighbour = ids[ids.indexOf(id) + 1] ?? ids[ids.indexOf(id) - 1];
    const url = state(t).url;
    if (url && url !== WELCOME) closed.push(url); // Ctrl+Shift+T never brings the language screen back
    if (closed.length > 20) closed.shift();
    tabs.delete(id);
    auth?.closeFor(t.view.webContents); // a login dialog of this tab goes with it
    if (!win.isDestroyed()) win.contentView.removeChildView(t.view);
    t.view.webContents.close(); // destroys the webContents (no leak)
    if (tabs.size === 0) create(); // never zero tabs: a new home tab
    else if (id === activeId) activate(neighbour);
    else emit();
  }

  // Moves a tab to `index` (clamped); only the Map order changes: the view, the active tab and the page stay as they are.
  function move(id, index) {
    if (!tabs.has(id)) throw new Error(`Unknown tab: ${id}`);
    const ids = [...tabs.keys()].filter((x) => x !== id);
    ids.splice(Math.max(0, Math.min(ids.length, Math.trunc(index) || 0)), 0, id);
    const entries = ids.map((x) => [x, tabs.get(x)]);
    tabs.clear();
    for (const [k, v] of entries) tabs.set(k, v);
    emit();
  }

  // Takes a tab out of this window without touching its page: same webContents, view removed from the window, next tab active.
  // Leaves the manager empty when it was the last one (the caller closes the window). Returns the tab record for `adopt`.
  function detach(id) {
    const t = tabs.get(id);
    if (!t) throw new Error(`Unknown tab: ${id}`);
    const ids = [...tabs.keys()];
    const neighbour = ids[ids.indexOf(id) + 1] ?? ids[ids.indexOf(id) - 1];
    auth?.closeFor(t.view.webContents); // a login dialog is parented to this window: it is cancelled, the page shows its 401
    tabs.delete(id);
    if (!win.isDestroyed()) win.contentView.removeChildView(t.view);
    if (id === activeId) {
      activeId = null;
      if (neighbour !== undefined) activate(neighbour); else { onActivate?.(); emit(); }
    } else emit();
    return t;
  }

  // Attaches a detached tab as the active one (at `index` when given, else last); its listeners now report to this manager.
  function adopt(t, index) {
    if (tabs.has(t.id)) throw new Error(`Tab already here: ${t.id}`);
    tabs.set(t.id, t);
    t.owner = self;
    if (index !== undefined) move(t.id, index);
    activate(t.id);
    return t.id;
  }

  function navigate(id, input) {
    const t = tabs.get(id);
    if (!t) throw new Error(`Unknown tab: ${id}`);
    load(t, input);
    if (id === activeId) t.view.webContents.focus(); // keyboard focus returns to the page after Enter in the omnibox
  }

  const ACTIONS = {
    back: (wc) => wc.navigationHistory.canGoBack() && wc.navigationHistory.goBack(),
    forward: (wc) => wc.navigationHistory.canGoForward() && wc.navigationHistory.goForward(),
    reload: (wc) => (shownUrl(wc) === wc.getURL() ? wc.reload() : wc.loadURL(shownUrl(wc)).catch(() => {})),
    reloadHard: (wc) => (shownUrl(wc) === wc.getURL() ? wc.reloadIgnoringCache() : wc.loadURL(shownUrl(wc)).catch(() => {})),
    devtools: (wc) => wc.toggleDevTools(),
    stop: (wc) => wc.stop(),
  };
  function action(id, name) {
    const t = tabs.get(id);
    if (!t) throw new Error(`Unknown tab: ${id}`);
    if (name === 'home') load(t, settings.get().homepage);
    else if (ACTIONS[name]) { ACTIONS[name](t.view.webContents); emit(); }
    else throw new Error(`Unknown action: ${name}`);
  }

  // Tab already open on this guppy:// page → activate it, otherwise open one.
  function openInternal(name) {
    const url = `guppy://${name}`;
    const found = list().find((t) => t.url === url);
    if (found) activate(found.id); else create(url);
  }

  // Reopens the last closed tab; Ctrl+1..8 = n-th tab, Ctrl+9 = the last one.
  function reopen() { const url = closed.pop(); if (url) create(url); }
  function nth(n) { const ids = [...tabs.keys()]; activate(n === 9 ? ids[ids.length - 1] : ids[n - 1] ?? activeId); }

  function cycle(delta) {
    const ids = [...tabs.keys()];
    activate(ids[(ids.indexOf(activeId) + delta + ids.length) % ids.length]);
  }

  // Zoom of the active view, bounded 0.5-3; 0 = actual size.
  function zoom(dir) {
    const wc = tabs.get(activeId)?.view.webContents;
    if (!wc) return;
    wc.setZoomFactor(dir === 0 ? 1 : Math.min(3, Math.max(0.5, Math.round((wc.getZoomFactor() + dir * 0.1) * 10) / 10)));
  }

  // Tabs to reopen at next launch: everything except home and empty tabs; `active` = rank among the kept ones.
  function snapshot() {
    const kept = list().filter((t) => t.url && t.url !== 'guppy://home' && t.url !== WELCOME && t.url !== 'guppy://downloads'); // first-launch screen and live downloads list: never restored
    return { urls: kept.map((t) => t.url), active: kept.findIndex((t) => t.active) };
  }

  // Reopens a saved session (untrusted file: types, schemes and count rechecked). false if nothing to reopen.
  function restore(saved) {
    const urls = (Array.isArray(saved?.urls) ? saved.urls : []).filter((u) => typeof u === 'string' && u.length <= 2048 && /^(https?|file|guppy):/i.test(u)).slice(0, 50);
    const ids = urls.map((u) => create(u));
    if (ids[saved?.active] !== undefined) activate(ids[saved.active]);
    return ids.length > 0;
  }

  // Bookmark of the active tab's page: title and URL taken here, never supplied by the renderer.
  function toggleBookmark() {
    const t = list().find((x) => x.active);
    if (!t) throw new Error('no active tab');
    const on = bookmarks.toggle(t.url, t.title);
    emit();
    return on;
  }

  // Window closed: Chromium does not destroy the views of a destroyed window, so each tab's webContents is closed here (no leak).
  function dispose() {
    for (const t of tabs.values()) {
      auth?.closeFor(t.view.webContents);
      if (!t.view.webContents.isDestroyed()) t.view.webContents.close();
    }
    tabs.clear();
    activeId = null;
  }

  for (const ev of ['resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) win.on(ev, layout);

  const self = { win, emit, create }; // what a tab's listeners reach through `t.owner`
  const idOf = (wc) => [...tabs.values()].find((t) => t.view.webContents === wc)?.id;

  return { create, close, activate, move, detach, adopt, has: (id) => tabs.has(id), navigate, action, list, idOf, activeWebContents: () => tabs.get(activeId)?.view.webContents, refresh: emit, setChromeHeight, openInternal, cycle, reopen, nth, zoom, toggleBookmark, snapshot, restore, dispose };
}

module.exports = { createTabManager, UI_HEIGHT, BOOKMARKS_BAR_HEIGHT };
