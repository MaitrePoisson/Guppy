'use strict';
// HTTP authentication (401 + Basic/Digest, proxy 407): one modal child window per tab asks for the credentials.
// They travel dialog renderer → main → Chromium's callback only: never logged, stored or sent to another renderer.
const path = require('path');
const electron = require('electron');
const { lockUi } = require('./security');

const MAX_REALM = 100;
const MAX_FIELD = 1000;
const SIZE = { width: 440, height: 300 };

// Realm sent by the server: text only, no control or bidi characters (they could fake the dialog), bounded.
const normalizeRealm = (realm) => (typeof realm === 'string'
  ? realm.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_REALM)
  : '');

// What is shown to ask: the requesting site (origin of the request; host:port for a proxy), the realm, whether it is a proxy.
function describeLogin(url, authInfo) {
  const proxy = authInfo?.isProxy === true;
  let site = '';
  if (!proxy) { try { const u = new URL(url); if (/^https?:$/.test(u.protocol)) site = u.origin; } catch { /* falls back below */ } }
  if (!site && authInfo?.host) site = authInfo.port ? `${authInfo.host}:${authInfo.port}` : String(authInfo.host);
  return { site, realm: normalizeRealm(authInfo?.realm), proxy };
}

const validAnswer = (a) => a === null || (!!a && typeof a.user === 'string' && typeof a.pass === 'string' && a.user.length <= MAX_FIELD && a.pass.length <= MAX_FIELD);

function createAuth({ i18n, BrowserWindow = electron.BrowserWindow }) {
  const open = new Map(); // tab webContents → { win, wc, info, answer }
  const entryOf = (sender) => [...open.values()].find((e) => e.wc === sender);

  // authInfo/callback come from the tab's 'login' event; the caller already prevented its default (cancel).
  function request(parent, tab, details, authInfo, callback) {
    let done = false;
    const answer = (c) => {
      if (done) return;
      done = true;
      try { if (c) callback(c.user, c.pass); else callback(); } catch { /* request already gone (tab closed) */ }
    };
    // shortcut: a second request of the same tab while a dialog is open is refused, never queued; revisit if pages mixing realms show up.
    if (open.has(tab) || parent.isDestroyed()) return answer(null);
    const win = new BrowserWindow({
      parent, modal: true, show: false, useContentSize: true, ...SIZE, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      title: i18n.t('auth.title'), backgroundColor: '#1d2026', autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, '..', 'auth', 'auth-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    const entry = { win, wc: win.webContents, info: describeLogin(details?.url, authInfo), answer };
    open.set(tab, entry);
    win.setMenuBarVisibility(false);
    lockUi(entry.wc);
    const { x, y, width } = parent.getBounds();
    win.setPosition(Math.round(x + (width - SIZE.width) / 2), y + 80);
    win.once('ready-to-show', () => win.show());
    win.on('closed', () => { open.delete(tab); answer(null); }); // closed without answer = Cancel
    // The tab moving on makes the request pointless.
    tab.on('did-start-navigation', (_e, _url, inPlace, isMain) => { if (isMain && !inPlace) closeFor(tab); });
    win.loadFile(path.join(__dirname, '..', 'auth', 'auth.html')).catch(() => closeFor(tab));
  }

  function closeFor(tab) {
    const e = open.get(tab);
    if (e && !e.win.isDestroyed()) e.win.close();
  }

  return {
    request, closeFor,
    owns: (sender) => !!entryOf(sender),
    info: (sender) => ({ ...entryOf(sender).info, i18n: i18n.get() }),
    answer(sender, a) {
      const e = entryOf(sender);
      if (!e || !validAnswer(a)) throw new Error('invalid answer');
      e.answer(a);
      e.win.close();
    },
  };
}

module.exports = { createAuth, describeLogin, normalizeRealm, validAnswer };
