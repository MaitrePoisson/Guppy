// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp, SHOTS_DIR } = require('../helpers/launch');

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

const PAGE = `<!doctype html><title>Find</title><body style="margin:0"><p>guppy one</p><p style="margin-top:2500px">guppy two</p><p style="margin-top:2500px">guppy three</p>
<button id=b style="position:fixed;left:30px;top:300px;width:120px;height:40px" onclick="document.title='clicked'">Click</button></body>`;

const CASE_PAGE = '<!doctype html><title>Case</title><body style="margin:0"><p>Guppy and guppy</p><a id=l href="/next">go</a> <a id=h href="#end">anchor</a><p id=end>end</p>';
const PAGES = { '/': PAGE, '/case': CASE_PAGE, '/next': '<!doctype html><title>Next</title>next' };

async function start({ path: route = '/', title = 'Find', env } = {}) {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html; charset=utf-8'); response.end(PAGES[request.url.split(/[#?]/)[0]] ?? PAGE); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}${route}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-find-'));
  const g = await launchApp({ language: 'en', userDataDir: dir, env });
  const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const act = async () => (await tabs()).find((t) => t.active);
  await until(async () => (await act())?.title === 'Home', 'home');
  const id = (await act()).id;
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, url]);
  await until(async () => { const t = await act(); return t.title === title && !t.loading; }, 'page loaded');
  const bar = () => g.pages().find((p) => p.url().includes('find.html'));
  const barReady = () => until(async () => {
    const page = bar();
    return page && (await page.evaluate(() => document.activeElement.id === 'q' && document.querySelector('[data-i18n-placeholder]').placeholder !== '')) ? page : null;
  }, 'bar open with a focused field');
  const count = (page) => page.evaluate(() => document.getElementById('count').textContent);
  const counts = (page, expected) => until(async () => (await count(page)) === expected, `counter ${expected}`).catch(async (e) => { throw new Error(`${e.message} (shows "${await count(page).catch(() => '?')}", field "${await page.evaluate(() => document.getElementById('q').value).catch(() => '?')}")`); });
  const webview = async (label) => (await invoke('test_state')).webviews.find((w) => w.label === label);
  const stop = async () => { await g.close().catch(() => {}); server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { g, id, url, invoke, tabs, act, bar, barReady, count, counts, webview, stop, tab: () => g.pages().find((p) => p.url().startsWith(url)) };
}

test('Ctrl+F opens the bar, the counter reads n of N, Enter and Shift+Enter loop, Escape closes it', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    assert.equal(t.bar(), undefined);
    assert.equal(await t.invoke('test_shortcut', { chord: 'ctrl+f' }), true);
    const bar = await t.barReady();
    assert.equal(await bar.evaluate(() => document.querySelector('[role=search]').getAttribute('aria-label')), 'Find in page');
    assert.equal(await bar.evaluate(() => document.getElementById('count').getAttribute('aria-live')), 'polite');

    await t.invoke('test_shortcut', { chord: 'ctrl+f' });
    await sleep(500);
    assert.equal(t.g.pages().filter((p) => p.url().includes('find.html')).length, 1, 'a repeated Ctrl+F opens no second bar');

    await typeIn(bar, 'guppy');
    await t.counts(bar, '1 of 3');
    assert.equal(await bar.evaluate(() => document.activeElement.id), 'q', 'the field keeps the focus while searching');
    await bar.keyboard.press('Enter');
    await t.counts(bar, '2 of 3');
    await bar.keyboard.press('Enter');
    await t.counts(bar, '3 of 3');
    await bar.keyboard.press('Enter');
    await t.counts(bar, '1 of 3');
    await bar.keyboard.press('Shift+Enter');
    await t.counts(bar, '3 of 3');
    await bar.keyboard.press('Shift+Enter');
    await t.counts(bar, '2 of 3');
    await bar.evaluate(() => document.getElementById('prev').click());
    await t.counts(bar, '1 of 3');
    await bar.evaluate(() => document.getElementById('next').click());
    await t.counts(bar, '2 of 3');
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    await t.g.screenshot('tauri-m101-find', t.tab());
    assert.notEqual(await bar.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--gp-bg').trim()), '', 'theme tokens loaded');
    assert.equal(await bar.evaluate(() => document.getElementById('case').getAttribute('aria-pressed')), 'false');
    await t.g.screenshot('find-bar', bar).catch(() => {});

    await bar.evaluate(() => { const q = document.getElementById('q'); q.select(); });
    await typeIn(bar, 'zzzz');
    await t.counts(bar, '0 of 0');
    await bar.keyboard.press('Enter');
    await t.counts(bar, '0 of 0');
    await bar.evaluate(() => { const q = document.getElementById('q'); q.select(); });
    await bar.keyboard.press('Backspace');
    await t.counts(bar, '');

    await typeIn(bar, 'guppy');
    await t.counts(bar, '1 of 3');
    await bar.keyboard.press('Escape').catch(() => {});
    await until(async () => !t.bar(), 'bar closed');
    assert.equal(await t.webview('find-1'), undefined);
    assert.equal(await t.invoke('test_has_focus', { label: 'tab-' + t.id }), true, 'the page gets the focus back');
    assert.equal(await t.tab().evaluate(() => document.title), 'Find');
  } finally {
    await t.stop();
  }
});

test('the bar sits top right of the content, above the active tab, and follows the window size', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await t.invoke('test_shortcut', { chord: 'ctrl+f' });
    await t.barReady();
    const state = await t.invoke('test_state');
    const scale = state.scale;
    const bar = state.webviews.find((w) => w.label === 'find-1');
    const tab = state.webviews.find((w) => w.label === 'tab-' + t.id);
    assert.deepEqual([Math.round(bar.width / scale), Math.round(bar.height / scale)], [360, 44]);
    assert.equal(Math.round(bar.y / scale), Math.round(tab.y / scale) + 8);
    assert.equal(Math.round((bar.x + bar.width) / scale), Math.round((tab.x + tab.width) / scale) - 24);
    const above = await t.invoke('test_hit', { x: (bar.x + bar.width / 2) / scale, y: (bar.y + bar.height / 2) / scale });
    assert.equal(above, 'find-1', 'the bar is drawn above the page');
    const beside = await t.invoke('test_hit', { x: 40, y: (bar.y + bar.height / 2) / scale });
    assert.equal(beside, 'tab-' + t.id, 'the page stays clickable beside the bar');

    await t.invoke('test_window', { action: 'size', width: 700, height: 500 });
    await until(async () => {
      const moved = await t.webview('find-1');
      const page = await t.webview('tab-' + t.id);
      return moved && page && Math.round((moved.x + moved.width) / scale) === Math.round((page.x + page.width) / scale) - 24 && moved.x !== bar.x;
    }, 'bar follows the resize');
  } finally {
    await t.stop();
  }
});

const barIds = (t) => t.g.pages().filter((p) => p.url().includes('find.html')).length;
const typeIn = async (page, text) => {
  const read = () => page.evaluate(() => { const q = document.getElementById('q'); return { value: q.value, a: q.selectionStart, b: q.selectionEnd }; });
  const { value, a, b } = await read();
  const expected = value.slice(0, a) + text + value.slice(b);
  for (let attempt = 0; attempt < 5; attempt++) {
    await page.keyboard.type(text);
    const end = Date.now() + 1500;
    while (Date.now() < end) { if ((await read()).value === expected) return; await sleep(50); }
    await page.evaluate(([v, x, y]) => { const q = document.getElementById('q'); q.value = v; q.focus(); q.setSelectionRange(x, y); }, [value, a, b]);
  }
  assert.equal((await read()).value, expected, 'the keys typed in the field');
};
const closedBar = (t) => until(async () => !t.bar() && !(await t.webview('find-1')), 'bar closed');
const openBar = async (t) => { await t.invoke('test_shortcut', { chord: 'ctrl+f' }); return t.barReady(); };

test('Match case changes the count and restarts the search; the choice survives closing the bar', { timeout: 240000 }, async () => {
  const t = await start({ path: '/case', title: 'Case' });
  try {
    let bar = await openBar(t);
    const pressed = () => bar.evaluate(() => document.getElementById('case').getAttribute('aria-pressed'));
    assert.equal(await pressed(), 'false');
    await typeIn(bar, 'guppy');
    await t.counts(bar, '1 of 2');
    await bar.evaluate(() => document.getElementById('case').click());
    await t.counts(bar, '1 of 1');
    assert.equal(await pressed(), 'true');
    await bar.evaluate(() => { const q = document.getElementById('q'); q.select(); });
    await typeIn(bar, 'Guppy');
    await t.counts(bar, '1 of 1');
    await typeIn(bar, 'x');
    await t.counts(bar, '0 of 0');
    await bar.keyboard.press('Escape').catch(() => {});
    await closedBar(t);
    bar = await openBar(t);
    assert.equal(await pressed(), 'true', 'the option is kept while the window lives');
    await typeIn(bar, 'guppy');
    await t.counts(bar, '1 of 1');
    await bar.evaluate(() => document.getElementById('case').click());
    await t.counts(bar, '1 of 2');
  } finally {
    await t.stop();
  }
});

test('the bar closes on reload and navigation, not on an anchor or pushState, nor on a tab switch back', { timeout: 240000 }, async () => {
  const t = await start({ path: '/case', title: 'Case' });
  try {
    const bar = await openBar(t);
    await typeIn(bar, 'guppy');
    await t.counts(bar, '1 of 2');
    await t.tab().evaluate(() => document.getElementById('h').click());
    await sleep(1500);
    assert.equal(barIds(t), 1, 'an anchor keeps the bar');
    await t.tab().evaluate(() => history.pushState({}, '', '/case?pushed'));
    await sleep(1500);
    assert.equal(barIds(t), 1, 'pushState keeps the bar');
    await t.counts(bar, '1 of 2');

    await t.g.ui.evaluate((id) => window.guppy.tabs.action(id, 'reload'), t.id);
    await closedBar(t);
    await until(async () => { const tab = await t.act(); return !tab.loading; }, 'reloaded');

    const reopened = await openBar(t);
    await typeIn(reopened, 'guppy');
    await t.counts(reopened, '1 of 2');
    await t.tab().evaluate(() => document.getElementById('l').click());
    await closedBar(t);
    await until(async () => (await t.act()).title === 'Next', 'navigated');
    assert.equal(await t.g.pages().find((p) => p.url().endsWith('/next')).evaluate(() => window.getSelection().toString()), '');
    assert.equal(await t.invoke('test_has_focus', { label: 'tab-' + t.id }), true, 'the page keeps the focus');

    await openBar(t);
    await t.g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    await closedBar(t);
  } finally {
    await t.stop();
  }
});

test('a search works in a tab that slept and was woken up', { timeout: 240000 }, async () => {
  const t = await start({ path: '/case', title: 'Case', env: { GUPPY_DISCARD_MS: '1500' } });
  try {
    await t.g.ui.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await until(async () => (await t.tabs()).find((x) => x.id === t.id)?.discarded, 'first tab asleep');
    await t.g.ui.evaluate((id) => window.guppy.tabs.activate(id), t.id);
    await until(async () => { const tab = await t.act(); return tab.id === t.id && tab.title === 'Case' && !tab.loading && !tab.discarded; }, 'woken up');
    const bar = await openBar(t);
    await typeIn(bar, 'guppy');
    await t.counts(bar, '1 of 2');
    assert.equal(barIds(t), 1);
  } finally {
    await t.stop();
  }
});
