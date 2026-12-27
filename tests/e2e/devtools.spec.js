// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { chromium } = require('playwright-core');
const { launchApp } = require('../helpers/launch');
const { twoHosts } = require('../helpers/two-hosts');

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
    }, `tiling ${label}`).catch(async (e) => { throw new Error(`${e.message} ${JSON.stringify(last)}`); });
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

test('the inspector follows the active tab only: subscribe, switch, navigate, internal page, sleep, crash and close', { timeout: 420000 }, async () => {
  const page = (title) => `<!doctype html><title>${title}</title><body>${title}`;
  const server = http.createServer((request, response) => {
    const path = request.url.split(/[#?]/)[0];
    if (path.startsWith('/hit/')) {
      response.setHeader('content-type', 'text/plain');
      response.end('ok');
      return;
    }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(page({ '/a': 'Follow A', '/b': 'Follow B', '/c': 'Follow C' }[path] ?? 'Follow A'));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const stats = async () => (await invoke('test_devtools_stats', { window: 1 })).inspector;
    const state = () => invoke('test_devtools', { window: 1, open: true });
    const subs = async (id) => (await invoke('test_cdp_probe', { id, action: 'reset' })).subscriptions;
    const pageOf = (path) => until(async () => g.pages().find((p) => p.url() === `${origin}${path}`), `page ${path}`);
    const loaded = (title) => until(async () => (await tabs()).find((t) => t.title === title && !t.loading), `tab ${title}`);
    let last;
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${origin}/a`]);
    const a = await loaded('Follow A');
    const b = await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${origin}/b`);
    await loaded('Follow B');
    await invoke('tabs_activate', { id: a.id });
    await until(async () => (await tabs()).find((t) => t.id === a.id && t.active), 'A active');

    assert.deepEqual(await subs(a.id), 0, 'nothing is subscribed before the inspector opens');
    assert.equal((await invoke('test_devtools', { window: 1, open: true })).tab, a.id);
    assert.equal(await until(async () => (await subs(a.id)) || null, 'A subscribed'), 6, 'six events, on the active tab');
    assert.equal(await subs(b), 0, 'a background tab is never subscribed');
    const pa = await pageOf('/a');
    await pa.evaluate(() => { console.log('hello-a'); return fetch('/hit/a1'); });
    let s = await until(async () => { const v = await stats(); return v.messages.includes('hello-a') && v.urls.some((u) => u.endsWith('/hit/a1')) ? v : null; }, 'console and network fed');
    assert.ok(s.received >= 2, 'events were received');

    await invoke('tabs_activate', { id: b });
    await until(async () => (await state()).tab === b, 'inspector follows B');
    assert.equal(await until(async () => (await subs(b)) || null, 'B subscribed'), 6);
    assert.equal(await subs(a.id), 0, 'the previous tab is unsubscribed');
    s = await stats();
    assert.deepEqual(s.messages, [], 'the console was emptied by the switch');
    assert.ok(!s.urls.some((u) => u.endsWith('/hit/a1')), 'the network log was emptied by the switch');

    const pb = await pageOf('/b');
    await pb.evaluate(() => { console.log('hello-b'); return Promise.all([fetch('/hit/b1'), fetch('/hit/b2'), fetch('/hit/b3')]); });
    s = await until(async () => { const v = await stats(); return v.messages.includes('hello-b') && v.requests >= 3 && v.urls.some((u) => u.endsWith('/hit/b3')) ? v : null; }, 'B fed');
    const before = s.requests;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [b, `${origin}/c`]);
    await loaded('Follow C');
    s = await until(async () => { const v = await stats(); return v.urls.some((u) => u.endsWith('/c')) ? v : null; }, 'navigation entry');
    assert.ok(!s.urls.some((u) => u.endsWith('/hit/b1')), 'navigation emptied the network log');
    assert.ok(s.requests < before, `the budget restarted (${s.requests} < ${before})`);
    assert.deepEqual(s.messages, ['hello-b'], 'the console survives a navigation');
    assert.equal(await subs(b), 6, 'still subscribed after a navigation');

    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [b, 'guppy://home']);
    await until(async () => (await state()).refused === 'internal' && (await subs(b)) === 0, 'internal page refused and unsubscribed');
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [b, `${origin}/c`]);
    await until(async () => (await state()).refused === null && (await subs(b)) === 6, 'subscribed again on a web page');
    await loaded('Follow C');

    assert.equal(await invoke('test_sleep_tab', { id: b }), 1);
    await until(async () => (last = await state()).refused === 'sleeping' && (await stats()).subscriptions === 0, 'sleeping tab refused and unsubscribed').catch(async (e) => { throw new Error(`${e.message} ${JSON.stringify(last)} ${JSON.stringify(await tabs())}`); });
    await invoke('tabs_activate', { id: a.id });
    await until(async () => (await state()).tab === a.id && (await subs(a.id)) === 6, 'back on A');
    await invoke('tabs_activate', { id: b });
    await until(async () => { const v = await state(); return v.tab === b && v.refused === null && (await subs(b)) === 6; }, 'B woken up and followed');

    const victim = await pageOf('/c');
    const session = await g.browser.contexts()[0].newCDPSession(victim);
    await session.send('Page.crash').catch(() => {});
    await until(async () => (await state()).refused !== null && (await subs(b)) === 0, 'crashed page refused and unsubscribed', 30000);
    assert.ok((await tabs()).length >= 2, 'the app keeps running');
    const fresh = await chromium.connectOverCDP(`http://127.0.0.1:${g.port}`);
    const error = await until(async () => fresh.contexts()[0].pages().find((p) => p.url().includes('guppy.localhost/error')), 'error page', 20000);
    await error.click('#retry');
    await until(async () => (await state()).refused === null && (await subs(b)) === 6, 'followed again after the retry', 30000);

    const active = await until(async () => fresh.contexts()[0].pages().find((p) => p.url() === `${origin}/c`), 'reloaded page');
    await active.evaluate(() => console.log('before-close'));
    s = await until(async () => { const v = await stats(); return v.messages.includes('before-close') ? v : null; }, 'last message');
    await invoke('test_devtools', { window: 1, open: false });
    assert.equal(await subs(b), 0, 'closing unsubscribes');
    const frozen = (await stats()).received;
    assert.ok(frozen >= s.received);
    await active.evaluate(() => { for (let i = 0; i < 5; i++) console.log('after-close', i); return Promise.all([fetch('/hit/z1'), fetch('/hit/z2')]); });
    await sleep(800);
    s = await stats();
    assert.equal(s.received, frozen, 'no event is received after closing');
    assert.deepEqual([s.console, s.network], [0, 0], 'the logs are released');
    await fresh.close();
  } finally {
    await g.close();
    server.close();
  }
});

test('blocked requests reach the Network log once, updates are coalesced and nothing is sent once closed', { timeout: 240000 }, async () => {
  const hosts = await twoHosts((resources) => `<title>Blocking</title><body><img id="own" src="/own.png"></body>`);
  const g = await launchApp({ language: 'en', env: { GUPPY_ADBLOCK_RULES: '||localhost^$third-party\n' } });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const stats = async () => (await invoke('test_devtools_stats', { window: 1 })).inspector;
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${hosts.page}/`]);
    await until(async () => (await tabs()).find((t) => t.title === 'Blocking' && !t.loading), 'page loaded');
    await invoke('test_devtools', { window: 1, open: true });
    const web = await until(async () => g.pages().find((p) => p.url() === `${hosts.page}/`), 'web page');
    await web.evaluate((resources) => {
      for (const name of ['a', 'b', 'c']) new Image().src = `${resources}/${name}.png`;
      fetch('/own.json');
      for (let i = 0; i < 40; i++) console.log('burst', i);
    }, hosts.resources);
    const s = await until(async () => { const v = await stats(); return v.blocked.length >= 3 && v.messages.length >= 40 && v.urls.some((u) => u.endsWith('/own.json')) ? v : null; }, 'blocked and burst entries');
    await sleep(700);
    const settled = await stats();
    assert.deepEqual(settled.blocked.map((b) => b.split(' ')[1]), ['list', 'list', 'list'], 'three blocked by the list');
    assert.equal(settled.urls.filter((u) => u.startsWith(hosts.resources)).length, 3, 'one entry per blocked request, no 403 duplicate');
    assert.ok(!settled.blocked.some((b) => b.includes('/own.json')), 'an allowed request is not blocked');
    assert.deepEqual(hosts.received('resource'), [], 'blocked requests never reach the server');
    assert.ok(settled.sent.console >= 1 && settled.sent.console <= 4, `console updates are coalesced (${settled.sent.console} for 40 logs)`);
    assert.ok(settled.sent.network >= 1 && settled.sent.network <= 4, `network updates are coalesced (${settled.sent.network})`);
    assert.ok(settled.sent.budget >= 1, 'budget updates are sent');
    assert.ok(s.blocked.length >= 3);

    await invoke('test_devtools', { window: 1, open: false });
    const frozen = (await stats()).sent;
    await web.evaluate((resources) => { new Image().src = `${resources}/d.png`; for (let i = 0; i < 5; i++) console.log('closed', i); }, hosts.resources);
    await sleep(800);
    assert.deepEqual((await stats()).sent, frozen, 'nothing is sent once the inspector is closed');
  } finally {
    await g.close();
    hosts.close();
  }
});

test('the inspector commands: snapshot, view, dock, bounded resize kept per window and in the profile, clear and close', { timeout: 300000 }, async () => {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html; charset=utf-8'); response.end('<title>Commands</title><h1>commands</h1>'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `http://127.0.0.1:${server.address().port}/`]);
    await until(async () => (await tabs()).find((t) => t.title === 'Commands' && !t.loading), 'page loaded');
    const web = await until(async () => g.pages().find((p) => p.url().startsWith('http://127.0.0.1:')), 'web page');
    await invoke('test_devtools', { window: 1, open: true });
    const panel = await until(async () => g.pages().find((p) => p.url().includes('/devtools/devtools.html') && p.evaluate(() => typeof window.guppyDevtools === 'object')), 'inspector page');
    await web.evaluate(() => { console.log('one'); console.log('two'); fetch('/x.json'); });
    const call = (name, ...args) => panel.evaluate(([n, a]) => window.guppyDevtools[n](...a).then((value) => ({ value }), (error) => ({ error: String(error) })), [name, args]);
    const rect = async (window, label) => (await invoke('test_devtools_stats', { window })).rects.find((r) => r.label === label);

    const shot = (await call('snapshot')).value;
    assert.deepEqual([shot.open, shot.dock, shot.size, shot.view, shot.refused], [true, 'bottom', 280, 'network', null]);
    await until(async () => (await call('snapshot')).value.console.length >= 2, 'console entries in the snapshot');
    assert.ok((await call('snapshot')).value.network.some((e) => e.url.endsWith('/x.json')), 'network entries in the snapshot');
    assert.equal((await call('view', 'console')).error, undefined);
    assert.equal((await call('snapshot')).value.view, 'console', 'the shown tab is kept');
    assert.match((await call('view', 'nope')).error, /unknown view/);

    assert.deepEqual((await call('setDock', 'right')).value, { dock: 'right', size: 400 });
    assert.match((await call('setDock', 'top')).error, /unknown dock/);
    const stats = await invoke('test_devtools_stats', { window: 1 });
    assert.equal((await rect(1, 'devtools-1')).width, 400);
    assert.equal(stats.dock, 'right');
    assert.deepEqual((await call('resize', 10)).value, { dock: 'right', size: 280 }, 'raised to the minimum');
    assert.equal((await call('resize', 100000)).value.size, stats.page.width - 320, 'capped so the page keeps its minimum');
    assert.deepEqual((await call('resize', 350.4)).value, { dock: 'right', size: 350 });
    assert.equal((await rect(1, 'devtools-1')).width, 350, 'geometry follows the size');
    assert.ok((await call('resize', Number.NaN)).error, 'a non-number is refused');

    await invoke('test_menu_pick', { id: 'newWindow', window: 1 });
    await until(async () => (await invoke('test_state')).windows.includes('win-2'), 'window 2');
    await invoke('test_devtools', { window: 2, open: true });
    await until(async () => (await rect(2, 'devtools-2'))?.width === 350, 'window 2 starts from the remembered dock and size');
    await invoke('test_close_window', { label: 'win-2' });

    assert.equal((await call('clear', 'console')).error, undefined);
    assert.equal((await call('snapshot')).value.console.length, 0, 'console cleared');
    assert.ok((await call('snapshot')).value.network.length > 0, 'network untouched by clearing the console');
    assert.equal((await call('clear', 'network')).error, undefined);
    assert.equal((await call('snapshot')).value.network.length, 0, 'network cleared');
    assert.match((await call('clear', 'nope')).error, /unknown log/);

    await call('close').catch(() => {});
    await until(async () => !(await invoke('test_state')).webviews.find((w) => w.label === 'devtools-1'), 'inspector closed');
    assert.equal((await invoke('test_devtools', { window: 1, open: false })).open, false);
  } finally {
    await g.close();
    server.close();
  }
});

test('the inspector evaluates JavaScript in the inspected tab and opens the native DevTools', { timeout: 300000 }, async () => {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html; charset=utf-8'); response.end('<title>Eval</title><h1>eval</h1>'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `http://127.0.0.1:${server.address().port}/`]);
    await until(async () => (await tabs()).find((t) => t.title === 'Eval' && !t.loading), 'page loaded');
    await invoke('test_devtools', { window: 1, open: true });
    const panel = await until(async () => g.pages().find((p) => p.url().includes('/devtools/devtools.html') && p.evaluate(() => typeof window.guppyDevtools === 'object')), 'inspector page');
    const call = (name, ...args) => panel.evaluate(([n, a]) => window.guppyDevtools[n](...a).then((value) => ({ value }), (error) => ({ error: String(error) })), [name, args]);
    const messages = async () => (await invoke('test_devtools_stats', { window: 1 })).inspector.messages;

    assert.deepEqual((await call('evaluate', '1 + 2')).value, { ok: true, text: '3' });
    assert.deepEqual((await call('evaluate', '"hi"')).value, { ok: true, text: '"hi"' });
    assert.deepEqual((await call('evaluate', 'document.title')).value, { ok: true, text: '"Eval"' });
    assert.deepEqual((await call('evaluate', 'new Promise((r) => setTimeout(() => r(42), 100))')).value, { ok: true, text: '42' }, 'a promise is awaited');
    const failed = (await call('evaluate', 'nope.nothing')).value;
    assert.equal(failed.ok, false);
    assert.match(failed.text, /ReferenceError/);
    assert.deepEqual(await messages(), ['1 + 2', '3', '"hi"', '"hi"', 'document.title', '"Eval"', 'new Promise((r) => setTimeout(() => r(42), 100))', '42', 'nope.nothing', failed.text], 'every evaluation echoes its expression then adds its result');
    assert.equal((await call('snapshot')).value.console.length, 10);

    assert.match((await call('evaluate', '')).error, /invalid expression/);
    assert.match((await call('evaluate', '   ')).error, /invalid expression/);
    assert.match((await call('evaluate', '1'.repeat(10001))).error, /invalid expression/);
    assert.equal((await call('evaluate', '1'.repeat(10000))).value.ok, true, 'exactly 10 000 characters is accepted');
    assert.equal((await messages()).length, 12, 'a refused expression adds no line');

    const infinite = Date.now();
    const stuck = (await call('evaluate', 'while (true) {}')).value;
    assert.equal(stuck.ok, false, 'a loop is stopped by the 5 s timeout');
    assert.equal(stuck.text, '@stopped');
    assert.equal((await messages()).at(-1), stuck.text, 'and its failure is a console line');
    assert.ok(Date.now() - infinite < 9000);

    await g.ui.evaluate((i) => window.guppy.tabs.navigate(i, 'guppy://home'), first);
    await until(async () => (await invoke('test_devtools', { window: 1, open: true })).refused === 'internal', 'internal page refused');
    assert.match((await call('evaluate', '1')).error, /not available on this page/);
    assert.equal((await call('openNative')).error, undefined);
    await until(async () => (await (await fetch(`http://127.0.0.1:${g.port}/json/list`)).json()).some((t) => t.url.startsWith('devtools:')), 'native DevTools target');

    const ui = await g.ui.evaluate(() => window.__TAURI__.core.invoke('devtools_eval', { expression: '1' }).then(() => 'ok', (e) => String(e)));
    assert.match(ui, /only the inspector may call this/);
  } finally {
    await g.close();
    server.close();
  }
});

test('the inspector end to end: F12, three tabs with real data, geometry, block and unblock, closing, native DevTools and a private window', { timeout: 600000 }, async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const secret = Math.random().toString(16).slice(2, 12);
  const hosts = await twoHosts((resources) => `<!doctype html><title>Journey</title><body style="margin:0"><button id=go onclick="document.documentElement.requestFullscreen()">full</button><img src="${resources}/banner.png">
<script src="${resources}/ad.js"></script><script>console.log('hello e2e'); fetch('/own.json'); setTimeout(() => { throw new Error('boom e2e'); }, 50);</script>`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-devtools-journey-'));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const stats = () => invoke('test_devtools_stats', { window: 1 });
    const press = async (chord) => assert.equal(await invoke('test_shortcut', { chord }), true, `${chord} is bound`);
    const open = async () => (await invoke('test_state')).webviews.some((w) => w.label === 'devtools-1');
    const targets = async () => (await (await fetch(`http://127.0.0.1:${g.port}/json/list`)).json());
    const native = async () => (await targets()).filter((t) => t.url.startsWith('devtools:')).length;
    const inspectorPage = () => until(async () => g.pages().find((p) => !p.isClosed() && p.url().includes('/devtools/devtools.html') && p.evaluate(() => document.getElementById('tab-network').getAttribute('aria-selected') !== null)), 'inspector page');
    const near = (a, b) => Math.abs(a - b) <= 1.5;
    const tiled = (expected, label) => until(async () => {
      const s = await stats();
      const sum = s.rects.reduce((total, r) => total + r.width * r.height, 0);
      return JSON.stringify(s.rects.map((r) => r.label).sort()) === JSON.stringify([...expected].sort()) && Math.abs(sum - s.page.width * s.page.height) <= 1.5 * (s.page.width + s.page.height) ? s : null;
    }, `tiling ${label}`);
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await invoke('test_window', { action: 'size', width: 1000, height: 700 });

    await press('f12');
    await until(open, 'F12 opens the inspector');
    const panel = await inspectorPage();
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${hosts.page}/`]);
    await until(async () => (await tabs()).find((t) => t.title === 'Journey' && !t.loading), 'page loaded');
    await until(async () => (await panel.locator('.net-row').count()) >= 4, 'network rows');
    assert.ok((await stats()).inspector.urls.some((u) => u.endsWith('/own.json')));
    await panel.locator('#tab-console').click();
    await until(async () => (await panel.locator('#con-rows .con-text').allInnerTexts()).some((t) => t.includes('hello e2e')) && (await panel.locator('#con-rows .con-row.error').count()) >= 1, 'log line and exception');
    assert.ok((await panel.locator('#con-rows .con-row.error .con-text').allInnerTexts()).some((t) => t.includes('boom e2e')));
    await panel.locator('#tab-budget').click();
    await until(async () => /\d+(\.\d)? (KB|MB|GB)/.test(await panel.locator('#b-ram').innerText()), 'memory of the tab is measured');
    assert.ok(Number((await panel.locator('#b-requests').innerText())) >= 4);
    assert.ok((await stats()).inspector.subscriptions > 0, 'the host listens to the inspected tab');
    await panel.locator('#tab-network').click();

    const a = tab(first);
    function tab(id) { return `tab-${id}`; }
    await invoke('test_devtools', { window: 1, open: true, dock: 'bottom', size: 280 });
    let s = await tiled([a, 'devtools-1'], 'bottom');
    let site = s.rects.find((r) => r.label === a);
    assert.ok(near(site.height, s.page.height - 280) && near(site.width, s.page.width) && near(s.rects.find((r) => r.label === 'devtools-1').y, site.y + site.height), 'bottom: page minus panel');
    await invoke('test_devtools', { window: 1, open: true, dock: 'right', size: 400 });
    s = await tiled([a, 'devtools-1'], 'right');
    site = s.rects.find((r) => r.label === a);
    assert.ok(near(site.width, s.page.width - 400) && near(site.height, s.page.height) && near(s.rects.find((r) => r.label === 'devtools-1').x, site.x + site.width), 'right: page minus panel');
    await g.screenshot('devtools-journey-right');
    await invoke('test_window', { action: 'size', width: 900, height: 600 });
    await until(async () => (await stats()).page.width <= 910, 'window resized');
    s = await tiled([a, 'devtools-1'], 'after resize');
    assert.ok(near(s.rects.find((r) => r.label === 'devtools-1').width, 400), 'the panel keeps its size');

    const b = await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${hosts.page}/b`);
    await until(async () => (await tabs()).find((t) => t.id === b && t.active && !t.loading), 'tab B');
    await invoke('tabs_activate', { id: first });
    await invoke('split_open', { tab: b });
    s = await tiled([a, tab(b), 'split-1', 'devtools-1'], 'split view');
    assert.ok(near(s.rects.find((r) => r.label === a).width + s.rects.find((r) => r.label === tab(b)).width + 6, s.page.width - 400), 'the panes share the reduced page');
    await invoke('split_close');
    await tiled([a, 'devtools-1'], 'split closed');
    const web = await until(async () => g.pages().find((p) => p.url() === `${hosts.page}/`), 'page A');
    await web.click('#go');
    await until(async () => (await invoke('test_state')).fullscreen, 'fullscreen');
    s = await until(async () => { const v = await stats(); return v.rects.length === 1 && near(v.rects[0].width, v.page.width) ? v : null; }, 'panel hidden in HTML fullscreen');
    await web.evaluate(() => document.exitFullscreen());
    await until(async () => !(await invoke('test_state')).fullscreen, 'fullscreen left');
    await tiled([a, 'devtools-1'], 'after fullscreen');

    const row = panel.locator('.net-row:has(.c-url[title$="/banner.png"])').last();
    const badge = () => row.locator('.net-badge').innerText();
    const reload = async () => { await invoke('nav_action', { id: first, name: 'reload' }); await until(async () => (await tabs()).find((t) => t.id === first && !t.loading), 'reloaded'); };
    await reload();
    await until(async () => (await badge()) === 'Allowed', 'allowed first');
    await row.locator('.row-btn').click();
    await until(async () => (await panel.locator('#net-rule').innerText()) === 'Blocked by your rule on localhost', 'rule shown');
    const seen = hosts.received('resource').length;
    await reload();
    await until(async () => (await badge()) === 'Blocked', 'blocked on reload');
    assert.equal(hosts.received('resource').length, seen, 'the blocked domain received nothing');
    await row.locator('.row-btn').click();
    await until(async () => (await panel.locator('#net-rule').innerText()) === 'Allowed by your rule on localhost', 'allowed again');
    await reload();
    await until(async () => (await badge()) === 'Allowed', 'allowed on reload');

    await press('f12');
    await until(async () => !(await open()), 'F12 closes the inspector');
    const closed = await stats();
    assert.equal(closed.inspector.subscriptions, 0, 'no CDP subscription once closed');
    await web.evaluate(() => { fetch('/own.json'); for (let i = 0; i < 5; i++) console.log('after close', i); });
    await sleep(800);
    const later = await stats();
    assert.deepEqual([later.inspector.received, later.inspector.sent, later.inspector.subscriptions], [closed.inspector.received, closed.inspector.sent, 0], 'nothing is relayed once closed');
    await press('f12');
    await until(open, 'reopened');
    const again = await inspectorPage();
    await until(async () => (await stats()).inspector.subscriptions > 0, 'subscribed again');
    await again.keyboard.press('Escape');
    await until(async () => !(await open()), 'Escape closes the inspector');
    assert.equal((await stats()).inspector.subscriptions, 0, 'Escape drops the subscription too');

    assert.equal(await native(), 0);
    await press('ctrl+shift+i');
    await until(async () => (await native()) === 1, 'Ctrl+Shift+I opens the native DevTools');
    assert.equal(await open(), false, 'and not the inspector');
    await invoke('tabs_activate', { id: b });
    await press('f12');
    const onB = await inspectorPage();
    await onB.locator('#full').click();
    await until(async () => (await native()) === 2, 'the button opens the native DevTools of the other tab');
    await press('f12');
    await until(async () => !(await open()), 'inspector closed');

    const rulesBefore = fs.existsSync(path.join(dir, 'domain-rules.json')) ? fs.readFileSync(path.join(dir, 'domain-rules.json'), 'utf8') : null;
    const id = await invoke('test_private_window');
    const ui = await until(async () => { for (const p of g.pages().filter((x) => x.url().includes('tauri.localhost'))) { if ((await p.evaluate(() => window.__TAURI__.core.invoke('window_id')).catch(() => null)) === id) return p; } return null; }, 'private interface');
    const ptabs = () => ui.evaluate(() => window.guppy.tabs.list());
    const active = (await until(async () => (await ptabs()).find((t) => t.active && !t.loading), 'private tab')).id;
    await invoke('test_devtools', { window: id, open: true });
    const ppanel = await inspectorPage();
    await ui.evaluate(([i, u]) => window.__TAURI__.core.invoke('nav_go', { id: i, input: u }), [active, `${hosts.page}/p-${secret}`]);
    const pweb = await until(async () => g.pages().find((p) => p.url() === `${hosts.page}/p-${secret}`), 'private page');
    await pweb.evaluate(([r, t]) => { console.log('private ' + t); new Image().src = `${r}/pic-${t}.png`; }, [hosts.resources, secret]);
    await until(async () => (await ppanel.locator(`.net-row:has(.c-url[title$="/pic-${secret}.png"])`).count()) === 1, 'private row');
    await ppanel.locator(`.net-row:has(.c-url[title$="/pic-${secret}.png"])`).locator('.row-btn').click();
    await until(async () => (await ppanel.locator('#net-rule').innerText()) === 'Blocked by your rule on localhost', 'rule in the private window');
    await invoke('test_devtools', { window: id, open: false });
    await invoke('test_window', { action: 'close', window: `win-${id}` });
    await until(async () => !(await invoke('test_state')).windows.includes(`win-${id}`), 'private window closed');
    await sleep(2000);
    const rulesAfter = fs.existsSync(path.join(dir, 'domain-rules.json')) ? fs.readFileSync(path.join(dir, 'domain-rules.json'), 'utf8') : null;
    assert.equal(rulesAfter, rulesBefore, 'a rule set from a private window is not written');
    const { scan } = require('../helpers/disk-scan');
    assert.deepEqual(Object.keys(scan(dir, [secret]).hits), [], 'nothing of the private inspection is on disk');
  } finally {
    await g.close();
    hosts.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
