const test = require('node:test');
const http = require('http');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp, ROOT } = require('../helpers/launch');
const { startSlowServer } = require('../helpers/slow-server');
const en = require('../../src/i18n/locales/en.json');
const fr = require('../../src/i18n/locales/fr.json');

const DICT = { en, fr };
// Words that are the same in both languages or are proper names: removed from the texts before looking for leaks.
const WHITELIST = ['Guppy', 'Zoom', 'Menu', 'DuckDuckGo', 'Google', 'English', 'Fran\u00e7ais'];

// Messages this test cannot display (a page being loaded, a history from yesterday): covered by the other i18n tests.
const UNSEEN_OK = ['toolbar.stop', 'history.yesterday', 'bookmarks.error', 'bookmarks.fileFilter', 'auth.promptProxy', 'menu.fullscreen', 'tabs.closeOthers', 'tabs.duplicate', 'ctx.copyImage']; // no proxy to ask in a test

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

// Runs in the page (window or guppy:// tab): visible text lines, title and the title/aria-label/placeholder/alt attributes.
function collect() {
  const out = [];
  const add = (s) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); if (s) out.push(s); };
  add(document.title);
  for (const line of document.body.innerText.split('\n')) add(line);
  for (const el of document.querySelectorAll('*')) for (const a of ['title', 'aria-label', 'placeholder', 'alt']) add(el.getAttribute(a));
  return out;
}

// "Tab {n}" -> a pattern; letters around the match are refused so that "Home" is not found inside another word.
const pattern = (text) => new RegExp(`(?<!\\p{L})${text.replace(/\s+/g, ' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\w+\\\}/g, '.+?')}(?!\\p{L})`, 'u');
const clean = (s) => WHITELIST.reduce((acc, w) => acc.split(w).join(' '), s);

// Every text of `texts` that contains a value of the other language which differs in this one.
function leaks(texts, lang) {
  const other = lang === 'fr' ? 'en' : 'fr';
  const forbidden = Object.keys(en).filter((k) => DICT[other][k] !== DICT[lang][k]).map((k) => ({ k, re: pattern(DICT[other][k]) }));
  const found = [];
  for (const { where, text } of texts) {
    const c = clean(text);
    for (const { k, re } of forbidden) if (re.test(c)) found.push(`${where}: "${text}" contains ${other}:${k}`);
  }
  return found;
}

// Launches Guppy in `lang`, visits the window, the menus and the 7 guppy:// pages in their various states.
async function visit(lang, base) {
  const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-leaks-dl-'));
  const g = await launchApp({ language: lang, env: { GUPPY_DOWNLOADS_DIR: dlDir, GUPPY_TEST_UPDATER: 'fake' } });
  const texts = [];
  const servers = [];
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    const active = async () => (await tabs()).find((t) => t.active);
    await until(async () => (await tabs()).length === 1, 'first tab');
    const push = (where, list) => list.forEach((text) => texts.push({ where, text }));
    const inTab = (prefix, code) => g.app.evaluate(({ webContents }, [u, c]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(u));
      return wc.executeJavaScript(c);
    }, [prefix, code]);

    // Menus: native popups are captured instead of shown.
    await g.app.evaluate(({ Menu }) => { globalThis.__popups = []; Menu.prototype.popup = function () { globalThis.__popups.push(this); }; });
    push('application menu', await g.app.evaluate(({ Menu }) => {
      const walk = (items) => items.flatMap((i) => [i.label, ...(i.submenu ? walk(i.submenu.items) : [])]).filter(Boolean);
      return walk(Menu.getApplicationMenu().items);
    }));
    await win.locator('#menu').click();
    push('three-dot menu', await until(() => g.app.evaluate(() => {
      const m = globalThis.__popups.pop();
      const walk = (items) => items.flatMap((i) => [i.label, ...(i.submenu ? walk(i.submenu.items) : [])]).filter(Boolean);
      return m && walk(m.items);
    }), 'three-dot popup'));
    for (const sel of [{ isEditable: true, selectionText: '', linkURL: '' }, { isEditable: false, selectionText: 'x', linkURL: 'http://a.test/' }]) {
      push('context menu', await g.app.evaluate(({ BrowserWindow }, s) => {
        BrowserWindow.getAllWindows()[0].webContents.emit('context-menu', {}, s);
        const walk = (items) => items.flatMap((i) => [i.label, ...(i.submenu ? walk(i.submenu.items) : [])]).filter(Boolean);
        return walk(globalThis.__popups.pop().items);
      }, sel));
    }

    // Opens a page in a new tab, waits until it is translated, reads it (and the window), then lets `more` change its state.
    let lastErr;
    const page = async (name, url, steps = [], prepare) => {
      await win.evaluate((u) => window.guppy.tabs.create(u), url);
      const prefix = url.split('?')[0];
      await until(() => g.app.evaluate(({ webContents }, u) => webContents.getAllWebContents().some((w) => w.getURL().startsWith(u)), prefix), `tab ${url}`);
      await until(() => inTab(prefix, "window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))").catch((e) => { lastErr = e.message; return false; }), `${url} translated: ${lastErr}`);
      await prepare?.(prefix);
      await sleep(300);
      const read = async (state) => {
        push(`${name}${state}`, await inTab(prefix, `(${collect})()`));
        push(`window with ${name}${state}`, await win.evaluate(collect));
      };
      await read('');
      for (const [state, code] of steps) { await inTab(prefix, `(() => { ${code} })()`); await sleep(300); await read(` (${state})`); }
      await win.evaluate((id) => window.guppy.tabs.close(id), (await active()).id);
    };

    push('window', await win.evaluate(collect));
    // The update button in each visible state (fake updater), its announcement, its confirmation text and its error title.
    const fire = (name, arg) => g.app.evaluate((_a, [n, a]) => globalThis.__fakeUpdater.emit(n, a), [name, arg]);
    await win.evaluate(() => { window.confirm = (m) => { window.__confirm = m; return false; }; });
    for (const [state, name, arg] of [['available', 'update-available', { version: '9.9.9' }], ['downloading', 'download-progress', { percent: 40 }], ['ready', 'update-downloaded', { version: '9.9.9' }], ['error', 'error', new Error('x')]]) {
      await fire(name, arg);
      await until(() => win.evaluate((st) => !document.getElementById('update').hidden && document.getElementById('update').classList.contains('error') === (st === 'error'), state), `update ${state}`);
      if (state === 'ready') { await win.locator('#update').click(); push('update confirmation', [await win.evaluate(() => window.__confirm)]); }
      push(`window (update ${state})`, await win.evaluate(collect));
      push(`update announcement (${state})`, [await win.locator('#update-live').textContent()]);
    }
    await fire('update-not-available');
    await until(() => win.evaluate(() => document.getElementById('update').hidden), 'update hidden');
    await page('home (empty)', 'guppy://home');
    await page('bookmarks (empty)', 'guppy://bookmarks');
    await page('history (empty)', 'guppy://history');
    await page('welcome', 'guppy://welcome');
    for (const d of ['ERR_NAME_NOT_RESOLVED', 'ERR_INTERNET_DISCONNECTED', 'ERR_CONNECTION_REFUSED', 'ERR_CONNECTION_TIMED_OUT', 'ERR_CERT_AUTHORITY_INVALID', 'ERR_FAILED', 'crashed']) {
      await page(`error ${d}`, `guppy://error?u=${encodeURIComponent(base + '/x')}&d=${d === 'crashed' ? d : 'net::' + d}`);
    }
    await page('settings', 'guppy://settings', [
      ['saved', "document.getElementById('restore').click()"],
      ['rejected', "const h = document.getElementById('homepage'); h.value = 'nope'; document.getElementById('home-form').requestSubmit()"],
    ]);

    // One visited, bookmarked page: the lists are no longer empty.
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await active()).id, base + '/page']);
    await until(async () => { const t = await active(); return t.url === base + '/page' && t.title === 'Page' && !t.loading; }, 'visited page');
    await win.evaluate(() => window.guppy.bookmarks.toggle());
    await until(() => win.evaluate(() => window.guppy.bookmarks.list().then((l) => l.length === 1)), 'bookmark saved');
    // Context menu of a web page (link, selection, navigation): emitted on the tab's own contents.
    push('page context menu', await g.app.evaluate(({ webContents }, u) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL() === u);
      wc.emit('context-menu', {}, { isEditable: false, selectionText: 'x', linkURL: 'http://a.test/' });
      const walk = (items) => items.flatMap((i) => [i.label, ...(i.submenu ? walk(i.submenu.items) : [])]).filter(Boolean);
      return walk(globalThis.__popups.pop().items);
    }, base + '/page'));
    push('window (bookmarked page)', await win.evaluate(collect));
    await page('home', 'guppy://home');
    // The manager in its other states: a name being edited, the folder list, a closed folder, the confirmation, an empty filter result.
    await page('bookmarks', 'guppy://bookmarks', [
      ['new folder', "document.getElementById('new-folder').click()"],
      ['folder created', "document.querySelector('.rename').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))"],
      ['move to', "document.querySelector('[data-act=moveTo]').click()"],
      ['moved', "const s = document.querySelector('.acts select'); s.value = s.options[1].value; s.dispatchEvent(new Event('change'))"],
      ['collapsed', "document.querySelector('[data-act=toggle]:not(.blank)').click()"],
      ['confirmation', "document.querySelector('li[aria-expanded] > .tn [data-act=delete]').click()"],
      ['no result', "const f = document.getElementById('filter'); f.value = 'zzz-none'; f.dispatchEvent(new Event('input'))"],
    ]);
    // The bookmarks bar: its window texts, its menus (folder, empty folder, item) and the application menu with "Hide".
    await page('bookmarks (bar items)', 'guppy://bookmarks', [
      ['empty folder, root bookmark', "(async () => { const b = window.guppyInternal.bookmarks; await b.addFolder('Empty'); const l = await b.list(); if (l[0]) await b.move(l[0].id, null, 0); })()"],
    ]);
    await win.evaluate(() => window.guppy.settings.set({ bookmarksBar: true }));
    await until(() => win.evaluate(() => document.querySelectorAll('#bm-items .bm').length >= 3), 'bar items');
    push('window with the bookmarks bar', await win.evaluate(collect));
    push('application menu (bar shown)', await g.app.evaluate(({ Menu }) => {
      const walk = (items) => items.flatMap((i) => [i.label, ...(i.submenu ? walk(i.submenu.items) : [])]).filter(Boolean);
      return walk(Menu.getApplicationMenu().items);
    }));
    const popupLabels = () => until(() => g.app.evaluate(() => {
      const m = globalThis.__popups.pop();
      const walk = (items) => items.flatMap((i) => [i.label, ...(i.submenu ? walk(i.submenu.items) : [])]).filter(Boolean);
      return m && walk(m.items);
    }), 'bar menu');
    const folders = win.locator('#bm-items .bm[aria-haspopup]');
    for (let i = 0; i < await folders.count(); i++) { await folders.nth(i).click(); push('bar folder menu', await popupLabels()); }
    await win.locator('#bm-items .bm:not([aria-haspopup])').first().click({ button: 'right' });
    push('bar item menu', await popupLabels());
    // Tab menu: "Move to new window" and, with a second window open, "Move to window".
    await g.app.evaluate(({ Menu }) => { const find = (items) => items.flatMap((i) => [i, ...(i.submenu ? find(i.submenu.items) : [])]); find(Menu.getApplicationMenu().items).find((i) => /^(New Window|Nouvelle fen)/.test(i.label)).click(); });
    await until(() => g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length === 2), 'second window');
    await win.locator('.tab').first().click({ button: 'right' });
    push('tab menu', await popupLabels());
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().sort((a, b) => b.id - a.id)[0].close());
    await until(() => g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length === 1), 'second window closed');
    await win.evaluate(() => window.guppy.settings.set({ bookmarksBar: false }));
    await until(() => win.evaluate(() => document.getElementById('bookmarks-bar').hidden), 'bar hidden');
    // Import / export: native dialogs answered in turn (Chrome-style file, invalid file, export done, export impossible).
    // Neutral titles: the user's own text must not look like an interface text of the other language.
    const leakFile = path.join(os.tmpdir(), `guppy-leaks-in-${Date.now()}.html`);
    fs.writeFileSync(leakFile, '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3>Zork</H3><DL><p><DT><A HREF="https://zork.test/">Zork one</A></DL><p></DL><p>');
    await g.app.evaluate(({ dialog }, [ok, bad, out, nope]) => {
      const answers = [{ open: ok }, { open: bad }, { save: out }, { save: nope }];
      const next = () => answers.shift();
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [next().open] });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: next().save });
    }, [leakFile, path.join(ROOT, 'tests', 'fixtures', 'bookmarks-invalid.html'), path.join(os.tmpdir(), `guppy-leaks-${Date.now()}.html`), path.join(os.tmpdir(), 'guppy-no-such-dir', 'x.html')]);
    await page('bookmarks (import/export)', 'guppy://bookmarks', [
      ['imported', "document.getElementById('import').click()"],
      ['invalid file', "document.getElementById('import').click()"],
      ['exported', "document.getElementById('export').click()"],
      ['export failed', "document.getElementById('export').click()"],
    ]);
    await page('history', 'guppy://history', [
      ['no result', "const f = document.getElementById('filter'); f.value = 'zzzz-none'; f.dispatchEvent(new Event('input'))"],
      ['clear', "const f = document.getElementById('filter'); f.value = ''; f.dispatchEvent(new Event('input')); document.getElementById('clear').click()"],
    ]);
    // Downloads in every state: running, paused, cancelled, failed (server gone), completed whose file was deleted.
    const fast = await startSlowServer({ interval: 1000 });
    const gone = await startSlowServer({ interval: 1000 });
    servers.push(fast, gone);
    await page('downloads (empty)', 'guppy://downloads');
    const row = (name) => `[...document.querySelectorAll('li.dl')].find((li) => li.querySelector('.open > span').textContent === '${name}')`;
    const isState = (key, text) => [en, fr].some((d) => text.startsWith(d[`downloads.state.${key}`]));
    const status = (prefix, name) => inTab(prefix, `${row(name)}?.querySelector('.status').textContent ?? ''`);
    await page('downloads', 'guppy://downloads', [
      ['paused', `${row('other.bin')}.querySelector('[data-act=toggle]').click()`],
      ['cancelled', `${row('other.bin')}.querySelector('[data-act=cancel]').click()`],
    ], async (prefix) => {
      for (const u of [fast.url + '/fast.txt', gone.url + '/slow.bin', fast.url + '/other.bin']) await win.evaluate((x) => window.guppy.tabs.create(x), u);
      await win.evaluate(async () => { const t = (await window.guppy.tabs.list()).find((x) => x.url === 'guppy://downloads'); window.guppy.tabs.activate(t.id); });
      await until(async () => isState('completed', await status(prefix, 'fast.txt')) && /\d+%/.test(await status(prefix, 'slow.bin')) && /\d+%/.test(await status(prefix, 'other.bin')), 'downloads running');
      await until(async () => !/ · 0%$/.test(await status(prefix, 'slow.bin')), 'bytes received');
      fs.rmSync(path.join(dlDir, 'fast.txt'));
      gone.close();
      await until(async () => isState('interrupted', await status(prefix, 'slow.bin')), 'failed state');
      await inTab(prefix, "window.dispatchEvent(new Event('focus'))");
      await until(async () => { const text = await status(prefix, 'fast.txt'); return [en, fr].some((d) => text.includes(d['downloads.missing'])); }, 'file missing');
    });
    // HTTP authentication: the modal dialog is read too (a 401 with a Basic challenge), then cancelled.
    const authSrv = http.createServer((q, res) => { res.writeHead(401, { 'www-authenticate': 'Basic realm="Test zone"' }); res.end('denied'); });
    await new Promise((r) => authSrv.listen(0, '127.0.0.1', r));
    servers.push(authSrv);
    const dialog = (code) => g.app.evaluate(({ webContents }, c) => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().endsWith('/auth/auth.html'))?.executeJavaScript(c), code);
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await active()).id, `http://127.0.0.1:${authSrv.address().port}/`]);
    await until(() => dialog("document.activeElement.id === 'user' && document.getElementById('prompt').textContent !== ''"), 'auth dialog');
    push('authentication dialog', await dialog(`(${collect})()`));
    await dialog("document.getElementById('cancel').click()");
    await until(async () => !(await dialog('1').catch(() => undefined)), 'auth dialog closed'); // the frame may vanish mid-call
    // The language changes while a page is open: the page and the window follow.
    const other = lang === 'fr' ? 'en' : 'fr';
    await win.evaluate((u) => window.guppy.tabs.create(u), 'guppy://settings');
    await until(async () => (await active())?.url === 'guppy://settings', 'settings tab');
    await until(() => inTab('guppy://settings', "window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))"), 'settings translated');
    // The find bar open on that page (with a result) is read too, and follows the switch.
    const overlay = (code) => g.app.evaluate(({ webContents }, c) => webContents.getAllWebContents().find((w) => w.getURL().endsWith('/find/find.html'))?.executeJavaScript(c), code);
    await g.app.evaluate(({ webContents }) => { const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://settings')); wc.focus(); for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'F', modifiers: ['control'] }); });
    await until(() => overlay("document.activeElement.id === 'q'"), 'find bar open');
    await g.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getURL().endsWith('/find/find.html')).insertText('a'));
    await until(() => overlay("/\\d/.test(document.getElementById('count').textContent)"), 'find bar counter');
    push('find bar', await overlay(`(${collect})()`));
    await win.evaluate((l) => window.guppy.settings.set({ language: l }), other);
    await until(async () => (await win.evaluate(() => window.guppy.i18n.get())).lang === other, 'language switched');
    await sleep(500);
    const switched = [...await inTab('guppy://settings', `(${collect})()`), ...await win.evaluate(collect), ...await overlay(`(${collect})()`)].map((text) => ({ where: 'after the live switch', text }));
    return { texts, switched, other };
  } finally {
    servers.forEach((x) => x.close());
    await g.close();
  }
}

test('I18n: the leak detector sees a leak and tolerates the whitelist', () => {
  assert.strictEqual(leaks([{ where: 'x', text: 'Page: Retry' }], 'fr').length, 1);
  assert.strictEqual(leaks([{ where: 'x', text: 'Tab 3' }], 'fr').length, 1); // parameterised message
  assert.strictEqual(leaks([{ where: 'x', text: 'R\u00e9essayer' }], 'en').length, 1);
  assert.deepStrictEqual(leaks([{ where: 'x', text: 'Guppy — Zoom' }, { where: 'x', text: 'Accueil' }], 'fr'), []);
});

test('I18n: no text of the other language leaks in the window, the menus and the 7 guppy:// pages', { timeout: 900000 }, async () => {
  const srv = http.createServer((q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Page</title>page'); });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  try {
    for (const lang of ['fr', 'en']) {
      const { texts, switched, other } = await visit(lang, base);
      assert.deepStrictEqual(leaks(texts, lang), [], `${lang}: leaks`);
      // Not a vacuous test: nearly every message of the language was really displayed somewhere.
      const all = texts.map((t) => t.text);
      const unseen = Object.keys(en).filter((k) => !UNSEEN_OK.includes(k) && !all.some((s) => pattern(DICT[lang][k]).test(s)));
      assert.deepStrictEqual(unseen, [], `${lang}: messages never displayed: ${unseen.join(', ')}`);
      // The page and the window opened before the switch show only the new language.
      assert.deepStrictEqual(leaks(switched, other), [], `${lang} -> ${other}: leaks after the live switch`);
    }
  } finally {
    srv.close();
  }
});
