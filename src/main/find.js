// Find in page: a small overlay view (the bar itself, nothing larger: a bigger view would swallow the page's clicks)
// drives findInPage on the tab that was active when it opened.
const path = require('path');
const { WebContentsView } = require('electron');
const { lockUi } = require('./security');

const BAR = { width: 360, height: 44, margin: 24, gap: 8 }; // gap = space under the toolbar
const MAX_QUERY = 200;

// Text typed in the field → text to search ('' = nothing to search).
const normalizeQuery = (text) => (typeof text === 'string' ? text.trim().slice(0, MAX_QUERY) : '');
// Counter shown in the bar: nothing before a search, "0 of 0" without result.
const formatCount = (result, t) => (result ? t('find.count', { n: result.matches ? result.active : 0, total: result.matches }) : '');

function createFind(win, { t, top }) {
  let chromeTop = top; // bottom edge of the interface view (moves with the bookmarks bar)
  let view = null; // overlay view while the bar is open
  let target = null; // webContents being searched
  let query = '';
  let matchCase = false; // kept while the window lives (the bar is rebuilt at every opening)
  let lastId = 0; // request id of the latest findInPage call
  let result = null; // { active, matches } of the latest final update
  const live = (wc) => wc && !wc.isDestroyed();
  const send = (channel, ...args) => { if (live(view?.webContents)) view.webContents.send(channel, ...args); };

  function layout() {
    if (!view || win.isDestroyed()) return;
    const [w] = win.getContentSize();
    const width = Math.min(BAR.width, w);
    view.setBounds({ x: Math.max(0, w - width - BAR.margin), y: chromeTop + BAR.gap, width, height: BAR.height });
  }

  const onNavigate = (_e, _url, inPlace, isMain) => { if (isMain && !inPlace) close(); }; // navigating or reloading ends the search

  const onFound = (_e, r) => {
    if (!r.finalUpdate || r.requestId !== lastId) return; // intermediate counts and stale requests are ignored
    result = { active: r.activeMatchOrdinal, matches: r.matches };
    send('find:result', formatCount(result, t));
  };

  function open(wc) {
    if (win.isDestroyed()) return;
    if (view) { send('find:focus'); view.webContents.focus(); return; } // already open: select the text again
    target = wc;
    query = '';
    result = null;
    target.on('found-in-page', onFound);
    target.on('did-start-navigation', onNavigate);
    view = new WebContentsView({ webPreferences: { preload: path.join(__dirname, '..', 'find', 'find-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    lockUi(view.webContents);
    win.contentView.addChildView(view); // after the active tab's view: drawn above it
    layout();
    view.webContents.loadFile(path.join(__dirname, '..', 'find', 'find.html')).then(() => { if (view) { view.webContents.focus(); send('find:options', { matchCase }); send('find:focus'); } }).catch(() => {});
  }

  function close() {
    if (!view) return;
    const v = view;
    view = null;
    if (live(target)) { target.off('found-in-page', onFound); target.off('did-start-navigation', onNavigate); target.stopFindInPage('clearSelection'); target.focus(); }
    target = null;
    query = '';
    result = null;
    if (!win.isDestroyed()) win.contentView.removeChildView(v);
    v.webContents.close();
  }

  function search(text) {
    query = normalizeQuery(text);
    result = null;
    if (!live(target)) return;
    if (!query) { target.stopFindInPage('clearSelection'); send('find:result', ''); return; }
    lastId = target.findInPage(query, { findNext: false, matchCase });
  }

  function next(forward) {
    if (query && live(target)) lastId = target.findInPage(query, { findNext: true, forward: forward !== false, matchCase });
  }

  function setMatchCase(on) {
    matchCase = on === true;
    if (query && live(target)) { target.stopFindInPage('clearSelection'); search(query); } // Chromium reuses the previous count for the same text: start over
  }

  for (const ev of ['resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) win.on(ev, layout);

  return {
    open, close, search, next, setMatchCase,
    setTop: (px) => { chromeTop = px; layout(); },
    owns: (wc) => !!view && view.webContents === wc,
    webContents: () => (view && live(view.webContents) ? view.webContents : null),
    relabel: () => send('find:result', formatCount(result, t)), // language changed: the counter text follows
  };
}

module.exports = { createFind, normalizeQuery, formatCount, BAR };
