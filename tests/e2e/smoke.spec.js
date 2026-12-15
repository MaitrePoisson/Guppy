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

    await capture(g, 'm1-smoke');

    assert.deepStrictEqual(errors, []);
  } finally {
    await g.close();
  }
});
