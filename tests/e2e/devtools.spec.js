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

test('the inspector webview is created on open, refused on an internal page, and destroyed on close, tab close and window close', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html; charset=utf-8'); response.end('<title>Subject</title><h1>subject</h1>'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const targets = async () => (await (await fetch(`http://127.0.0.1:${g.port}/json/list`)).json()).filter((t) => t.url.includes('/devtools/devtools.html'));
    const webview = async (label) => (await invoke('test_state')).webviews.find((w) => w.label === label);
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${origin}/`]);
    const subject = await until(async () => (await tabs()).find((t) => t.title === 'Subject' && !t.loading), 'subject page');

    assert.equal(await webview('devtools-1'), undefined);
    assert.deepEqual(await invoke('test_devtools', { window: 1, open: true }), { open: true, tab: subject.id, refused: null, dock: 'bottom' });
    const bar = await until(() => webview('devtools-1'), 'inspector webview');
    const site = await webview('tab-' + subject.id);
    assert.ok(bar.height > 0 && bar.width > 0 && bar.y >= site.y, 'laid out inside the page area');
    await until(async () => (await targets()).length === 1, 'inspector target listed by CDP');
    assert.deepEqual(await invoke('test_devtools', { window: 1, open: true }), { open: true, tab: subject.id, refused: null, dock: 'bottom' }, 'opening twice is a no-op');
    assert.equal((await targets()).length, 1);

    assert.equal((await invoke('test_devtools', { window: 1, open: false })).open, false);
    await until(async () => (await targets()).length === 0 && !(await webview('devtools-1')), 'inspector destroyed');

    const home = await g.ui.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await until(async () => (await tabs()).find((t) => t.id === home && t.active && !t.loading), 'home tab active');
    assert.deepEqual(await invoke('test_devtools', { window: 1, open: true }), { open: true, tab: home, refused: 'internal', dock: 'bottom' });
    await until(async () => (await targets()).length === 1, 'refusal is shown in a panel');
    await g.ui.evaluate((id) => window.guppy.tabs.close(id), home);
    await until(async () => (await targets()).length === 0 && !(await webview('devtools-1')), 'closing the inspected tab destroys the inspector');
    assert.equal((await invoke('test_devtools', { window: 1, open: false })).open, false);

    await invoke('test_menu_pick', { id: 'newWindow', window: 1 });
    await until(async () => (await invoke('test_state')).windows.includes('win-2'), 'window 2');
    const second = await until(async () => (await invoke('test_devtools', { window: 2, open: true })).open && (await webview('devtools-2')), 'inspector of window 2');
    assert.ok(second);
    await invoke('test_close_window', { label: 'win-2' });
    await until(async () => !(await invoke('test_state')).windows.includes('win-2') && !(await webview('devtools-2')), 'window 2 and its inspector gone');
    assert.equal((await invoke('test_devtools', { window: 1, open: true })).refused, null);
  } finally {
    await g.close();
    server.close();
  }
});

const PAGES = {
  '/a': '<!doctype html><title>Pane A</title><body style="margin:0"><button id=go onclick="document.documentElement.requestFullscreen()">full</button>a',
  '/b': '<!doctype html><title>Pane B</title><body style="margin:0">b',
};

test('the page shrinks to page minus panel: exact tiling for both docks, resize, tab switch, split view, HTML fullscreen and a window too small', { timeout: 300000 }, async () => {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html; charset=utf-8'); response.end(PAGES[request.url.split(/[#?]/)[0]] ?? PAGES['/a']); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const stats = () => invoke('test_devtools_stats', { window: 1 });
    const dock = (open, where, size) => invoke('test_devtools', { window: 1, open, dock: where, size });
    const size = (width, height) => invoke('test_window', { action: 'size', width, height });
    const near = (a, b) => Math.abs(a - b) <= 1.5;
    const area = (r) => r.width * r.height;
    const overlap = (a, b) => Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1.5 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1.5;
    let last;
    const tiled = async (expected, label) => until(async () => {
      const s = (last = await stats().catch((e) => ({ error: String(e) })));
      if (s.error) return null;
      const labels = s.rects.map((r) => r.label).sort();
      if (JSON.stringify(labels) !== JSON.stringify([...expected].sort())) return null;
      if (s.rects.some((a, i) => s.rects.some((b, j) => i < j && overlap(a, b)))) return null;
      return Math.abs(s.rects.reduce((sum, r) => sum + area(r), 0) - area(s.page)) <= 1.5 * (s.page.width + s.page.height) ? s : null;
    }, `tiling ${label}`).catch((e) => { throw new Error(`${e.message} ${JSON.stringify(last)}`); });
    const cdp = async (title) => {
      const page = await until(async () => (await Promise.all(g.pages().filter((p) => p.url().startsWith(origin)).map(async (p) => [p, await p.title().catch(() => '')]))).find(([, t]) => t === title)?.[0], `page ${title}`);
      return page.evaluate(() => [innerWidth, innerHeight]);
    };
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${origin}/a`]);
    const a = await until(async () => (await tabs()).find((t) => t.title === 'Pane A' && !t.loading), 'page A');
    await size(1000, 700);
    const tab = (id) => `tab-${id}`;

    await dock(true, 'bottom', 280);
    let s = await tiled([tab(a.id), 'devtools-1'], 'bottom');
    let site = s.rects.find((r) => r.label === tab(a.id));
    let panel = s.rects.find((r) => r.label === 'devtools-1');
    assert.ok(near(site.height, s.page.height - 280) && near(site.width, s.page.width) && near(site.y, s.page.y), 'tab is page minus panel (bottom)');
    assert.ok(near(panel.y, site.y + site.height) && near(panel.height, 280) && near(panel.width, s.page.width), 'panel takes the rest (bottom)');
    const [w1, h1] = await until(async () => { const v = await cdp('Pane A'); return near(v[1], site.height) ? v : null; }, 'CDP height follows');
    assert.ok(near(w1, site.width) && near(h1, site.height), 'CDP inner size matches the tab rectangle (bottom)');

    await dock(true, 'right', 400);
    s = await tiled([tab(a.id), 'devtools-1'], 'right');
    site = s.rects.find((r) => r.label === tab(a.id));
    panel = s.rects.find((r) => r.label === 'devtools-1');
    assert.ok(near(site.width, s.page.width - 400) && near(site.height, s.page.height), 'tab is page minus panel (right)');
    assert.ok(near(panel.x, site.x + site.width) && near(panel.width, 400) && near(panel.height, s.page.height), 'panel takes the rest (right)');
    const [w2, h2] = await until(async () => { const v = await cdp('Pane A'); return near(v[0], site.width) ? v : null; }, 'CDP width follows');
    assert.ok(near(w2, site.width) && near(h2, site.height), 'CDP inner size matches the tab rectangle (right)');
    await g.screenshot('devtools-geometry-right');

    await size(900, 600);
    await until(async () => (await stats()).page.width <= 910, 'window resized');
    s = await tiled([tab(a.id), 'devtools-1'], 'after resize');
    assert.ok(near(s.rects.find((r) => r.label === 'devtools-1').width, 400), 'the panel keeps its size on resize');

    const b = await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${origin}/b`);
    await until(async () => (await tabs()).find((t) => t.id === b && t.active && !t.loading), 'tab B active');
    s = await tiled([tab(b), 'devtools-1'], 'tab switch');
    await invoke('tabs_activate', { id: a.id });
    await tiled([tab(a.id), 'devtools-1'], 'switch back');

    await invoke('split_open', { tab: b });
    s = await until(async () => { const v = await stats(); return v.rects.length === 4 ? v : null; }, 'split view under the inspector');
    s = await tiled([tab(a.id), tab(b), 'split-1', 'devtools-1'], 'split view');
    const left = s.rects.find((r) => r.label === tab(a.id));
    const right = s.rects.find((r) => r.label === tab(b));
    const rest = s.page.width - 400;
    assert.ok(Math.abs(left.width / (rest - 6) - 0.5) < 0.02 && near(left.width + right.width + 6, rest), `the panes split the reduced page (${left.width} + ${right.width})`);
    await invoke('split_drag', { screenX: -5000, done: true });
    s = await until(async () => { const v = await tiled([tab(a.id), tab(b), 'split-1', 'devtools-1'], 'split dragged'); return near(v.rects.find((r) => r.label === tab(a.id)).width, 200) ? v : null; }, 'divider dragged to its minimum');
    assert.ok(near(s.rects.find((r) => r.label === tab(b)).width, rest - 6 - 200), 'the dragged ratio is computed on the reduced page');
    await invoke('split_close');
    await tiled([tab(a.id), 'devtools-1'], 'split closed');

    const page = g.pages().find((p) => p.url().startsWith(origin) && p.url().endsWith('/a'));
    await page.click('#go');
    await until(async () => (await invoke('test_state')).fullscreen, 'fullscreen');
    s = await until(async () => { const v = await stats(); return v.rects.length === 1 && v.rects[0].label === tab(a.id) ? v : null; }, 'panel hidden in HTML fullscreen');
    assert.ok(near(s.rects[0].width, s.page.width) && near(s.rects[0].height, s.page.height), 'page covers the window');
    await page.evaluate(() => document.exitFullscreen());
    await until(async () => !(await invoke('test_state')).fullscreen, 'fullscreen left');
    await tiled([tab(a.id), 'devtools-1'], 'after fullscreen');

    await size(500, 600);
    await until(async () => (await stats()).page.width <= 510, 'window narrow');
    s = await tiled([tab(a.id)], 'window too small for a right panel');
    assert.ok(near(s.rects[0].width, s.page.width), 'the page is intact when the panel is hidden');
    assert.equal((await invoke('test_devtools', { window: 1, open: true })).open, true, 'the inspector stays open');
    await size(1000, 700);
    await tiled([tab(a.id), 'devtools-1'], 'window widened again');

    await dock(false);
    s = await tiled([tab(a.id)], 'closed');
    assert.ok(near(s.rects[0].width, s.page.width) && near(s.rects[0].height, s.page.height), 'closing gives the page back');
  } finally {
    await g.close();
    server.close();
  }
});
