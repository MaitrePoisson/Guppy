// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const net = require('net');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

const current = require('../../package.json').version;
const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
const emitter = (g) => (name, arg) => invokeIn(g.ui, 'test_update_event', { name, arg });
const installs = (g) => invokeIn(g.ui, 'test_log', { kind: 'update-install' }).then((l) => l.length);
const get = (page) => page.evaluate(() => window.guppy.update.get());
const fake = { GUPPY_TEST_UPDATER: 'fake' };
const quiet = { GUPPY_UPDATE_URL: 'http://127.0.0.1:9/releases/latest', GUPPY_UPDATE_DELAY_MS: '3600000' };
const LINE = (lang, cause) => (lang === 'en' ? `Update failed: ${cause}` : `\u00c9chec de la mise \u00e0 jour\u00a0: ${cause}`);
const OFFLINE = { en: 'No connection: Guppy will try again later', fr: 'Pas de connexion : Guppy r\u00e9essaiera plus tard' };
const FAILED = { en: 'Update failed', fr: '\u00c9chec de la mise \u00e0 jour' };

const watch = (page) => page.evaluate(() => {
  window.__log = [];
  window.__shown = [];
  window.guppy.update.onState((s) => window.__log.push(s.status));
  const b = document.getElementById('update');
  new MutationObserver(() => { if (!b.hidden) window.__shown.push(b.textContent.trim()); }).observe(b, { attributes: true, childList: true, subtree: true, characterData: true });
});
const log = (page) => page.evaluate(() => window.__log);
const shown = (page) => page.evaluate(() => window.__shown);
const hidden = (page) => page.evaluate(() => document.getElementById('update').hidden);
const text = (page) => page.evaluate(() => (document.getElementById('update').hidden ? '' : document.querySelector('#update span').textContent.trim()));
const live = (page) => page.evaluate(() => document.getElementById('update-live').textContent);
const title = (page) => page.evaluate(() => document.getElementById('update').title);

async function closedPort(host = '127.0.0.1') {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return `http://${host}:${port}/releases/latest`;
}

function feedServer({ version = current, delay = 0, slowPackage = false } = {}) {
  const feed = { hits: [], aborted: 0, delay };
  const TOTAL = 8 * 1024 * 1024;
  const CHUNK = 80 * 1024;
  const server = http.createServer((req, res) => {
    feed.hits.push(req.url);
    if (req.url.endsWith('/releases/latest')) {
      const body = JSON.stringify({ tag_name: `v${version}`, assets: [{ name: 'GuppySetup.exe', browser_download_url: `http://127.0.0.1:${server.address().port}/GuppySetup.exe`, size: TOTAL, digest: `sha256:${'0'.repeat(64)}` }] });
      setTimeout(() => { res.setHeader('content-type', 'application/json'); res.end(body); }, feed.delay);
      return;
    }
    if (!slowPackage) { res.statusCode = 404; return res.end(); }
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': TOTAL });
    let sent = 0;
    const timer = setInterval(() => {
      if (sent >= TOTAL) { clearInterval(timer); return res.end(); }
      res.write(Buffer.alloc(CHUNK, 1));
      sent += CHUNK;
    }, 100);
    res.on('close', () => { clearInterval(timer); if (sent < TOTAL) feed.aborted += 1; });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    feed.url = `http://127.0.0.1:${server.address().port}/releases/latest`;
    feed.close = () => new Promise((r) => { server.close(r); server.closeAllConnections(); });
    resolve(feed);
  }));
}

const settingsPages = (g) => g.pages().filter((p) => p.url().includes('guppy.localhost/settings'));
const translated = (page) => until(() => page.evaluate("window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))").catch(() => false), 'settings translated');
const line = (page) => page.evaluate(() => document.getElementById('update-status').textContent);

test('Update review: no network at start is quiet and settles (closed port, closed localhost)', { timeout: 120000 }, async () => {
  for (const host of ['127.0.0.1', 'localhost']) {
    const url = await closedPort(host);
    const g = await launchApp({ env: { GUPPY_UPDATE_URL: url, GUPPY_UPDATE_DELAY_MS: '500', GUPPY_TEST_UPDATE_TIMEOUT_MS: '6000' } });
    try {
      const errors = [];
      g.ui.on('pageerror', (e) => errors.push(String(e)));
      g.ui.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await watch(g.ui);
      await until(async () => (await log(g.ui)).includes('checking'), `check started (${host})`, 15000);
      await until(async () => (await get(g.ui)).status === 'idle', `settled (${host})`, 15000);
      const settled = await log(g.ui);
      await sleep(3000);
      assert.deepStrictEqual(await log(g.ui), settled, `the state does not flap once settled (${host})`);
      assert.ok(!settled.includes('error'), `no error banner in the background (${host}): ${settled}`);
      assert.deepStrictEqual(await shown(g.ui), [], `the button never showed (${host})`);
      assert.strictEqual(await live(g.ui), '', 'nothing announced');
      assert.strictEqual((await get(g.ui)).error, undefined);
      assert.doesNotThrow(() => process.kill(g.pid, 0), 'the application is still running');
      await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
      const page = await until(() => settingsPages(g)[0], 'settings page');
      await translated(page);
      assert.strictEqual(await line(page), '', 'no status line before any successful check');
      assert.strictEqual(await page.evaluate(() => document.getElementById('update-check').getAttribute('aria-disabled') === 'true'), false, 'Check now is usable');
      assert.deepStrictEqual(errors.filter((e) => /update/i.test(e)), [], 'no console error about updates');
    } finally {
      await g.close();
    }
  }
});

test('Update review: turning the option off during a download abandons it', { timeout: 120000 }, async () => {
  const feed = await feedServer({ version: '99.0.0', slowPackage: true });
  const g = await launchApp({ env: { GUPPY_UPDATE_URL: feed.url, GUPPY_UPDATE_DELAY_MS: '500' } });
  try {
    await watch(g.ui);
    await until(async () => (await get(g.ui)).status === 'available', 'offered', 30000);
    assert.strictEqual(await invokeIn(g.ui, 'update_install'), true);
    await until(async () => (await get(g.ui)).status === 'downloading', 'downloading', 30000);
    assert.match(await text(g.ui), /^Downloading \d+%$/);
    await sleep(400);
    const before = feed.hits.length;
    await g.ui.evaluate(() => window.guppy.settings.set({ autoUpdate: false }));
    await until(async () => (await get(g.ui)).status === 'disabled', 'disabled', 5000);
    await until(() => hidden(g.ui), 'button hidden', 5000);
    await until(() => feed.aborted >= 1, 'the package connection is closed by the application', 5000);
    assert.strictEqual(await live(g.ui), '');
    await sleep(2500);
    assert.strictEqual(feed.hits.length, before, 'no request after the option was turned off');
    const states = await log(g.ui);
    assert.deepStrictEqual([...new Set(states.slice(states.lastIndexOf('downloading') + 1))], ['disabled'], `only disabled follows the download: ${states}`);
    assert.strictEqual(await hidden(g.ui), true);
    assert.strictEqual(await invokeIn(g.ui, 'update_install'), false);
    await g.ui.evaluate(() => window.guppy.update.check());
    await sleep(500);
    assert.strictEqual(feed.hits.length, before, 'a manual check is refused while the option is off');
    assert.strictEqual((await get(g.ui)).status, 'disabled');
    await g.ui.evaluate(() => window.guppy.settings.set({ autoUpdate: true }));
    await until(() => feed.hits.length > before, 'checks again at once when turned back on', 5000);
    await g.ui.evaluate(() => window.guppy.settings.set({ autoUpdate: false }));
    await until(async () => (await get(g.ui)).status === 'disabled', 'disabled again', 5000);
  } finally {
    await g.close();
    await feed.close();
  }
});

test('Update review: a double click on Restart to update installs once', { timeout: 120000 }, async () => {
  for (const way of ['dblclick', 'burst']) {
    const g = await launchApp({ env: fake });
    try {
      const btn = g.ui.locator('#update');
      await g.ui.evaluate(() => { window.confirm = () => true; });
      await emitter(g)('update-downloaded', { version: '9.9.9' });
      await until(async () => (await text(g.ui)) === 'Restart to update', 'ready');
      if (way === 'dblclick') await btn.dblclick();
      else await btn.evaluate((b) => { b.click(); b.click(); b.click(); });
      await until(async () => (await installs(g)) >= 1, `install called (${way})`);
      await until(async () => (await get(g.ui)).status === 'installing', 'installing');
      await sleep(600);
      assert.strictEqual(await installs(g), 1, `one installation only (${way})`);
      assert.strictEqual(await text(g.ui), 'Installing\u2026');
      assert.strictEqual(await btn.getAttribute('aria-disabled'), 'true');
      assert.strictEqual(await invokeIn(g.ui, 'update_install'), false);
      assert.strictEqual((await get(g.ui)).status, 'installing');
    } finally {
      await g.close();
    }
  }
});

test('Update review: twenty manual checks in a row neither run away nor flood the feed', { timeout: 150000 }, async () => {
  const feed = await feedServer();
  const g = await launchApp({ env: { GUPPY_UPDATE_URL: feed.url, GUPPY_UPDATE_DELAY_MS: '3600000' } });
  try {
    await watch(g.ui);
    const idle = () => until(async () => (await get(g.ui)).status === 'idle', 'back to idle', 10000);
    for (let i = 1; i <= 20; i += 1) {
      const started = await g.ui.evaluate(() => window.guppy.update.check());
      assert.strictEqual(started.status, 'checking', `check #${i} starts at once`);
      await idle();
    }
    assert.strictEqual(feed.hits.length, 20, 'one request per manual check, no more');
    await sleep(1500);
    assert.strictEqual(feed.hits.length, 20, 'nothing asks again by itself');
    const states = await log(g.ui);
    assert.ok(!states.includes('error') && !states.includes('available'), `no error or update: ${states}`);
    assert.deepStrictEqual([...new Set(states)].sort(), ['checking', 'idle']);
    const last = await get(g.ui);
    assert.strictEqual(last.status, 'idle');
    assert.ok(Math.abs(last.checkedAt - Date.now()) < 60000, 'checkedAt is the last check');
    assert.deepStrictEqual(await shown(g.ui), [], 'the button never showed');

    feed.delay = 800;
    const before = feed.hits.length;
    await g.ui.evaluate(() => Promise.all(Array.from({ length: 20 }, () => window.guppy.update.check())));
    await idle();
    assert.strictEqual(feed.hits.length - before, 1, 'twenty simultaneous calls start one check');

    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const page = await until(() => settingsPages(g)[0], 'settings page');
    await translated(page);
    await until(async () => /^Up to date \(checked .+\)$/.test(await line(page)), 'up to date line');
    const base = feed.hits.length;
    await page.evaluate(() => { const b = document.getElementById('update-check'); for (let i = 0; i < 20; i += 1) b.click(); });
    await until(async () => (await line(page)) === 'Checking\u2026', 'checking line');
    assert.strictEqual(await page.evaluate(() => document.getElementById('update-check').getAttribute('aria-disabled') === 'true'), true);
    await idle();
    await until(async () => /^Up to date \(checked .+\)$/.test(await line(page)), 'up to date line again');
    assert.strictEqual(await page.evaluate(() => document.getElementById('update-check').getAttribute('aria-disabled') === 'true'), false);
    assert.strictEqual(feed.hits.length - base, 1, 'twenty clicks on Check now start one check');
    await sleep(1500);
    assert.strictEqual(feed.hits.length - base, 1);
  } finally {
    await g.close();
    await feed.close();
  }
});

test('Update review: several windows, one of them private, show the same state', { timeout: 150000 }, async () => {
  const g = await launchApp({ env: quiet });
  try {
    const emit = emitter(g);
    await emit('update-downloaded', { version: '9.9.9' });
    assert.strictEqual(await invokeIn(g.ui, 'test_private_window'), 2);
    assert.strictEqual(await invokeIn(g.ui, 'test_shortcut', { chord: 'ctrl+n', window: 1 }), true);
    const uiOf = (id) => until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if (await invokeIn(page, 'window_id').catch(() => 0) === id) return page;
      }
      return null;
    }, `window ${id}`, 20000);
    const uis = [g.ui, await uiOf(2), await uiOf(3)];
    for (const ui of uis.slice(1)) await until(async () => (await text(ui)) === 'Restart to update', 'a window opened later shows the current state', 10000);
    await uis[0].evaluate(() => window.guppy.tabs.create('guppy://settings'));
    await uis[1].evaluate(() => window.guppy.tabs.create('guppy://settings'));
    await until(() => settingsPages(g).length === 2, 'two settings pages', 20000);
    const pages = settingsPages(g);
    for (const p of pages) await translated(p);
    const same = async (button, status, label) => {
      await until(async () => {
        const texts = await Promise.all(uis.map(text));
        const lines = await Promise.all(pages.map(line));
        return texts.every((t) => t === button) && lines.every((l) => status instanceof RegExp ? status.test(l) : l === status);
      }, `${label}: ${JSON.stringify([await Promise.all(uis.map(text)), await Promise.all(pages.map(line))])}`, 8000);
    };
    await same('Restart to update', 'Restart to update', 'ready');
    await emit('download-progress', { percent: 50 });
    await same('Downloading 50%', 'Downloading 50%', 'downloading');
    await emit('update-available', { version: '10.0.0' });
    await same('Update available', 'Update 10.0.0 available', 'available');
    await emit('error', { kind: 'offline', message: 'offline' });
    await same(FAILED.en, LINE('en', OFFLINE.en), 'error');
    assert.deepStrictEqual(await Promise.all(uis.map(title)), Array(3).fill(`${OFFLINE.en}\noffline`));
    assert.deepStrictEqual(await Promise.all(uis.map(live)), Array(3).fill(OFFLINE.en));
    await uis[1].evaluate(() => window.guppy.settings.set({ autoUpdate: false }));
    await same('', 'Updates are turned off', 'disabled');
    assert.deepStrictEqual(await Promise.all(uis.map(live)), ['', '', '']);
    await uis[2].evaluate(() => window.guppy.settings.set({ autoUpdate: true }));
    await same('', /^(Up to date \(checked .+\)|Checking\u2026)$/, 'enabled again');
    await emit('update-not-available');
    await same('', /^Up to date \(checked .+\)$/, 'up to date');
  } finally {
    await g.close();
  }
});

test('Update review: a language change during an error translates everything without a reload', { timeout: 120000 }, async () => {
  const g = await launchApp({ env: quiet });
  try {
    const emit = emitter(g);
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const page = await until(() => settingsPages(g)[0], 'settings page');
    await translated(page);
    await g.ui.evaluate(() => { window.__marker = 'same document'; });
    await page.evaluate(() => { window.__marker = 'same document'; });
    await emit('error', { kind: 'offline', message: 'offline' });
    await until(async () => (await live(g.ui)) === OFFLINE.en && (await line(page)) === LINE('en', OFFLINE.en), 'English error');
    const check = async (lang) => {
      await until(async () => (await title(g.ui)) === `${OFFLINE[lang]}\noffline`, `${lang} tooltip`);
      await until(async () => (await live(g.ui)) === OFFLINE[lang], `${lang} announcement`);
      await until(async () => (await line(page)) === LINE(lang, OFFLINE[lang]), `${lang} settings line`);
      assert.strictEqual(await text(g.ui), FAILED[lang]);
      assert.strictEqual(await g.ui.evaluate(() => document.getElementById('update').classList.contains('error')), true);
      assert.strictEqual(await g.ui.evaluate(() => window.__marker), 'same document', 'the toolbar was not reloaded');
      assert.strictEqual(await page.evaluate(() => window.__marker), 'same document', 'the settings page was not reloaded');
    };
    await g.ui.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await check('fr');
    await g.ui.evaluate(() => window.guppy.settings.set({ language: 'en' }));
    await check('en');
    await g.ui.locator('#update').click();
    await until(() => hidden(g.ui), 'dismissed');
    assert.strictEqual(await live(g.ui), '');
    await g.ui.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await until(async () => (await line(page)) === LINE('fr', OFFLINE.fr), 'settings line follows while dismissed');
    await sleep(300);
    assert.strictEqual(await hidden(g.ui), true, 'a dismissed error stays dismissed after a language change');
    assert.strictEqual(await live(g.ui), '', 'nothing is announced again for a dismissed error');
  } finally {
    await g.close();
  }
});

test('Update review: a scheduled check does not erase an error that is shown for a minute', { timeout: 120000 }, async () => {
  const feed = await feedServer();
  const g = await launchApp({ env: { GUPPY_UPDATE_URL: feed.url, GUPPY_UPDATE_DELAY_MS: '20000' } });
  try {
    assert.strictEqual(feed.hits.length, 0, 'precondition: the scheduled check has not run yet');
    await watch(g.ui);
    await emitter(g)('error', { kind: 'other', message: 'raw' });
    await until(async () => (await get(g.ui)).status === 'error' && !(await hidden(g.ui)), 'error shown');
    await sleep(26000);
    assert.strictEqual(feed.hits.length, 0, 'the scheduled check waits while the error is shown');
    assert.strictEqual((await get(g.ui)).status, 'error', `the documented minute of error was cut short by the scheduled check: ${await log(g.ui)}`);
    assert.strictEqual(await hidden(g.ui), false);
    await until(() => feed.hits.length > 0, 'the deferred check runs once the error is gone', 45000);
  } finally {
    await g.close();
    await feed.close();
  }
});
