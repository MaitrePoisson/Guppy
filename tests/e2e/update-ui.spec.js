const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { launchApp, capture, SHOTS_DIR } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

// The updater is a fake EventEmitter (GUPPY_TEST_UPDATER=fake): the test plays the events of electron-updater.
test('Update UI: available, downloading, ready (confirmation, install), error, setting', { timeout: 150000 }, async () => {
  const g = await launchApp({ env: { GUPPY_TEST_UPDATER: 'fake' } });
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const emit = (name, arg) => g.app.evaluate((_a, [n, a]) => globalThis.__fakeUpdater.emit(n, a), [name, arg]);
    const installs = () => g.app.evaluate(() => globalThis.__fakeUpdater.installs.length);
    const btn = win.locator('#update');
    const live = () => win.locator('#update-live').textContent();
    const hidden = () => win.evaluate(() => document.getElementById('update').hidden);
    const dialogs = [];
    win.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });

    // Nothing to show at first: no button, no announcement.
    await until(async () => (await win.evaluate(() => window.guppy.update.get())).status === 'idle', 'idle state');
    assert.strictEqual(await hidden(), true);
    assert.strictEqual(await win.locator('#update-live').getAttribute('aria-live'), 'polite');

    await emit('checking-for-update');
    await sleep(200);
    assert.strictEqual(await hidden(), true, 'hidden while checking');
    await emit('update-available', { version: '9.9.9' });
    await until(async () => !(await hidden()), 'button visible');
    assert.strictEqual((await btn.textContent()).trim(), 'Update available');
    assert.strictEqual(await live(), 'Update available');
    await btn.click({ force: true }); // aria-disabled: nothing to do yet: no dialog, no install
    assert.strictEqual(dialogs.length + await installs(), 0);

    await emit('download-progress', { percent: 41.6 });
    await until(async () => (await btn.textContent()).trim() === 'Downloading 42%', 'progress');
    await emit('download-progress', { percent: 77 });
    await until(async () => (await btn.textContent()).trim() === 'Downloading 77%', 'progress 2');
    assert.strictEqual(await live(), 'Downloading update', 'announced once, not per percent');

    await emit('update-downloaded', { version: '9.9.9' });
    await until(async () => (await btn.textContent()).trim() === 'Restart to update', 'ready');
    assert.strictEqual(await live(), 'Restart to update');
    await capture(g, 'update-ready');
    // The confirmation can be refused: nothing installed.
    win.removeAllListeners('dialog');
    win.once('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
    await btn.click();
    await until(() => dialogs.length === 1, 'confirmation shown');
    assert.match(dialogs[0], /restart to install the update/);
    assert.strictEqual(await installs(), 0);
    win.once('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
    await btn.click();
    await until(async () => (await installs()) === 1, 'quitAndInstall called');
    assert.deepStrictEqual(await g.app.evaluate(() => globalThis.__fakeUpdater.installs[0]), [true, true]);

    // Disabled from the setting: the button goes away at once and nothing is installed any more.
    await win.evaluate(() => window.guppy.settings.set({ autoUpdate: false }));
    await until(hidden, 'hidden when disabled');
    assert.strictEqual((await win.evaluate(() => window.guppy.update.get())).status, 'disabled');
    await win.evaluate(() => window.guppy.settings.set({ autoUpdate: true }));
    await until(async () => (await win.evaluate(() => window.guppy.update.get())).status === 'idle', 'enabled again');

    // Error: short message in the title, gone after a click, back on a new error.
    await emit('error', new Error('network down\nstack line'));
    await until(async () => !(await hidden()), 'error shown');
    assert.strictEqual(await btn.getAttribute('title'), 'Update failed: network down');
    assert.strictEqual(await btn.evaluate((b) => b.classList.contains('error')), true);
    await btn.click();
    await until(hidden, 'error dismissed');
    assert.strictEqual(await live(), '');
    assert.strictEqual(await installs(), 1);

    // Language: the button and its announcement follow a live switch.
    await emit('update-available', { version: '10.0.0' });
    await until(async () => !(await hidden()), 'available again');
    await win.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await until(async () => (await btn.textContent()).trim() === 'Mise \u00e0 jour disponible', 'French button');
    assert.strictEqual(await live(), 'Mise \u00e0 jour disponible');
  } finally {
    await g.close();
  }
});

test('Update UI: settings checkbox applies at once', { timeout: 120000 }, async () => {
  const g = await launchApp({ env: { GUPPY_TEST_UPDATER: 'fake' } });
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    await win.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const inTab = (code) => g.app.evaluate(({ webContents }, c) => webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://settings')).executeJavaScript(c), code);
    await until(() => inTab("window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))").catch(() => false), 'settings translated');
    await until(() => inTab('document.getElementById("autoUpdate").checked'), 'checked by default');
    assert.strictEqual(await inTab('document.querySelector("label[class=opt] [data-i18n=\\"settings.update.auto\\"]").textContent'), 'Check for updates automatically');
    const state = () => win.evaluate(() => window.guppy.update.get()).then((s) => s.status);
    const checks = () => g.app.evaluate(() => globalThis.__fakeUpdater.listenerCount('checking-for-update')); // sanity: fake alive
    assert.strictEqual(await checks(), 1);
    await inTab('document.getElementById("autoUpdate").click()');
    await until(async () => (await state()) === 'disabled', 'disabled at once');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(g.dir, 'settings.json'), 'utf8')).autoUpdate, false);
    await until(() => inTab('document.getElementById("status").textContent === "Saved."'), 'saved');
    await inTab('window.scrollTo(0, 99999)'); // the card of the checkbox must be in the capture
    await sleep(800);
    let b64;
    await until(async () => { try { b64 = await g.app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://settings')).capturePage()).toPNG().toString('base64')); return true; } catch { return false; } }, 'capture');
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOTS_DIR, 'settings-update.png'), Buffer.from(b64, 'base64'));
    await inTab('document.getElementById("autoUpdate").click()');
    await until(async () => (await state()) === 'idle', 'enabled again');
  } finally {
    await g.close();
  }
});
