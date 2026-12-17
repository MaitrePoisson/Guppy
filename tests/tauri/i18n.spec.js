const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { launchApp } = require('../helpers/tauri-launch');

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
