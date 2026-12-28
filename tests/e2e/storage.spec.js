// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { launchApp } = require('../helpers/launch');

const invoke = (page, command, args) => page.evaluate(([c, a]) => window.__TAURI__.core.invoke(c, a).then((v) => ({ ok: v }), (e) => ({ err: String(e) })), [command, args]);

test('settings and history commands answer the interface and persist in the profile', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-storage-'));
  fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify([
    { id: 'h2', url: 'https://example.com/', visitedAt: 2 },
    { id: 'h1', title: 'Docs', url: 'https://example.org/docs', visitedAt: 1 },
  ]));
  const g = await launchApp({ userDataDir: dir, language: 'fr' });
  try {
    const got = await invoke(g.ui, 'settings_get');
    assert.equal(got.ok.language, 'fr');
    assert.equal(got.ok.discardAfterMinutes, 30);
    const set = await invoke(g.ui, 'settings_set', { patch: { searchEngine: 'google', discardAfterMinutes: 45 } });
    assert.equal(set.ok.searchEngine, 'google');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).discardAfterMinutes, 45);
    assert.match((await invoke(g.ui, 'settings_set', { patch: { searchEngine: 'altavista' } })).err, /invalid value for searchEngine/);
    assert.match((await invoke(g.ui, 'settings_set', { patch: { nope: 1 } })).err, /unknown setting: nope/);
    assert.equal((await invoke(g.ui, 'theme_get')).ok, 'light');
    await g.ui.evaluate(() => { window.__themes = []; window.__TAURI__.event.listen('theme:changed', (e) => window.__themes.push(e.payload)); });
    assert.equal((await invoke(g.ui, 'settings_set', { patch: { theme: 'dark' } })).ok.theme, 'dark');
    assert.match((await invoke(g.ui, 'settings_set', { patch: { theme: 'neon' } })).err, /invalid value for theme/);
    assert.equal((await invoke(g.ui, 'theme_get')).ok, 'dark');
    await invoke(g.ui, 'settings_set', { patch: { theme: 'dark', searchEngine: 'google' } });
    assert.deepEqual(await g.ui.evaluate(() => window.__themes), ['dark']);
    assert.deepEqual((await invoke(g.ui, 'history_list', {})).ok.map((h) => h.id), ['h2', 'h1']);
    assert.deepEqual((await invoke(g.ui, 'history_list', { q: 'docs' })).ok.map((h) => h.title), ['Docs']);
    assert.equal((await invoke(g.ui, 'history_remove', { id: 'h2' })).ok, true);
    assert.equal((await invoke(g.ui, 'history_remove', { id: 'h2' })).ok, false);
    await invoke(g.ui, 'history_clear');
    assert.deepEqual((await invoke(g.ui, 'history_list', {})).ok, []);
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
