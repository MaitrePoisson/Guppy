// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn().catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const page = (title) => `<!doctype html><title>${title}</title><body style="margin:0;background:#cde"><h1>${title}</h1><a id=l href="/c">to c</a></body>`;
const PAGES = { '/a': page('Pane A'), '/b': page('Pane B'), '/c': page('Pane C') };

test('the panel is drawn above the pages, keeps the site clickable around it and stays on top through tabs, navigation and the split view', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html; charset=utf-8'); response.end(PAGES[request.url.split(/[#?]/)[0]] ?? PAGES['/a']); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const byTitle = async (title) => (await tabs()).find((t) => t.title === title && !t.loading);
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${origin}/a`]);
    const a = await until(() => byTitle('Pane A'), 'page A');
    const panel = async () => (await invoke('test_state')).webviews.find((w) => w.label === 'clip-1');
    const hit = async (w, state) => invoke('test_hit', { x: (w.x + w.width / 2) / state.scale, y: (w.y + w.height / 2) / state.scale });
    const onTop = async (why) => {
      const state = await invoke('test_state');
      const bar = state.webviews.find((w) => w.label === 'clip-1');
      assert.equal(await hit(bar, state), 'clip-1', why);
      return { state, bar };
    };
    assert.equal(await panel(), undefined);
    await invoke('test_clip_panel', { window: 1, open: true });
    await until(panel, 'panel webview');
    const { state, bar } = await onTop('right after opening');
    const site = state.webviews.find((w) => w.label === 'tab-' + a.id);
    assert.ok(bar.x >= site.x && bar.y >= site.y && bar.x + bar.width <= site.x + site.width + 1 && bar.y + bar.height <= site.y + site.height + 1, 'inside the page area');
    assert.ok(bar.width >= 240 * state.scale && bar.height >= 160 * state.scale, 'at least the minimum size');
    const outside = { x: (site.x + 8) / state.scale, y: (site.y + 8) / state.scale };
    assert.equal(await invoke('test_hit', outside), 'tab-' + a.id, 'the site stays clickable outside the panel');

    const second = await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${origin}/b`);
    const b = await until(() => byTitle('Pane B'), 'page B');
    assert.equal(b.id, second);
    await onTop('after a tab is created');
    assert.equal(await invoke('test_hit', outside), 'tab-' + b.id);
    await invoke('tabs_activate', { id: a.id });
    await onTop('after a tab is activated');
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [a.id, `${origin}/c`]);
    await until(() => byTitle('Pane C'), 'page C');
    await onTop('after a navigation');
    await invoke('split_open', { tab: b.id });
    await until(async () => (await invoke('split_state'))?.shown, 'split view');
    await sleep(300);
    await onTop('in the split view');
    await invoke('split_close');
    await g.ui.evaluate((i) => window.guppy.tabs.close(i), b.id);
    await sleep(300);
    await onTop('after a tab is closed');
    assert.equal(await invoke('test_hit', outside), 'tab-' + a.id);

    await invoke('test_clip_panel', { window: 1, open: false });
    await until(async () => !(await panel()), 'panel closed');
    assert.equal(await invoke('test_hit', { x: (bar.x + bar.width / 2) / state.scale, y: (bar.y + bar.height / 2) / state.scale }), 'tab-' + a.id, 'the site is back under the panel');
    await invoke('test_clip_panel', { window: 1, open: true });
    await until(panel, 'panel reopened');
    await onTop('after reopening');
  } finally {
    await g.close().catch(() => {});
    server.closeAllConnections();
    server.close();
  }
});
