// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const WEIGHTS = { light: 0, medium: 300000, heavy: 1200000 };

async function serve() {
  const server = http.createServer((request, response) => {
    const name = request.url.slice(1);
    response.setHeader('content-type', 'text/html');
    response.end(`<title>Page ${name}</title><h1>${name}</h1><script>window.heavy = new Array(${WEIGHTS[name] || 0}).fill('x'.repeat(40)).map((s, i) => s + i);</script>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

test('dashboard.memory reads the real memory of each tab, heaviest first, and refuses web pages', { timeout: 180000 }, async () => {
  const server = await serve();
  const g = await launchApp({ language: 'en' });
  try {
    const url = (name) => `http://127.0.0.1:${server.address().port}/${name}`;
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tabs()).find((t) => t.active)?.title === 'Home', 'home');
    for (const name of Object.keys(WEIGHTS)) {
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), url(name));
      await until(async () => (await tabs()).find((t) => t.url === url(name))?.title === `Page ${name}`, `page ${name}`);
    }
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), url('light'));
    const home = await g.page('guppy.localhost/home');
    await home.waitForFunction(() => window.guppyInternal && window.guppyInternal.dashboard && window.guppyInternal.dashboard.memory);
    const read = () => home.evaluate(() => window.guppyInternal.dashboard.memory());
    const report = await until(async () => {
      const r = await read();
      return r.tabs.filter((t) => t.url.startsWith('http') && t.bytes > 0).length >= 3 && r;
    }, 'every web tab has a renderer', 30000);

    assert.deepEqual(Object.keys(report).sort(), ['approximate', 'tabs', 'total']);
    assert.equal(report.tabs.length, (await tabs()).length);
    for (const t of report.tabs) assert.deepEqual(Object.keys(t).sort(), ['active', 'approx', 'bytes', 'discarded', 'id', 'title', 'url']);
    const bytes = report.tabs.map((t) => t.bytes);
    assert.deepEqual(bytes, [...bytes].sort((a, b) => b - a), 'heaviest first');
    assert.ok(report.total >= bytes.reduce((a, b) => a + b, 0), 'the total covers every tab');
    const by = (name) => report.tabs.filter((t) => t.url === url(name));
    assert.equal(by('light').length, 2);
    assert.ok(by('heavy')[0].bytes > by('light')[0].bytes, 'a heavy page weighs more than a light one');
    assert.ok(by('heavy')[0].bytes > 20 * 1048576, `heavy page ~${by('heavy')[0].bytes} bytes`);
    assert.equal(report.tabs.filter((t) => t.active).length, 1);
    assert.equal(report.approximate, report.tabs.some((t) => t.approx && t.bytes > 0));

    const web = await g.page(`127.0.0.1:${server.address().port}/medium`);
    const refused = await web.evaluate(() => window.__TAURI_INTERNALS__.invoke('dashboard_memory').then(() => 'allowed', (e) => String(e)));
    assert.match(refused, /not allowed|not found|denied|forbidden/i);
  } finally {
    await g.close();
    server.close();
  }
});

test('dashboard.sleepAll puts the background tabs to sleep, spares the active one, and the memory follows', { timeout: 180000 }, async () => {
  const server = await serve();
  const g = await launchApp({ language: 'en' });
  try {
    const url = (name) => `http://127.0.0.1:${server.address().port}/${name}`;
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tabs()).find((t) => t.active)?.title === 'Home', 'home');
    const homeId = (await tabs()).find((t) => t.active).id;
    for (const name of ['medium', 'heavy']) {
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), url(name));
      await until(async () => (await tabs()).find((t) => t.url === url(name) && !t.loading)?.title === `Page ${name}`, `page ${name}`);
    }
    const home = await g.page('guppy.localhost/home');
    await home.waitForFunction(() => window.guppyInternal && window.guppyInternal.dashboard && window.guppyInternal.dashboard.sleepAll);
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), homeId);
    await until(async () => (await tabs()).find((t) => t.id === homeId)?.active, 'home active');
    const memory = () => home.evaluate(() => window.guppyInternal.dashboard.memory());
    const before = await until(async () => {
      const r = await memory();
      return r.tabs.filter((t) => t.url.startsWith('http') && t.bytes > 0).length === 2 && r;
    }, 'both web tabs have a renderer', 30000);

    const web = await g.page(`127.0.0.1:${server.address().port}/medium`);
    const refused = await web.evaluate(() => window.__TAURI_INTERNALS__.invoke('dashboard_sleep_all').then(() => 'allowed', (e) => String(e)));
    assert.match(refused, /not allowed|not found|denied|forbidden/i);
    assert.equal(await home.evaluate(() => window.guppyInternal.dashboard.sleepAll()), 2);
    const after = await tabs();
    assert.equal(after.filter((t) => t.discarded).length, 2);
    assert.equal(after.find((t) => t.id === homeId).discarded, false);
    assert.equal(after.find((t) => t.id === homeId).active, true);
    assert.equal(await home.evaluate(() => window.guppyInternal.dashboard.sleepAll()), 0);

    const slept = await until(async () => {
      const r = await memory();
      return r.tabs.filter((t) => t.discarded).every((t) => t.bytes === 0) && r;
    }, 'sleeping tabs weigh nothing');
    assert.equal(slept.tabs.filter((t) => t.discarded).length, 2);
    assert.ok(slept.total < before.total, `total ${before.total} -> ${slept.total}`);

  } finally {
    await g.close();
    server.close();
  }
});
