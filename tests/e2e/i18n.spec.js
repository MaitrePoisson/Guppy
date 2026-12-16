const test = require('node:test');
const http = require('http');
const assert = require('node:assert');
const { launchApp } = require('../helpers/launch');
const en = require('../../src/i18n/locales/en.json');
const fr = require('../../src/i18n/locales/fr.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

test('I18n: service, IPC, broadcast to the window and guppy:// tabs', { timeout: 120000 }, async () => {
  const g = await launchApp({ language: 'en' });
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const inTab = (url, code) => g.app.evaluate(({ webContents }, [u, c]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().replace(/\/$/, '') === u);
      return wc.executeJavaScript(c);
    }, [url, code]);

    // English profile
    let d = await win.evaluate(() => window.guppy.i18n.get());
    assert.strictEqual(d.lang, 'en');
    assert.strictEqual(d.messages['tabs.new'], en['tabs.new']);
    assert.deepStrictEqual(d.languages.map((l) => l.code), ['en', 'fr']);

    // A guppy:// tab and the window both listen
    await win.evaluate(() => { window.__ev = []; window.guppy.i18n.onChange((x) => window.__ev.push(x)); });
    await win.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    await until(async () => (await win.evaluate(() => window.guppy.tabs.list())).find((t) => t.active)?.url === 'guppy://settings', 'settings tab');
    await inTab('guppy://settings', 'window.__ev = []; window.guppyInternal.i18n.onChange((x) => window.__ev.push(x)); 0');
    assert.strictEqual((await inTab('guppy://settings', 'window.guppyInternal.i18n.get()')).lang, 'en');

    // Preview: nothing stored, nothing broadcast
    d = await win.evaluate(() => window.guppy.i18n.get('fr'));
    assert.strictEqual(d.lang, 'fr');
    assert.strictEqual(d.messages['tabs.new'], fr['tabs.new']);
    assert.strictEqual((await win.evaluate(() => window.guppy.settings.get())).language, 'en');
    assert.strictEqual((await win.evaluate(() => window.guppy.i18n.get())).lang, 'en');
    assert.strictEqual((await inTab('guppy://settings', 'window.guppyInternal.i18n.get("fr")')).lang, 'fr');
    assert.strictEqual(await win.evaluate(() => window.__ev.length), 0);

    // Invalid language refused (both channels)
    for (const bad of ['xx', 42, {}, '']) {
      await assert.rejects(win.evaluate((b) => window.guppy.i18n.get(b), bad));
      assert.strictEqual(await inTab('guppy://settings', `window.guppyInternal.i18n.get(${JSON.stringify(bad)}).then(() => 'ok', () => 'refused')`), 'refused');
    }

    // Change: stored, event received by the window and the page, without reload
    await win.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    assert.strictEqual((await win.evaluate(() => window.guppy.i18n.get())).lang, 'fr');
    await until(async () => (await win.evaluate(() => window.__ev.length)) === 1, 'window event');
    await until(async () => (await inTab('guppy://settings', 'window.__ev.length')) === 1, 'page event');
    assert.strictEqual((await win.evaluate(() => window.__ev[0])).messages['tabs.new'], fr['tabs.new']);
    assert.strictEqual((await inTab('guppy://settings', 'window.__ev[0].lang')), 'fr');

    // Same effective language again: no event
    await win.evaluate(() => window.guppy.settings.set({ language: 'fr', restoreTabs: true }));
    await sleep(300);
    assert.strictEqual(await win.evaluate(() => window.__ev.length), 1);

    // Back to English
    await win.evaluate(() => window.guppy.settings.set({ language: 'en' }));
    await until(async () => (await win.evaluate(() => window.__ev.length)) === 2, 'event back to en');
    assert.strictEqual(await win.evaluate(() => window.__ev[1].lang), 'en');
  } finally {
    await g.close();
  }
});

test('I18n: a not-yet-chosen language follows the system', { timeout: 60000 }, async () => {
  const g = await launchApp({ language: null, locale: 'fr-FR' });
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    assert.strictEqual((await win.evaluate(() => window.guppy.i18n.get())).lang, 'fr');
    assert.strictEqual((await win.evaluate(() => window.guppy.settings.get())).language, null);
  } finally {
    await g.close();
  }
});

test('I18n: application menu, three-dot menu, context menu follow the language', { timeout: 120000 }, async () => {
  const g = await launchApp({ language: 'en' });
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    await until(async () => (await win.evaluate(() => window.guppy.tabs.list())).length === 1, 'first tab');
    // Capture the models of the native popups (three-dot menu, context menu) instead of showing them.
    await g.app.evaluate(({ Menu }) => {
      globalThis.__popups = [];
      Menu.prototype.popup = function () { globalThis.__popups.push(this); };
    });
    const appLabels = () => g.app.evaluate(({ Menu }) => {
      const walk = (items) => items.flatMap((i) => [i.label, ...(i.submenu ? walk(i.submenu.items) : [])]).filter(Boolean);
      return walk(Menu.getApplicationMenu().items);
    });
    const moreLabels = async () => {
      await win.locator('#menu').click();
      const r = await until(() => g.app.evaluate(() => { const m = globalThis.__popups.pop(); return m && m.items.flatMap((i) => [i.label, ...(i.submenu ? i.submenu.items.map((s) => s.label) : [])]).filter(Boolean); }), 'three-dot popup');
      return r;
    };
    const ctxLabels = async () => {
      await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.emit('context-menu', {}, { isEditable: true, selectionText: '', linkURL: '' }));
      return g.app.evaluate(() => globalThis.__popups.pop().items.map((i) => i.label).filter(Boolean));
    };
    const keys = ['menu.tabs', 'menu.navigation', 'menu.bookmarks', 'menu.view', 'menu.edit', 'menu.newTab', 'menu.omnibox', 'menu.zoomIn', 'menu.history', 'edit.undo', 'edit.redo', 'edit.selectAll', 'toolbar.back', 'tabs.last'];
    await win.evaluate(() => { window.__updates = 0; window.guppy.tabs.onUpdate(() => window.__updates++); });
    for (const [lang, dict] of [['fr', fr], ['en', en]]) {
      const updates = await win.evaluate(() => window.__updates);
      await win.evaluate((l) => window.guppy.settings.set({ language: l }), lang);
      await until(async () => (await win.evaluate(() => window.__updates)) > updates, 'tab states refreshed in ' + lang);
      await until(async () => { const a = await appLabels(); return a.includes(dict['menu.tabs']); }, 'application menu rebuilt in ' + lang);
      const app = await appLabels();
      for (const k of keys) assert.ok(app.includes(dict[k]), `${lang} application menu: ${k} = ${dict[k]}`);
      assert.ok(app.includes(dict['tabs.n'].replace('{n}', '3')), 'tab n');
      const more = await moreLabels();
      for (const k of ['menu.newTab', 'menu.bookmarks', 'menu.history', 'menu.settings', 'menu.zoom', 'menu.zoomIn', 'menu.zoomOut', 'menu.zoomReset']) assert.ok(more.includes(dict[k]), `${lang} three-dot menu: ${k}`);
      const ctx = await ctxLabels();
      assert.deepStrictEqual(ctx, ['edit.cut', 'edit.copy', 'edit.paste', 'edit.selectAll'].map((k) => dict[k]), lang + ' context menu');
    }
    assert.strictEqual(await win.title(), 'Guppy');
  } finally {
    await g.close();
  }
});

test('I18n: main window translated live, button states stay correct', { timeout: 120000 }, async () => {
  const srv = http.createServer((q, res) => { if (q.url === '/hang') return; res.setHeader('content-type', 'text/html'); res.end('<title>Page</title>x'); });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  const g = await launchApp({ language: 'fr' });
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const ui = () => win.evaluate(() => ({
      lang: document.documentElement.lang,
      back: document.getElementById('back').title, backAria: document.getElementById('back').ariaLabel,
      forward: document.getElementById('forward').title, reload: document.getElementById('reload').title, mode: document.getElementById('reload').dataset.mode,
      home: document.getElementById('home').title, menu: document.getElementById('menu').title,
      placeholder: document.getElementById('omnibox').placeholder, omniAria: document.getElementById('omnibox').ariaLabel,
      star: document.getElementById('star').title, newtab: document.getElementById('newtab').title,
      close: document.querySelector('.tab .close')?.title,
    }));
    const check = async (lang, dict) => {
      await until(async () => (await ui()).lang === lang && (await ui()).back === dict['toolbar.back'], 'window translated to ' + lang);
      const u = await ui();
      assert.deepStrictEqual([u.back, u.backAria, u.forward, u.reload, u.home, u.menu], ['toolbar.back', 'toolbar.back', 'toolbar.forward', u.mode === 'stop' ? 'toolbar.stop' : 'toolbar.reload', 'toolbar.home', 'toolbar.menu'].map((k) => dict[k]), lang + ' toolbar');
      assert.strictEqual(u.placeholder, dict['omnibox.placeholder']);
      assert.strictEqual(u.omniAria, dict['omnibox.label']);
      assert.strictEqual(u.newtab, dict['tabs.new']);
      assert.strictEqual(u.close, dict['tabs.close']);
    };
    await until(async () => (await win.evaluate(() => window.guppy.tabs.list())).length === 1, 'first tab');
    await check('fr', fr);
    await until(() => win.evaluate(() => window.guppy.tabs.list().then((l) => !l[0].loading)), 'home loaded');
    await win.evaluate(() => { document.getElementById('omnibox').value = ''; }); // shows the French placeholder
    await win.screenshot({ path: '.athanor/screenshots/i18n-ui-fr.png' }).catch(() => {});

    // Hot switch fr -> en without reloading the window.
    await win.evaluate(() => { window.__same = true; });
    await win.evaluate(() => window.guppy.settings.set({ language: 'en' }));
    await check('en', en);
    assert.ok(await win.evaluate(() => window.__same), 'window not reloaded');

    // Star and reload/stop states stay correct across a switch (real page, bookmarked, then loading).
    const tab = (await win.evaluate(() => window.guppy.tabs.list()))[0];
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [tab.id, base + '/a']);
    await until(async () => (await win.evaluate(() => window.guppy.tabs.list()))[0].url === base + '/a' && (await win.locator('#star').isEnabled()), 'page loaded');
    const star = () => win.evaluate(() => ({ t: document.getElementById('star').title, a: document.getElementById('star').ariaLabel, p: document.getElementById('star').ariaPressed }));
    await win.locator('#star').click();
    await until(async () => (await star()).p === 'true', 'bookmarked');
    assert.strictEqual((await star()).t, en['toolbar.bookmarkRemove']);
    await win.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await check('fr', fr);
    assert.deepStrictEqual(await star(), { t: fr['toolbar.bookmarkRemove'], a: fr['toolbar.bookmarkRemove'], p: 'true' });
    await win.locator('#star').click();
    await until(async () => (await star()).p === 'false', 'unbookmarked');
    assert.strictEqual((await star()).t, fr['toolbar.bookmarkAdd']);
    // Stop mode: a page that never answers keeps the tab loading.
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [tab.id, base + '/hang']);
    await until(() => win.evaluate(() => document.getElementById('reload').dataset.mode === 'stop'), 'stop mode');
    assert.strictEqual(await win.evaluate(() => document.getElementById('reload').title), fr['toolbar.stop']);
    await win.evaluate(() => window.guppy.settings.set({ language: 'en' }));
    await check('en', en);
    assert.strictEqual(await win.evaluate(() => document.getElementById('reload').title), en['toolbar.stop']);
    await win.locator('#reload').click();
    await until(() => win.evaluate(() => document.getElementById('reload').dataset.mode === 'reload'), 'back to reload');
    assert.strictEqual(await win.evaluate(() => document.getElementById('reload').title), en['toolbar.reload']);
  } finally {
    await g.close();
    srv.closeAllConnections(); srv.close();
  }
});

// Home and error pages: fr texts only, no English-only text, hot switch without reloading the page.
test('I18n: home and error pages translated live', { timeout: 120000 }, async () => {
  const g = await launchApp({ language: 'fr' });
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const inPage = (prefix, code) => g.app.evaluate(({ webContents }, [p, c]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(p));
      return wc ? wc.executeJavaScript(c) : null;
    }, [prefix, code]);
    const snap = (prefix) => inPage(prefix, `({ lang: document.documentElement.lang, title: document.title, pending: document.documentElement.classList.contains('i18n-pending'),
      text: document.body.innerText, attrs: [...document.querySelectorAll('[placeholder],[aria-label],[title]')].map((e) => [e.placeholder, e.getAttribute('aria-label'), e.getAttribute('title')].join('|')).join('|') })`);
    const dict = { fr, en };
    // Every text of these pages must come from the current language; the other one must not leak.
    const check = async (prefix, lang, keys, label) => {
      const other = lang === 'fr' ? 'en' : 'fr';
      await until(async () => (await snap(prefix))?.lang === lang && (await snap(prefix)).title === dict[lang][keys[0]], `${label} in ${lang}`);
      const s = await snap(prefix);
      assert.strictEqual(s.pending, false, label + ' shown');
      const all = s.text + '|' + s.attrs;
      for (const k of keys.slice(1)) {
        assert.ok(all.includes(dict[lang][k]), `${label} ${lang}: ${k} in ${JSON.stringify(all)}`);
        if (dict[other][k] !== dict[lang][k]) assert.ok(!all.includes(dict[other][k]), `${label} ${lang}: no ${other} text for ${k}`);
      }
    };
    const homeKeys = ['page.home.title', 'omnibox.placeholder', 'home.empty'];
    await until(() => inPage('guppy://home', '1'), 'home page');
    await check('guppy://home', 'fr', homeKeys, 'home');
    assert.strictEqual(await inPage('guppy://home', 'typeof window.t + typeof window.i18nReady + typeof window.onLanguage'), 'functionobjectfunction');
    await inPage('guppy://home', 'window.__same = true');
    await win.evaluate(() => window.guppy.settings.set({ language: 'en' }));
    await check('guppy://home', 'en', homeKeys, 'home');
    assert.strictEqual(await inPage('guppy://home', 'window.__same'), true, 'home not reloaded');

    // Error page: network reason translated, switched live.
    const closed = await new Promise((res) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
    const tab = (await win.evaluate(() => window.guppy.tabs.list()))[0];
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [tab.id, `http://127.0.0.1:${closed}/x`]);
    await until(() => inPage('guppy://error', '1'), 'error page');
    const errKeys = ['page.error.title', 'error.heading', 'error.retry', 'error.why.refused'];
    await check('guppy://error', 'en', errKeys, 'error');
    assert.ok((await snap('guppy://error')).text.includes('ERR_CONNECTION_REFUSED'));
    await inPage('guppy://error', 'window.__same = true');
    await win.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await check('guppy://error', 'fr', errKeys, 'error');
    assert.strictEqual(await inPage('guppy://error', 'window.__same'), true, 'error not reloaded');
    assert.ok((await snap('guppy://error')).text.includes('ERR_CONNECTION_REFUSED'), 'code kept');
    // A page opened while the language is fr is shown in fr straight away (no English flash: body hidden until ready).
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [tab.id, 'guppy://home']);
    await until(() => inPage('guppy://home', '1'), 'home again');
    await check('guppy://home', 'fr', homeKeys, 'home');
  } finally {
    await g.close();
  }
});

// Bookmarks and history pages: fr only, dates in the current language, hot switch keeping the typed filter.
test('I18n: bookmarks and history pages translated live', { timeout: 120000 }, async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-'));
  const now = Date.now();
  const old = new Date(2024, 2, 5, 14, 30).getTime(); // 5 March 2024, 14:30 local
  fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify([
    { id: 'h1', title: 'Alpha today', url: 'http://localhost/alpha', visitedAt: now },
    { id: 'h2', title: 'Beta yesterday', url: 'http://localhost/beta', visitedAt: now - 86400000 },
    { id: 'h3', title: 'Gamma old', url: 'http://localhost/gamma', visitedAt: old },
  ]));
  fs.writeFileSync(path.join(dir, 'bookmarks.json'), JSON.stringify([{ id: 'b1', title: 'Fav one', url: 'http://localhost/fav', addedAt: now }]));
  const g = await launchApp({ userDataDir: dir, language: 'fr' });
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const inPage = (prefix, code) => g.app.evaluate(({ webContents }, [p, c]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(p));
      return wc ? wc.executeJavaScript(c) : null;
    }, [prefix, code]);
    const snap = (prefix) => inPage(prefix, `({ lang: document.documentElement.lang, title: document.title, pending: document.documentElement.classList.contains('i18n-pending'),
      text: document.body.innerText, attrs: [...document.querySelectorAll('[placeholder],[aria-label],[title]')].map((e) => [e.placeholder, e.getAttribute('aria-label'), e.title].join('|')).join('|'),
      filter: document.getElementById('filter')?.value, clear: document.getElementById('clear')?.textContent })`);
    const dict = { fr, en };
    const goto = async (url, prefix) => {
      const tab = (await win.evaluate(() => window.guppy.tabs.list()))[0];
      await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [tab.id, url]);
      await until(() => inPage(prefix, '1'), prefix);
    };
    const check = async (prefix, lang, keys, label) => {
      const other = lang === 'fr' ? 'en' : 'fr';
      await until(async () => (await snap(prefix))?.lang === lang && (await snap(prefix)).title === dict[lang][keys[0]], `${label} in ${lang}`);
      const s = await snap(prefix);
      assert.strictEqual(s.pending, false, label + ' shown');
      const all = s.text + '|' + s.attrs;
      for (const k of keys.slice(1)) {
        assert.ok(all.includes(dict[lang][k]), `${label} ${lang}: ${k} in ${JSON.stringify(all)}`);
        assert.ok(!all.includes(dict[other][k]), `${label} ${lang}: no ${other} text for ${k}`);
      }
      return s;
    };

    // Bookmarks
    await goto('guppy://bookmarks', 'guppy://bookmarks');
    await until(async () => (await snap('guppy://bookmarks')).text.includes('Fav one'), 'bookmark listed');
    await check('guppy://bookmarks', 'fr', ['page.bookmarks.title', 'bookmarks.remove'], 'bookmarks');
    await inPage('guppy://bookmarks', 'window.__same = true');
    await win.evaluate(() => window.guppy.settings.set({ language: 'en' }));
    await check('guppy://bookmarks', 'en', ['page.bookmarks.title', 'bookmarks.remove'], 'bookmarks');
    assert.strictEqual(await inPage('guppy://bookmarks', 'window.__same'), true, 'bookmarks not reloaded');
    // Empty state translated
    await inPage('guppy://bookmarks', 'document.querySelector("[data-act=delete]").click()');
    await until(async () => (await snap('guppy://bookmarks')).text.includes(en['bookmarks.empty']), 'empty en');
    await win.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await check('guppy://bookmarks', 'fr', ['page.bookmarks.title', 'bookmarks.empty'], 'bookmarks empty');

    // History
    await goto('guppy://history', 'guppy://history');
    const hkeys = ['page.history.title', 'history.today', 'history.yesterday', 'history.clear', 'history.filterPlaceholder', 'history.filterLabel', 'history.remove'];
    let s = await check('guppy://history', 'fr', hkeys, 'history');
    const fmt = (lang) => ({
      day: new Date(old).toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      time: new Date(old).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }),
    });
    assert.ok(s.text.toLowerCase().includes(fmt('fr').day.toLowerCase()) && s.text.includes(fmt('fr').time), 'fr date: ' + JSON.stringify([fmt('fr'), s.text]));
    assert.ok(/mars/i.test(fmt('fr').day), 'month in French');
    await win.screenshot({ path: '.athanor/screenshots/i18n-history-fr.png' }).catch(() => {});
    await win.waitForTimeout(0);
    await inPage('guppy://history', 'window.__same = true');
    // Filter and the confirmation state are kept across a switch.
    await inPage('guppy://history', `(() => { const f = document.getElementById('filter'); f.value = 'zzz'; f.dispatchEvent(new Event('input')); })()`);
    await until(async () => (await snap('guppy://history')).text.includes(fr['history.noResults']), 'no results fr');
    await inPage('guppy://history', `document.getElementById('clear').click()`);
    assert.strictEqual((await snap('guppy://history')).clear, fr['history.clearConfirm']);
    await win.evaluate(() => window.guppy.settings.set({ language: 'en' }));
    await until(async () => (await snap('guppy://history')).lang === 'en' && (await snap('guppy://history')).clear === en['history.clearConfirm'], 'confirm retranslated');
    s = await snap('guppy://history');
    assert.strictEqual(s.filter, 'zzz', 'filter kept');
    assert.ok(s.text.includes(en['history.noResults']) && !s.text.includes(fr['history.noResults']));
    assert.strictEqual(await inPage('guppy://history', 'window.__same'), true, 'history not reloaded');
    await inPage('guppy://history', `(() => { const f = document.getElementById('filter'); f.value = ''; f.dispatchEvent(new Event('input')); })()`);
    s = await until(async () => { const x = await snap('guppy://history'); return x.text.includes('Alpha today') && x; }, 'list back');
    await check('guppy://history', 'en', hkeys.filter((k) => k !== 'history.clear'), 'history');
    assert.ok(s.text.toLowerCase().includes(fmt('en').day.toLowerCase()) && s.text.includes(fmt('en').time), 'en date: ' + fmt('en').day);
  } finally {
    await g.close();
  }
});

test('I18n: settings page translated, Language card (keyboard), applies everywhere, kept after restart', { timeout: 150000 }, async () => {
  const fs = require('fs');
  const path = require('path');
  const { SHOTS_DIR } = require('../helpers/launch');
  let g = await launchApp({ language: 'en' });
  const dir = g.dir;
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const inPage = (prefix, code) => g.app.evaluate(({ webContents }, [p, c]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(p));
      return wc ? wc.executeJavaScript(c) : null;
    }, [prefix, code]);
    const tab = async () => (await win.evaluate(() => window.guppy.tabs.list())).find((x) => x.active);
    const goto = async (url) => {
      const t = await until(tab, 'active tab');
      await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [t.id, url]);
      await until(() => inPage(url, '1'), url);
    };
    const snap = () => inPage('guppy://settings', `({ lang: document.documentElement.lang, title: document.title, pending: document.documentElement.classList.contains('i18n-pending'),
      text: document.body.innerText, attrs: [...document.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')).join('|'),
      opts: [...document.querySelectorAll('#language option')].map((o) => o.textContent), value: document.getElementById('language').value,
      status: document.getElementById('status').textContent, bad: document.getElementById('status').classList.contains('bad'), engine: document.querySelector('input[name=engine]:checked')?.value })`);
    const keys = ['page.settings.title', 'settings.engine.title', 'settings.engine.hint', 'settings.home.title', 'settings.home.hint', 'settings.save', 'settings.default', 'settings.startup.title', 'settings.restore', 'settings.language.title', 'settings.language.hint'];
    const checkLang = async (lang, label) => {
      const [d, o] = lang === 'fr' ? [fr, en] : [en, fr];
      const s = await until(async () => { const x = await snap(); return x?.lang === lang && x.title === d['page.settings.title'] && x; }, `${label} in ${lang}`);
      assert.strictEqual(s.pending, false);
      const all = s.text + '|' + s.attrs;
      for (const k of keys.slice(1)) {
        assert.ok(all.includes(d[k]), `${label} ${lang}: ${k}`);
        if (lang === 'fr') assert.ok(!all.includes(o[k]), `${label}: no English text for ${k}`);
      }
      assert.strictEqual(s.value, lang);
      return s;
    };

    await goto('guppy://settings');
    let s = await checkLang('en', 'settings');
    assert.deepStrictEqual(s.opts, ['English', 'Fran\u00e7ais'], 'native names');
    await inPage('guppy://settings', 'window.__same = true');

    // Keyboard: focus the select, Arrow Down changes the value
    assert.strictEqual(await inPage('guppy://settings', `(() => { const l = document.getElementById('language'); l.focus(); return document.activeElement === l; })()`), true, 'select focusable');
    await g.app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://settings'));
      wc.focus();
      for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'Down' });
    });
    await until(async () => (await win.evaluate(() => window.guppy.settings.get())).language === 'fr', 'language saved by keyboard');
    s = await checkLang('fr', 'settings');
    await until(async () => (await snap()).status === fr['settings.saved'], 'saved in French');
    assert.strictEqual(await inPage('guppy://settings', 'window.__same'), true, 'settings not reloaded');
    let b64;
    await until(async () => {
      try { b64 = await g.app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://settings')).capturePage()).toPNG().toString('base64')); return b64.length > 30000; } catch { return false; } // a blank capture is tiny: retry until painted
    }, 'settings capture');
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOTS_DIR, 'i18n-settings-fr.png'), Buffer.from(b64, 'base64'));

    // Window, menu and other pages follow
    assert.strictEqual(await win.locator('#omnibox').getAttribute('placeholder'), fr['omnibox.placeholder']);
    const menu = () => g.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map((i) => i.label));
    await until(async () => (await menu()).includes(fr['menu.tabs']), 'menu in French');
    await goto('guppy://bookmarks');
    await until(async () => (await inPage('guppy://bookmarks', 'document.title')) === fr['page.bookmarks.title'], 'bookmarks in French');

    // Rejected value: message translated too, then back to English by mouse-less script change
    await goto('guppy://settings');
    await inPage('guppy://settings', `(() => { const h = document.getElementById('homepage'); h.value = 'javascript:alert(1)'; document.getElementById('home-form').requestSubmit(); })()`);
    await until(async () => { const x = await snap(); return x.bad && x.status === fr['settings.rejected']; }, 'rejection in French');
    await inPage('guppy://settings', `(() => { const l = document.getElementById('language'); l.value = 'en'; l.dispatchEvent(new Event('change')); })()`);
    s = await checkLang('en', 'settings');
    await until(async () => (await snap()).status === en['settings.saved'], 'saved in English');
    assert.strictEqual(await win.locator('#omnibox').getAttribute('placeholder'), en['omnibox.placeholder']);
    await until(async () => (await menu()).includes(en['menu.tabs']), 'menu in English');

    // Choose French again, relaunch on the same profile
    await inPage('guppy://settings', `(() => { const l = document.getElementById('language'); l.value = 'fr'; l.dispatchEvent(new Event('change')); })()`);
    await until(async () => (await win.evaluate(() => window.guppy.settings.get())).language === 'fr', 'fr stored');
  } finally {
    await g.close();
  }
  g = await launchApp({ userDataDir: dir });
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    assert.strictEqual((await win.evaluate(() => window.guppy.i18n.get())).lang, 'fr', 'language kept');
    assert.strictEqual(await until(() => win.locator('#omnibox').getAttribute('placeholder'), 'placeholder'), fr['omnibox.placeholder']);
    // Search engine, home and session restoration still work
    const settings = await win.evaluate(() => window.guppy.settings.get());
    assert.deepStrictEqual([settings.searchEngine, settings.homepage, settings.restoreTabs], ['duckduckgo', 'guppy://home', true]);
    const t = await until(async () => (await win.evaluate(() => window.guppy.tabs.list())).find((x) => x.active), 'tab');
    assert.ok(t.url.startsWith('guppy://'), 'restored tab: ' + t.url);
  } finally {
    await g.close();
  }
});
