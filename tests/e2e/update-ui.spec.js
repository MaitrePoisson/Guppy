// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
const emitter = (g) => (name, arg) => invokeIn(g.ui, 'test_update_event', { name, arg });
const installs = (g) => invokeIn(g.ui, 'test_log', { kind: 'update-install' }).then((l) => l.length);
const CAUSES = {
  en: { offline: 'No connection: Guppy will try again later', timeout: 'The update server took too long to answer: Guppy will try again later', server: 'The update server had a problem: Guppy will try again later', signature: 'The update could not be verified and was not installed', interrupted: 'The download was interrupted: Guppy will try again later', install: 'The update could not be installed: Guppy keeps running the current version', other: 'The update failed: Guppy will try again later' },
  fr: { offline: 'Pas de connexion : Guppy r\u00e9essaiera plus tard', timeout: 'Le serveur de mises \u00e0 jour met trop de temps \u00e0 r\u00e9pondre : Guppy r\u00e9essaiera plus tard', server: 'Le serveur de mises \u00e0 jour a rencontr\u00e9 un probl\u00e8me : Guppy r\u00e9essaiera plus tard', signature: 'La mise \u00e0 jour n\'a pas pu \u00eatre v\u00e9rifi\u00e9e et n\'a pas \u00e9t\u00e9 install\u00e9e', interrupted: 'Le t\u00e9l\u00e9chargement a \u00e9t\u00e9 interrompu : Guppy r\u00e9essaiera plus tard', install: 'La mise \u00e0 jour n\'a pas pu \u00eatre install\u00e9e : Guppy continue avec la version actuelle', other: 'La mise \u00e0 jour a \u00e9chou\u00e9 : Guppy r\u00e9essaiera plus tard' },
};
const RAW = { offline: 'offline', timeout: 'timed out', server: 'server error', signature: 'invalid signature', interrupted: 'interrupted', install: 'raw install', other: 'raw other' };
const fake = { GUPPY_TEST_UPDATER: 'fake' };

test('Update UI: available, downloading, ready (confirmation, install), error, setting', { timeout: 150000 }, async () => {
  const g = await launchApp({ env: fake });
  try {
    const win = g.ui;
    const emit = emitter(g);
    const btn = win.locator('#update');
    const live = () => win.locator('#update-live').textContent();
    const hidden = () => win.evaluate(() => document.getElementById('update').hidden);
    const status = () => win.evaluate(() => window.guppy.update.get()).then((s) => s.status);
    const answer = (ok) => win.evaluate((v) => { window.confirm = async (message) => { (window.__asked ??= []).push(message); return v; }; }, ok);
    const asked = () => win.evaluate(() => window.__asked ?? []);
    await answer(true);

    await until(async () => (await status()) === 'idle', 'idle state');
    assert.strictEqual(await hidden(), true);
    assert.strictEqual(await win.locator('#update-live').getAttribute('aria-live'), 'polite');

    await emit('checking-for-update');
    await sleep(200);
    assert.strictEqual(await hidden(), true, 'hidden while checking');
    await emit('update-available', { version: '9.9.9' });
    await until(async () => !(await hidden()), 'button visible');
    assert.strictEqual((await btn.textContent()).trim(), 'Update available');
    assert.strictEqual(await live(), 'Update available');
    assert.strictEqual(await btn.getAttribute('aria-disabled'), 'false');
    await answer(false);
    await btn.click();
    await until(async () => (await asked()).length === 1, 'confirmation before the download');
    await sleep(300);
    assert.strictEqual((await invokeIn(win, 'test_log', { kind: 'update-download' })).length, 0, 'nothing is downloaded without consent');
    assert.strictEqual(await status(), 'available');
    await answer(true);

    await emit('download-progress', { percent: 41.6 });
    await until(async () => (await btn.textContent()).trim() === 'Downloading 42%', 'progress');
    await emit('download-progress', { percent: 77 });
    await until(async () => (await btn.textContent()).trim() === 'Downloading 77%', 'progress 2');
    assert.strictEqual(await live(), 'Downloading update', 'announced once, not per percent');

    await emit('update-downloaded', { version: '9.9.9' });
    await until(async () => (await btn.textContent()).trim() === 'Restart to update', 'ready');
    assert.strictEqual(await live(), 'Restart to update');
    await g.screenshot('tauri-update-ready');
    await answer(false);
    await btn.click();
    await until(async () => (await asked()).length === 2, 'confirmation shown');
    assert.match((await asked())[1], /restart to install the update/);
    await sleep(300);
    assert.strictEqual(await installs(g), 0);
    await answer(true);
    await btn.click();
    await until(async () => (await installs(g)) === 1, 'install called');
    await until(async () => (await btn.textContent()).trim() === 'Installing\u2026', 'installing shown');
    assert.strictEqual(await status(), 'installing');
    assert.strictEqual(await btn.getAttribute('aria-disabled'), 'true');
    assert.strictEqual(await live(), 'Installing\u2026');
    assert.strictEqual(await invokeIn(win, 'update_install'), false);
    await btn.click({ force: true });
    await sleep(300);
    assert.strictEqual(await installs(g), 1, 'a second install is refused');
    assert.strictEqual(await status(), 'installing');
    await g.screenshot('tauri-update-installing');

    await win.evaluate(() => window.guppy.settings.set({ autoUpdate: false }));
    await until(hidden, 'hidden when disabled');
    assert.strictEqual(await status(), 'disabled');
    await win.evaluate(() => window.guppy.settings.set({ autoUpdate: true }));
    await until(async () => (await status()) === 'idle', 'enabled again');
    await sleep(600);

    await emit('error', { message: 'network down\nstack line' });
    await until(async () => !(await hidden()), 'error shown');
    assert.strictEqual(await btn.getAttribute('title'), 'The update failed: Guppy will try again later\nnetwork down');
    assert.strictEqual(await btn.evaluate((b) => b.classList.contains('error')), true);
    assert.strictEqual((await win.evaluate(() => window.guppy.update.get())).kind, 'other');
    await g.screenshot('tauri-update-error');
    await btn.click();
    await until(hidden, 'error dismissed');
    await emit('update-not-available');
    await emit('error', { kind: 'offline', message: 'ignored' });
    await until(async () => !(await hidden()), 'typed error shown');
    assert.deepStrictEqual(await win.evaluate(() => window.guppy.update.get()).then(({ error, kind }) => ({ error, kind })), { error: 'offline', kind: 'offline' });
    await btn.click();
    await until(hidden, 'typed error dismissed');
    assert.strictEqual(await live(), '');
    assert.strictEqual(await installs(g), 1);
    const causes = async (lang) => {
      for (const kind of Object.keys(CAUSES[lang])) {
        await emit('update-not-available');
        await emit('error', { kind, message: RAW[kind] });
        await until(async () => (await btn.getAttribute('title')) === `${CAUSES[lang][kind]}\n${RAW[kind]}`, `${lang} message for ${kind}`);
        await until(async () => (await live()) === CAUSES[lang][kind], `${lang} announcement for ${kind}`);
        assert.strictEqual((await btn.textContent()).trim(), lang === 'fr' ? '\u00c9chec de la mise \u00e0 jour' : 'Update failed');
      }
    };
    await causes('en');
    await btn.click();
    await until(hidden, 'last cause dismissed');
    await win.evaluate(() => window.__TAURI__.event.emit('update:state', { status: 'error', error: 'raw weird', kind: 'weird' }));
    await until(async () => (await btn.getAttribute('title')) === `${CAUSES.en.other}\nraw weird`, 'unknown kind reads as other');
    await btn.click();
    await until(hidden, 'unknown kind dismissed');

    await emit('update-available', { version: '10.0.0' });
    await until(async () => !(await hidden()), 'available again');
    await win.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await until(async () => (await btn.textContent()).trim() === 'Mise \u00e0 jour disponible', 'French button');
    assert.strictEqual(await live(), 'Mise \u00e0 jour disponible');
    await causes('fr');
  } finally {
    await g.close();
  }
});

test('Update UI: settings checkbox applies at once', { timeout: 120000 }, async () => {
  const g = await launchApp({ env: fake });
  try {
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const page = await g.page('guppy.localhost/settings');
    await until(() => page.evaluate("window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))").catch(() => false), 'settings translated');
    await until(() => page.evaluate('document.getElementById("autoUpdate").checked'), 'checked by default');
    assert.strictEqual(await page.evaluate('document.querySelector("label.opt [data-i18n=\\"settings.update.auto\\"]").textContent'), 'Check for updates automatically');
    const state = () => g.ui.evaluate(() => window.guppy.update.get()).then((s) => s.status);
    await page.evaluate('document.getElementById("autoUpdate").click()');
    await until(async () => (await state()) === 'disabled', 'disabled at once');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(g.dir, 'settings.json'), 'utf8')).autoUpdate, false);
    await until(() => page.evaluate('document.getElementById("status").textContent === "Saved."'), 'saved');
    await page.evaluate('window.scrollTo(0, 99999)');
    await sleep(500);
    await g.screenshot('tauri-update-settings', page);
    await page.evaluate('document.getElementById("autoUpdate").click()');
    await until(async () => (await state()) === 'idle', 'enabled again');
  } finally {
    await g.close();
  }
});

test('Update UI: the state is shared by two windows', { timeout: 120000 }, async () => {
  const g = await launchApp({ env: fake });
  try {
    const emit = emitter(g);
    await emit('update-downloaded', { version: '9.9.9' });
    assert.strictEqual(await invokeIn(g.ui, 'test_shortcut', { chord: 'ctrl+n', window: 1 }), true);
    const second = await until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if (await invokeIn(page, 'window_id').catch(() => 0) === 2) return page;
      }
      return null;
    }, 'second window', 20000);
    await g.ui.evaluate(() => { window.__seen = []; window.guppy.update.onState((x) => window.__seen.push(x.status + ':' + (x.progress ?? ''))); });
    const text = (page) => page.evaluate(() => (document.getElementById('update').hidden ? '' : document.querySelector('#update span').textContent.trim()));
    await until(async () => (await text(second)) === 'Restart to update', 'ready shown at once in the new window');
    await until(async () => { await emit('download-progress', { percent: 50 }); return (await text(g.ui)) === 'Downloading 50%' && (await text(second)) === 'Downloading 50%'; }, 'both windows follow: ' + JSON.stringify([await text(g.ui), await text(second), await second.evaluate(() => window.guppy.update.get()), await g.ui.evaluate(() => window.__seen), await second.evaluate(() => [location.href, window.__TAURI__.webview.getCurrentWebview().label])]));
    await emit('update-downloaded', { version: '9.9.9' });
    await until(async () => (await text(g.ui)) === 'Restart to update' && (await text(second)) === 'Restart to update', 'both ready');
  } finally {
    await g.close();
  }
});

function feedServer({ failDownload = false } = {}) {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    if (req.url.endsWith('/releases/latest')) {
      const base = `http://127.0.0.1:${server.address().port}`;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ tag_name: 'v9.9.9', assets: [{ name: 'GuppySetup.exe', browser_download_url: `${base}/GuppySetup.exe`, size: 2048, digest: `sha256:${'0'.repeat(64)}` }] }));
    } else if (failDownload) {
      res.statusCode = 404;
      res.end();
    } else {
      res.end(Buffer.alloc(2048, 1));
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}/releases/latest` })));
}

test('Update UI: the real feed offers a release and refuses a package whose SHA-256 is wrong', { timeout: 120000 }, async () => {
  const feed = await feedServer();
  const g = await launchApp({ env: { GUPPY_UPDATE_URL: feed.url, GUPPY_UPDATE_DELAY_MS: '1500' } });
  try {
    await until(async () => (await g.ui.evaluate(() => window.guppy.update.get())).status === 'available', 'offered after the check', 30000);
    assert.deepStrictEqual(feed.hits.filter((u) => u.endsWith('.exe')), []);
    assert.strictEqual(await invokeIn(g.ui, 'update_install'), true);
    await until(async () => (await g.ui.evaluate(() => window.guppy.update.get())).status === 'error', 'error after the download', 30000);
    const state = await g.ui.evaluate(() => window.guppy.update.get());
    assert.strictEqual(state.kind, 'signature');
    assert.strictEqual(state.error, 'invalid signature');
    assert.strictEqual(await g.ui.evaluate(() => document.getElementById('update').hidden), false);
    assert.strictEqual(feed.hits.filter((u) => u.endsWith('/releases/latest')).length, 1);
    await g.screenshot('tauri-update-real-feed-error');
  } finally {
    await g.close();
    feed.server.close();
  }
});

test('Update UI: the settings page reads and checks the update, receives its state, never installs it', { timeout: 120000 }, async () => {
  const g = await launchApp({ env: fake });
  try {
    const emit = emitter(g);
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const page = await until(async () => g.page('guppy.localhost/settings').catch(() => null), 'settings page');
    await until(() => page.evaluate(() => !!window.guppyInternal?.update), 'update bridge in the page');
    const seen = () => page.evaluate(() => window.__states ?? []);
    await page.evaluate(() => { window.__states = []; return window.guppyInternal.update.onState((s) => window.__states.push(s)).ready; });
    assert.strictEqual((await page.evaluate(() => window.guppyInternal.update.get())).status, 'idle');
    assert.strictEqual((await page.evaluate(() => window.guppyInternal.update.get())).checkedAt, undefined, 'omitted before the first check');
    const before = Date.now();
    assert.strictEqual((await page.evaluate(() => window.guppyInternal.update.check())).status, 'checking');
    await emit('update-not-available');
    const idle = await until(async () => (await seen()).find((s) => s.status === 'idle' && s.checkedAt), 'idle state with checkedAt pushed to the page');
    assert.ok(idle.checkedAt >= before - 1000 && idle.checkedAt <= Date.now() + 1000, 'wall clock milliseconds');
    await emit('error', { kind: 'offline', message: 'x' });
    const failed = await until(async () => (await seen()).find((s) => s.status === 'error'), 'error pushed to the page');
    assert.strictEqual(failed.checkedAt, idle.checkedAt, 'a failure keeps the last successful check');
    assert.strictEqual(await invokeIn(page, 'update_install').then(() => 'ok', () => 'refused'), 'refused');
  } finally {
    await g.close();
  }
});

test('Update UI: the settings page shows a Check now button and a live status line', { timeout: 120000 }, async () => {
  const g = await launchApp({ env: fake });
  try {
    const emit = emitter(g);
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const page = await until(async () => g.page('guppy.localhost/settings').catch(() => null), 'settings page');
    await until(() => page.evaluate("window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))").catch(() => false), 'settings translated');
    const line = () => page.evaluate(() => document.getElementById('update-status').textContent);
    const off = () => page.evaluate(() => document.getElementById('update-check').getAttribute('aria-disabled') === 'true');
    const shows = (text, label) => until(async () => (await line()) === text, `${label}: "${text}"`);
    assert.strictEqual(await page.evaluate(() => document.getElementById('update-status').getAttribute('aria-live')), 'polite');
    assert.strictEqual(await page.evaluate(() => document.getElementById('update-check').textContent), 'Check now');
    await shows('', 'first');
    assert.strictEqual(await off(), false);
    await page.evaluate(() => document.getElementById('update-check').click());
    await shows('Checking\u2026', 'checking');
    assert.strictEqual(await off(), true);
    await emit('update-not-available');
    await until(async () => /^Up to date \(checked .+\)$/.test(await line()), 'up to date with a time');
    assert.strictEqual(await off(), false);
    await emit('update-available', { version: '9.9.9' });
    await shows('Update 9.9.9 available', 'available');
    assert.strictEqual(await off(), true);
    await emit('download-progress', { percent: 40 });
    await shows('Downloading 40%', 'downloading');
    assert.strictEqual(await off(), true);
    await emit('update-downloaded');
    await shows('Restart to update', 'ready');
    assert.strictEqual(await off(), true);
    await emit('update-not-available');
    await until(async () => /^Up to date/.test(await line()), 'back to idle');
    const manualError = async (kind) => {
      await until(async () => !(await off()), 'button usable');
      await page.evaluate(() => document.getElementById('update-check').click());
      await shows('Checking\u2026', 'checking before ' + kind);
      await emit('error', { kind, message: RAW[kind] });
    };
    for (const kind of Object.keys(CAUSES.en)) {
      await manualError(kind);
      await shows(`Update failed: ${CAUSES.en[kind]}`, kind);
    }
    await manualError('unheard-of');
    await shows(`Update failed: ${CAUSES.en.other}`, 'unknown kind');
    await g.ui.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await until(async () => (await line()) === `\u00c9chec de la mise \u00e0 jour\u00a0: ${CAUSES.fr.other}`, 'French');
    assert.strictEqual(await page.evaluate(() => document.getElementById('update-check').textContent), 'V\u00e9rifier maintenant');
    await emit('update-not-available');
    await until(async () => /^\u00c0 jour \(v\u00e9rifi\u00e9 \u00e0 .+\)$/.test(await line()), 'up to date in French');
    await g.ui.evaluate(() => window.guppy.settings.set({ language: 'en' }));
    await until(async () => (await page.evaluate(() => document.getElementById('update-check').textContent)) === 'Check now', 'English again');
    await page.evaluate('document.getElementById("autoUpdate").click()');
    await shows('Updates are turned off', 'turned off');
    assert.strictEqual(await off(), true);
    await page.evaluate('document.getElementById("autoUpdate").click()');
    await until(async () => !(await off()), 'enabled again');
    await page.evaluate(() => document.getElementById('update-check').scrollIntoView({ block: 'center' }));
    await g.screenshot('tauri-update-settings-status', page);
  } finally {
    await g.close();
  }
});

test('Update UI: a feed with no release is not an error', { timeout: 120000 }, async () => {
  const hits = [];
  const server = http.createServer((req, res) => { hits.push(req.url); res.statusCode = 404; res.end(); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const g = await launchApp({ env: { GUPPY_UPDATE_URL: `http://127.0.0.1:${server.address().port}/releases/latest`, GUPPY_UPDATE_DELAY_MS: '1500' } });
  try {
    await until(() => hits.length > 0, 'the feed was asked', 30000);
    await sleep(1000);
    assert.strictEqual((await g.ui.evaluate(() => window.guppy.update.get())).status, 'idle');
  } finally {
    await g.close();
    server.close();
  }
});

test('Update UI: the setting off means no button and no network request', { timeout: 120000 }, async () => {
  const feed = await feedServer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-update-off-'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ autoUpdate: false }));
  const g = await launchApp({ userDataDir: dir, env: { GUPPY_UPDATE_URL: feed.url, GUPPY_UPDATE_DELAY_MS: '500' } });
  try {
    await sleep(3000);
    assert.strictEqual((await g.ui.evaluate(() => window.guppy.update.get())).status, 'disabled');
    assert.strictEqual(await g.ui.evaluate(() => document.getElementById('update').hidden), true);
    assert.deepStrictEqual(feed.hits, []);
    await g.ui.evaluate(() => window.guppy.update.check());
    await sleep(500);
    assert.deepStrictEqual(feed.hits, []);
  } finally {
    await g.close();
    feed.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
