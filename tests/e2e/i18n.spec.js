const test = require('node:test');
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
