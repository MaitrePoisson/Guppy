const test = require('node:test');
const assert = require('node:assert');
const { launchApp, capture } = require('../helpers/launch');

test('smoke : la fenêtre s\'ouvre, sécurisée, sans erreur console', { timeout: 60000 }, async () => {
  const g = await launchApp();
  try {
    const errors = [];
    const win = await g.app.firstWindow();
    win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    win.on('pageerror', (e) => errors.push(String(e)));
    await win.waitForLoadState('load');

    const prefs = await g.app.evaluate(({ BrowserWindow }) => {
      const wp = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
      return { contextIsolation: wp.contextIsolation, nodeIntegration: wp.nodeIntegration, sandbox: wp.sandbox };
    });
    assert.strictEqual(prefs.contextIsolation, true);
    assert.strictEqual(prefs.nodeIntegration, false);
    assert.strictEqual(prefs.sandbox, true);
    assert.strictEqual(await win.title(), 'Guppy');
    assert.strictEqual(await win.evaluate(() => typeof require), 'undefined');
    assert.strictEqual(await win.evaluate(() => typeof window.guppy), 'object');

    // M3 : API settings exposée par le preload, validée côté main
    assert.strictEqual(await win.evaluate(() => typeof window.guppy.settings.get), 'function');
    assert.deepStrictEqual(await win.evaluate(() => window.guppy.settings.get()), { searchEngine: 'duckduckgo', homepage: 'guppy://home' });
    assert.strictEqual(await win.evaluate(() => window.guppy.settings.set({ searchEngine: 'bing' }).then(() => 'ok', () => 'refusé')), 'refusé');
    assert.strictEqual((await win.evaluate(() => window.guppy.settings.set({ searchEngine: 'google' }))).searchEngine, 'google');

    await capture(g, 'm1-smoke');

    assert.deepStrictEqual(errors, []);
  } finally {
    await g.close();
  }
});
