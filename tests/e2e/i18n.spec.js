// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { launchApp } = require('../helpers/launch');
const en = require('../../src/i18n/locales/en.json');
const frDict = require('../../src/i18n/locales/fr.json');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}


const invoke = (page, command, args) => page.evaluate(([c, a]) => window.__TAURI__.core.invoke(c, a).then((v) => ({ ok: v }), (e) => ({ err: String(e) })), [command, args]);

test('i18n_get answers the current or a previewed language and settings_set emits i18n:changed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-i18n-'));
  const g = await launchApp({ userDataDir: dir, language: 'fr' });
  try {
    await g.ui.evaluate(() => { window.__i18nEvents = []; return window.__TAURI__.event.listen('i18n:changed', (e) => window.__i18nEvents.push(e.payload.lang)); });
    const fr = (await invoke(g.ui, 'i18n_get', {})).ok;
    assert.equal(fr.lang, 'fr');
    assert.notEqual(fr.messages['toolbar.back'], 'Back');
    assert.deepEqual(fr.languages.map((l) => l.code), ['en', 'fr']);
    const en = (await invoke(g.ui, 'i18n_get', { lang: 'en' })).ok;
    assert.equal(en.messages['toolbar.back'], 'Back');
    assert.equal((await invoke(g.ui, 'i18n_get', {})).ok.lang, 'fr', 'a preview stores nothing');
    assert.equal((await invoke(g.ui, 'i18n_get', { lang: 'klingon' })).err, 'invalid language');
    await invoke(g.ui, 'settings_set', { patch: { searchEngine: 'google' } });
    await invoke(g.ui, 'settings_set', { patch: { language: 'en' } });
    await invoke(g.ui, 'settings_set', { patch: { language: 'en' } });
    for (let i = 0; i < 50 && !(await g.ui.evaluate(() => window.__i18nEvents.length)); i++) await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(await g.ui.evaluate(() => window.__i18nEvents), ['en'], 'one event, only for the real change');
    assert.equal((await invoke(g.ui, 'i18n_get', {})).ok.messages['toolbar.back'], 'Back');
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a not-yet-chosen language follows the system', { timeout: 90000 }, async () => {
  const g = await launchApp({ language: null, locale: 'fr-FR' });
  try {
    assert.equal((await g.ui.evaluate(() => window.guppy.i18n.get())).lang, 'fr');
    assert.equal((await g.ui.evaluate(() => window.guppy.settings.get())).language, null);
  } finally {
    await g.close();
  }
});

test('main window translated live, button states stay correct', { timeout: 150000 }, async () => {
  const srv = http.createServer((q, res) => { if (q.url === '/hang') return; res.setHeader('content-type', 'text/html'); res.end('<title>Page</title>x'); });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const g = await launchApp({ language: 'fr' });
  try {
    const win = g.ui;
    const read = () => win.evaluate(() => ({
      lang: document.documentElement.lang,
      back: document.getElementById('back').title, backAria: document.getElementById('back').ariaLabel,
      forward: document.getElementById('forward').title, reload: document.getElementById('reload').title, mode: document.getElementById('reload').dataset.mode,
      home: document.getElementById('home').title, menu: document.getElementById('menu').title,
      placeholder: document.getElementById('omnibox').placeholder, omniAria: document.getElementById('omnibox').ariaLabel,
      newtab: document.getElementById('newtab').title,
      close: document.querySelector('.tab .close')?.title,
    }));
    const check = async (lang, dict) => {
      await until(async () => (await read()).lang === lang && (await read()).back === dict['toolbar.back'], 'window translated to ' + lang);
      const u = await read();
      assert.deepEqual([u.back, u.backAria, u.forward, u.reload, u.home, u.menu], ['toolbar.back', 'toolbar.back', 'toolbar.forward', u.mode === 'stop' ? 'toolbar.stop' : 'toolbar.reload', 'toolbar.home', 'toolbar.menu'].map((k) => dict[k]), lang + ' toolbar');
      assert.equal(u.placeholder, dict['omnibox.placeholder']);
      assert.equal(u.omniAria, dict['omnibox.label']);
      assert.equal(u.newtab, dict['tabs.new']);
      assert.equal(u.close, dict['tabs.close']);
    };
    await until(async () => (await win.evaluate(() => window.guppy.tabs.list())).length === 1, 'first tab');
    await check('fr', frDict);
    await until(() => win.evaluate(() => window.guppy.tabs.list().then((l) => !l[0].loading)), 'home loaded');
    await g.screenshot('tauri-m91-i18n-fr');

    await win.evaluate(() => { window.__same = true; });
    await win.evaluate(() => window.guppy.settings.set({ language: 'en' }));
    await check('en', en);
    assert.ok(await win.evaluate(() => window.__same), 'window not reloaded');

    const tab = (await win.evaluate(() => window.guppy.tabs.list()))[0];
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [tab.id, base + '/a']);
    await until(async () => (await win.evaluate(() => window.guppy.tabs.list()))[0].url === base + '/a' && (await win.locator('#star').isEnabled()), 'page loaded');
    const star = () => win.evaluate(() => ({ t: document.getElementById('star').title, a: document.getElementById('star').ariaLabel, p: document.getElementById('star').ariaPressed }));
    await win.locator('#star').click();
    await until(async () => (await star()).p === 'true', 'bookmarked');
    assert.equal((await star()).t, en['toolbar.bookmarkRemove']);
    await win.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await check('fr', frDict);
    assert.deepEqual(await star(), { t: frDict['toolbar.bookmarkRemove'], a: frDict['toolbar.bookmarkRemove'], p: 'true' });
    await win.locator('#star').click();
    await until(async () => (await star()).p === 'false', 'unbookmarked');
    assert.equal((await star()).t, frDict['toolbar.bookmarkAdd']);

    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [tab.id, base + '/hang']);
    await until(() => win.evaluate(() => document.getElementById('reload').dataset.mode === 'stop'), 'stop mode');
    assert.equal(await win.evaluate(() => document.getElementById('reload').title), frDict['toolbar.stop']);
    await win.evaluate(() => window.guppy.settings.set({ language: 'en' }));
    await check('en', en);
    assert.equal(await win.evaluate(() => document.getElementById('reload').title), en['toolbar.stop']);
    await win.locator('#reload').click();
    await until(() => win.evaluate(() => document.getElementById('reload').dataset.mode === 'reload'), 'back to reload');
    assert.equal(await win.evaluate(() => document.getElementById('reload').title), en['toolbar.reload']);
  } finally {
    await g.close();
    srv.closeAllConnections();
    srv.close();
  }
});
