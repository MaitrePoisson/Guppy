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
