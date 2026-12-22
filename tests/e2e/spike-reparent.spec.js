// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

async function attempt() {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end('<!doctype html><title>Page keep</title><body>Page keep</body>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/keep`;
  const g = await launchApp({ language: 'en' });
  const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
  const list = () => g.ui.evaluate(() => window.guppy.tabs.list());
  try {
    await until(async () => (await list()).length === 1, 'initial tab');
    const id = await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
    await until(async () => (await list()).find((t) => t.id === id && t.title === 'Page keep' && !t.loading), 'tab loaded');
    const page = await g.page(url);
    const origin = await page.evaluate(() => { window.__keep = 42; return performance.timeOrigin; });
    const hung = Symbol('hung');
    const first = await Promise.race([invoke('test_reparent', { label: `tab-${id}`, window: 'spike-win' }), sleep(12000).then(() => hung)]);
    if (first === hung) return false;
    const moved = await until(async () => { const s = await invoke('test_state'); return s.windows.includes('spike-win') && s; }, 'second window');
    assert.equal(moved.webviews.find((w) => w.label === `tab-${id}`).visible, true);
    assert.equal(await page.evaluate(() => window.__keep), 42, 'the JS variable survives the move');
    assert.equal(await page.evaluate(() => performance.timeOrigin), origin, 'the page was not reloaded');
    await g.screenshot('spike3-moved', page);
    await invoke('test_reparent', { label: `tab-${id}`, window: 'main' });
    assert.equal(await page.evaluate(() => window.__keep), 42, 'and survives the move back');
    assert.equal(await page.evaluate(() => performance.timeOrigin), origin);
    return true;
  } finally {
    await g.close();
    server.close();
  }
}

test('spike 3: reparent moves a tab webview to another window and keeps the page alive', { timeout: 220000 }, async () => {
  let done = false;
  for (let n = 1; n <= 5 && !done; n++) done = await attempt();
  assert.ok(done, 'reparent hung five times');
});
