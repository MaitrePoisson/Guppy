// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ICON = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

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

function serve() {
  const server = http.createServer((request, response) => {
    const send = (type, body, wait = 0) => setTimeout(() => response.writeHead(200, { 'content-type': type }).end(body), wait);
    if (request.url === '/icon.png') return send('image/png', ICON);
    if (request.url === '/slow') return send('text/html', '<title>Slow page</title>slow', 1500);
    const name = request.url.slice(1) || 'root';
    send('text/html', `<!doctype html><title>Page ${name}</title><link rel="icon" href="/icon.png"><h1>${name}</h1>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

function closedPort() {
  return new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

const api = (g) => ({
  list: () => g.ui.evaluate(() => window.guppy.tabs.list()),
  create: (url) => g.ui.evaluate((u) => window.guppy.tabs.create(u), url),
  tab: async (id) => (await api(g).list()).find((x) => x.id === id),
});

test('tab state: title, favicon, loading, history flags, localized names', { timeout: 120000 }, async () => {
  const { server, base } = await serve();
  const g = await launchApp({ language: 'fr' });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const home = await until(async () => { const tab = (await t.list())[0]; return tab.loading ? null : tab; }, 'home loaded');
    assert.deepEqual(Object.keys(home).sort(), ['active', 'audible', 'blocked', 'bookmarked', 'canGoBack', 'canGoForward', 'discarded', 'error', 'favicon', 'id', 'inSplit', 'loading', 'muted', 'pinned', 'pip', 'reader', 'title', 'url'].sort());
    assert.equal(home.url, 'guppy://home');
    assert.equal(home.discarded, false);
    assert.equal(home.favicon, null);

    await g.ui.evaluate(() => { window.__updates = []; window.guppy.tabs.onUpdate((l) => window.__updates.push(l)); });
    const id = await t.create(`${base}/alpha`);
    const tab = await until(async () => { const x = await t.tab(id); return x.favicon && !x.loading && x; }, 'favicon and end of loading');
    assert.equal(tab.title, 'Page alpha');
    assert.equal(tab.url, `${base}/alpha`);
    assert.equal(tab.favicon, `${base}/icon.png`);
    assert.equal(tab.canGoBack, false);
    assert.equal(tab.canGoForward, false);
    assert.equal(tab.active, true);
    assert.ok((await g.ui.evaluate(() => window.__updates)).length > 0, 'tabs:update pushed');

    const page = await g.page(`${base}/alpha`);
    await page.goto(`${base}/beta`);
    let now = await until(async () => { const x = await t.tab(id); return x.title === 'Page beta' && x.canGoBack && x; }, 'second page, back available');
    assert.equal(now.canGoForward, false);
    assert.equal(now.url, `${base}/beta`);
    await page.goBack();
    now = await until(async () => { const x = await t.tab(id); return x.title === 'Page alpha' && x.canGoForward && x; }, 'back, forward available');
    assert.equal(now.canGoBack, false);

    const slow = await t.create(`${base}/slow`);
    await until(async () => (await t.tab(slow)).loading, 'loading flag raised');
    const slowTab = await until(async () => { const x = await t.tab(slow); return !x.loading && x; }, 'loading flag lowered');
    assert.equal(slowTab.title, 'Slow page');
  } finally {
    await g.close();
    server.close();
  }
});

test('load failures show the guppy://error page with the code and keep the address', { timeout: 120000 }, async () => {
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const dead = `http://127.0.0.1:${await closedPort()}/missing?a=1`;
    const id = await t.create(dead);
    const tab = await until(async () => { const x = await t.tab(id); return !x.loading && x.title === dead && x; }, 'error tab');
    assert.equal(tab.url, dead);
    assert.equal(tab.bookmarked, false);
    const page = await g.page('guppy.localhost/error');
    await until(async () => (await page.textContent('#reason')).includes('ERR_CONNECTION_REFUSED'), 'refused code on the page');
    assert.equal(await page.textContent('#url'), dead);
    await g.screenshot('tauri-m84-error', page);

    const dns = await t.create('http://no-such-host.invalid/');
    await until(async () => { const x = await t.tab(dns); return !x.loading && x.title === 'http://no-such-host.invalid/'; }, 'dns error tab');
    const pages = g.pages().filter((p) => p.url().includes('guppy.localhost/error'));
    const reasons = [];
    for (const p of pages) reasons.push(await p.textContent('#reason'));
    assert.ok(reasons.some((r) => r.includes('ERR_NAME_NOT_RESOLVED')), `dns reason in ${JSON.stringify(reasons)}`);
  } finally {
    await g.close();
  }
});

const dnd = (win) => {
  const fire = (type, x, y) => win.evaluate(([type, x, y]) => window.__dragged.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x, clientY: y })), [type, x, y]);
  return {
    start: (i) => win.evaluate((n) => {
      window.__dragged = document.querySelectorAll('#tabs .tab')[n];
      const r = window.__dragged.getBoundingClientRect();
      const send = (type, dx) => window.__dragged.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: r.left + r.width / 2 + dx, clientY: r.top + 5 }));
      send('pointerdown', 0);
      send('pointermove', 10);
    }, i),
    over: async (i, side) => {
      const r = await win.evaluate((n) => { const b = document.querySelectorAll('#tabs .tab')[n].getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width }; }, i);
      await fire('pointermove', r.left + r.width * (side ? 0.75 : 0.25), r.top + 5);
    },
    edge: async () => {
      const r = await win.evaluate(() => { const b = document.getElementById('tabs').getBoundingClientRect(); return { right: b.right, top: b.top }; });
      await fire('pointermove', r.right - 4, r.top + 5);
    },
    drop: () => fire('pointerup', 0, 0),
  };
};

test('Tab bar: drag and drop reordering (feedback, drop, Escape, deferred render, shortcut, session, 30 tabs)', { timeout: 240000 }, async () => {
  const { server, base } = await serve();
  const pages = ['a', 'b', 'c'].map((n) => `${base}/${n}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-tabbar-'));
  let g = await launchApp({ userDataDir: dir });
  try {
    const win = g.ui;
    const tab = win.locator('#tabs .tab');
    const list = () => win.evaluate(() => window.guppy.tabs.list());
    const order = async () => (await list()).map((t) => t.url);
    const invoke = (c, a = {}) => win.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c, a });
    const webviews = async () => (await invoke('test_state')).webviews.map((w) => w.label).sort().join();
    const d = dnd(win);
    await until(async () => (await tab.count()) === 1, 'initial tab');
    const first = (await list())[0];
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [first.id, pages[0]]);
    await win.evaluate((u) => window.guppy.tabs.create(u), pages[1]);
    await win.evaluate((u) => window.guppy.tabs.create(u), pages[2]);
    await until(async () => (await tab.count()) === 3 && (await list()).every((t) => t.url && !t.loading), '3 loaded tabs');
    assert.deepEqual(await order(), pages);
    const activeBefore = (await list()).find((t) => t.active).id;
    const viewsBefore = await webviews();

    await d.start(0);
    await until(async () => tab.nth(0).evaluate((e) => e.classList.contains('dragging')), 'dragged tab dimmed');
    await d.over(2, 1);
    assert.equal(await tab.nth(2).evaluate((e) => e.classList.contains('drop-after')), true, 'bar after the last tab');
    assert.equal(await win.locator('#tabs .drop-before, #tabs .drop-after').count(), 1);
    await g.screenshot('tauri-m119-tab-drag');
    await d.over(1, 0);
    assert.equal(await tab.nth(1).evaluate((e) => e.classList.contains('drop-before')), true, 'bar before tab 2');
    await d.over(2, 1);

    await win.evaluate((u) => window.guppy.tabs.create(u), pages[0]);
    await sleep(500);
    assert.equal(await tab.count(), 3, 'bar not redrawn during the drag');
    await d.drop();
    await until(async () => JSON.stringify(await order()) === JSON.stringify([pages[1], pages[2], pages[0], pages[0]]), 'order after the drop');
    await until(async () => (await tab.count()) === 4, 'bar replayed after the drop');
    assert.equal(await win.locator('#tabs .dragging, #tabs .drop-before, #tabs .drop-after').count(), 0, 'feedback cleared');
    assert.notEqual((await list()).find((t) => t.active).id, activeBefore);
    const viewsAfter = await webviews();
    assert.ok(viewsBefore.split(',').every((label) => viewsAfter.split(',').includes(label)), 'same webviews (nothing recreated)');

    const before = await order();
    await d.start(0);
    await d.over(3, 1);
    await win.keyboard.press('Escape');
    assert.equal(await win.locator('#tabs .drop-before, #tabs .drop-after, #tabs .dragging').count(), 0, 'feedback cleared by Escape');
    await d.over(3, 1);
    await d.drop();
    await sleep(300);
    assert.deepEqual(await order(), before, 'Escape: order unchanged');

    await d.start(1);
    await d.over(1, 1);
    await d.drop();
    await sleep(300);
    assert.deepEqual(await order(), before);

    const act = async () => (await list()).findIndex((t) => t.active);
    const key = (chord) => invoke('test_shortcut', { chord }).then((bound) => assert.equal(bound, true, `${chord} is bound`));
    const count = (await list()).length;
    const activeId = (await list())[await act()].id;
    assert.equal(await act(), 3);
    await key('ctrl+shift+pageup');
    await until(async () => (await act()) === 2, 'Ctrl+Shift+PageUp moves left');
    assert.equal((await list())[2].id, activeId);
    await key('ctrl+shift+pagedown'); await key('ctrl+shift+pagedown');
    await until(async () => (await act()) === 3, 'Ctrl+Shift+PageDown moves right, bounded at the end');
    assert.equal((await list()).length, count);
    for (let i = 0; i < 5; i++) await key('ctrl+shift+pageup');
    await until(async () => (await act()) === 0, 'bounded at the start');

    const last = (await list()).at(-1).id;
    await win.evaluate((id) => window.guppy.tabs.move(id, -50), last);
    await until(async () => (await list())[0].id === last, 'index clamped low');
    await win.evaluate((id) => window.guppy.tabs.move(id, 9999), last);
    await until(async () => (await list()).at(-1).id === last, 'index clamped high');
    for (const bad of [['x', 1], [last, 'a'], [last, 1.5], [999999, 0]]) {
      assert.ok(await win.evaluate(([i, n]) => window.guppy.tabs.move(i, n).then(() => false, () => true), bad), 'refused ' + JSON.stringify(bad));
    }

    const ids = (await list()).map((t) => t.id);
    const box = (i) => tab.nth(i).boundingBox();
    const b0 = await box(0); const bl = await box(3);
    await win.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
    await win.mouse.down();
    await win.mouse.move(b0.x + b0.width / 2 + 10, b0.y + b0.height / 2, { steps: 4 });
    await win.mouse.move(bl.x + bl.width * 0.8, bl.y + bl.height / 2, { steps: 12 });
    await win.mouse.up();
    await until(async () => (await list()).at(-1).id === ids[0], 'real mouse drag reorders');
    assert.deepEqual((await list()).slice(0, 3).map((t) => t.id), ids.slice(1));

    const want = await order();
    await g.close();
    g = await launchApp({ userDataDir: dir });
    const win2 = g.ui;
    const urls = async () => (await win2.evaluate(() => window.guppy.tabs.list())).map((t) => t.url);
    await until(async () => JSON.stringify(await urls()) === JSON.stringify(want), 'order restored with the session');

    for (let i = 0; i < 26; i++) await win2.evaluate((u) => window.guppy.tabs.create(u), pages[i % 3]);
    const n = (await win2.evaluate(() => window.guppy.tabs.list())).length;
    await until(async () => (await win2.locator('#tabs .tab').count()) === n, 'many tabs displayed');
    const widths = await win2.locator('#tabs .tab').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
    assert.ok(Math.min(...widths) >= 24, 'tabs keep a usable width: ' + Math.min(...widths));
    assert.equal(await win2.evaluate(() => {
      const bar = document.getElementById('tabs').getBoundingClientRect();
      const r = document.querySelector('#tabs .tab.active').getBoundingClientRect();
      return r.left >= bar.left - 1 && r.right <= bar.right + 1;
    }), true, 'the active tab is scrolled into view');
    await win2.evaluate(() => document.querySelectorAll('#tabs .tab:not(.active)')[1].classList.add('discarded'));
    await g.screenshot('theme-window', win2);
    const dd = dnd(win2);
    const l0 = (await win2.evaluate(() => window.guppy.tabs.list())).map((t) => t.id);
    await win2.evaluate(() => { document.getElementById('tabs').scrollLeft = 0; });
    await dd.start(0);
    await dd.edge();
    await until(() => win2.evaluate(() => { const s = document.getElementById('tabs'); return s.scrollLeft + s.clientWidth >= s.scrollWidth - 1; }), 'the bar scrolls under a dragged tab');
    await dd.over(n - 1, 1);
    await dd.drop();
    await until(async () => { const l = await win2.evaluate(() => window.guppy.tabs.list()); return l.at(-1).id === l0[0]; }, 'drag works with many tabs');
  } finally {
    await g.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
