// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { pathToFileURL } = require('url');
const { launchApp, ROOT } = require('../helpers/launch');

const FIXTURES = path.join(ROOT, 'tests', 'fixtures');
const fx = (name) => pathToFileURL(path.join(FIXTURES, name)).href;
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

function serveFixtures() {
  const server = http.createServer((request, response) => {
    const name = request.url === '/' ? 'page-a.html' : path.basename(request.url.split('?')[0]);
    const file = path.join(FIXTURES, name);
    if (!fs.existsSync(file)) {
      response.writeHead(404).end('not found');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' }).end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

const api = (g) => ({
  list: () => g.ui.evaluate(() => window.guppy.tabs.list()),
  create: (url) => g.ui.evaluate((u) => window.guppy.tabs.create(u), url),
  close: (id) => g.ui.evaluate((i) => window.guppy.tabs.close(i), id),
  activate: (id) => g.ui.evaluate((i) => window.guppy.tabs.activate(i), id),
  state: () => g.ui.evaluate(() => window.__TAURI__.core.invoke('test_state')),
  window: (action, width, height) => g.ui.evaluate((a) => window.__TAURI__.core.invoke('test_window', a), { action, width, height }),
  settings: (patch) => g.ui.evaluate((p) => window.guppy.settings.set(p), patch),
});

function fits(state, chromeLogical, label) {
  const s = state.scale;
  const chrome = Math.round(chromeLogical * s);
  const { width, height } = state.mainSize;
  const near = (a, b) => Math.abs(a - b) <= 2;
  const ui = state.webviews.find((w) => w.label === 'ui-1');
  const tabs = state.webviews.filter((w) => w.label.startsWith('tab-'));
  assert.ok(near(ui.width, width) && near(ui.height, chrome) && ui.x === 0 && ui.y === 0, `${label}: ui bounds ${JSON.stringify(ui)} in ${width}x${height}`);
  return tabs.map((t) => near(t.x, 0) && near(t.y, chrome) && near(t.width, width) && near(t.height, height - chrome) ? t.label : null).filter(Boolean);
}

async function visibleTabs(t) {
  return (await t.state()).webviews.filter((w) => w.label.startsWith('tab-') && w.visible).map((w) => w.label);
}

test('tab manager: create, activate, close, bounds, orphans', { timeout: 150000 }, async () => {
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const first = (await t.list())[0];
    assert.equal(first.url, 'guppy://home');
    assert.equal(first.active, true);

    await g.ui.evaluate(() => { window.__updates = []; window.guppy.tabs.onUpdate((l) => window.__updates.push(l)); });
    const ids = [first.id];
    for (const name of ['page-a.html', 'page-b.html', 'page-a.html', 'page-b.html']) ids.push(await t.create(fx(name)));
    assert.equal(new Set(ids).size, 5, 'ids are unique');
    let list = await t.list();
    assert.equal(list.length, 5);
    assert.deepEqual(list.filter((x) => x.active).map((x) => x.id), [ids[4]]);

    let state = await t.state();
    assert.deepEqual(state.webviews.filter((w) => w.label.startsWith('tab-')).map((w) => w.label).sort(), ids.map((i) => `tab-${i}`).sort());
    assert.ok(fits(state, 80, 'after creation').includes(`tab-${ids[4]}`));
    assert.deepEqual(await visibleTabs(t), [`tab-${ids[4]}`], 'only the new tab is visible');

    await t.activate(ids[1]);
    await until(async () => (await t.list()).find((x) => x.id === ids[1]).active, 'activation');
    state = await t.state();
    assert.ok(fits(state, 80, 'after activation').includes(`tab-${ids[1]}`));
    assert.deepEqual(await visibleTabs(t), [`tab-${ids[1]}`], 'only the activated tab is visible');

    const updates = await g.ui.evaluate(() => window.__updates);
    assert.ok(updates.length >= 5 && updates.every((u) => Array.isArray(u) && u.every((x) => 'id' in x && 'active' in x && 'url' in x)), 'tabs:update pushed');

    await t.window('size', 900, 600);
    await until(async () => fits(await t.state(), 80, 'resize').includes(`tab-${ids[1]}`), 'resize');
    await t.window('maximize');
    await until(async () => fits(await t.state(), 80, 'maximize').includes(`tab-${ids[1]}`), 'maximize');
    await t.window('fullscreen');
    await until(async () => fits(await t.state(), 80, 'fullscreen').includes(`tab-${ids[1]}`), 'fullscreen');
    await t.window('windowed');
    await until(async () => fits(await t.state(), 80, 'windowed').includes(`tab-${ids[1]}`), 'leaving fullscreen');
    await t.window('unmaximize');
    await until(async () => fits(await t.state(), 80, 'unmaximize').includes(`tab-${ids[1]}`), 'unmaximize');

    await t.settings({ bookmarksBar: true });
    await until(async () => fits(await t.state(), 112, 'bookmarks bar').includes(`tab-${ids[1]}`), 'bookmarks bar on');
    await t.settings({ bookmarksBar: false });
    await until(async () => fits(await t.state(), 80, 'bookmarks bar off').includes(`tab-${ids[1]}`), 'bookmarks bar off');

    await t.close(ids[1]);
    list = await t.list();
    assert.equal(list.length, 4);
    assert.equal(list.filter((x) => x.active).length, 1);
    assert.equal(list.find((x) => x.active).id, ids[2]);
    await until(async () => !(await t.state()).webviews.some((w) => w.label === `tab-${ids[1]}`), 'webview destroyed');

    for (const tab of await t.list()) await t.close(tab.id);
    list = await t.list();
    assert.equal(list.length, 1);
    assert.ok(!ids.includes(list[0].id));
    assert.equal(list[0].active, true);
    state = await t.state();
    assert.deepEqual(state.webviews.filter((w) => w.label.startsWith('tab-')).map((w) => w.label), [`tab-${list[0].id}`]);
    assert.deepEqual(fits(state, 80, 'after closing all'), [`tab-${list[0].id}`]);
    assert.deepEqual(await visibleTabs(t), [`tab-${list[0].id}`]);

    const bad = (fn) => fn().then(() => 'ok', () => 'rejected');
    assert.equal(await bad(() => t.close(99999)), 'rejected');
    assert.equal(await bad(() => t.activate(99999)), 'rejected');
    assert.equal(await bad(() => t.close('x')), 'rejected');
    assert.equal((await t.list()).length, 1);

    await t.create(fx('page-a.html'));
    await t.window('size', 1000, 700);
    await sleep(500);
    await g.screenshot('tauri-m83-tabs');
  } finally {
    await g.close();
  }
});

test('new windows open as tabs and an ordinary web page cannot call any command', { timeout: 90000 }, async () => {
  const { server, base } = await serveFixtures();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const id = await t.create(`${base}/popup.html`);
    const page = await g.page('/popup.html');
    await page.evaluate(() => document.getElementById('blank').click());
    await until(async () => (await t.list()).length === 3, 'target=_blank opens a tab');
    let list = await t.list();
    assert.ok(list.find((x) => x.active).url.endsWith('/page-b.html'));
    assert.notEqual(list.find((x) => x.active).id, id);

    await page.evaluate(() => window.open('/page-a.html'));
    await until(async () => (await t.list()).length === 4, 'window.open opens a tab');
    assert.ok((await t.list()).find((x) => x.active).url.endsWith('/page-a.html'));

    await page.evaluate(() => window.open('ftp://example.org/x'));
    await sleep(500);
    assert.equal((await t.list()).length, 4, 'a refused scheme opens nothing');

    const probe = await page.evaluate(async () => {
      const invoke = (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
      const defined = { __TAURI__: typeof window.__TAURI__, __TAURI_INTERNALS__: typeof window.__TAURI_INTERNALS__ };
      if (!invoke) return { defined, outcome: 'no invoke' };
      const outcomes = {};
      for (const command of ['settings_get', 'tabs_list', 'tabs_create', 'tabs_close', 'history_clear', 'bookmarks_list', 'update_get', 'window_id']) {
        outcomes[command] = await invoke(command, command === 'tabs_close' ? { id: 1 } : {}).then(() => 'resolved', (e) => 'rejected: ' + String(e).slice(0, 80));
      }
      return { defined, outcomes };
    });
    console.log('isolation probe:', JSON.stringify(probe));
    if (probe.outcomes) for (const [command, outcome] of Object.entries(probe.outcomes)) assert.match(outcome, /^rejected/, `${command} must be rejected for a web page`);
    list = await t.list();
    assert.equal(list.length, 4, 'the page created or closed no tab');
  } finally {
    await g.close();
    server.close();
  }
});

test('a guppy:// page loads in a tab through the protocol', { timeout: 60000 }, async () => {
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const page = await g.page('guppy.localhost');
    await until(async () => (await page.title()) !== undefined && (await page.locator('body').count()) > 0, 'guppy page body');
    assert.ok(page.url().startsWith('http://guppy.localhost/home'));
    await g.screenshot('tauri-m83-home', page);
  } finally {
    await g.close();
  }
});
