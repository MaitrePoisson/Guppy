const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp, SHOTS_DIR } = require('../helpers/tauri-launch');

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

async function start() {
  const server = http.createServer((_request, response) => { response.setHeader('content-type', 'text/html; charset=utf-8'); response.end(PAGE); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-find-'));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const act = async () => (await tabs()).find((t) => t.active);
  await until(async () => (await act())?.title === 'Home', 'home');
  const id = (await act()).id;
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, url]);
  await until(async () => { const t = await act(); return t.title === 'Find' && !t.loading; }, 'page loaded');
  const bar = () => g.pages().find((p) => p.url().includes('find.html'));
  const barReady = () => until(async () => {
    const page = bar();
    return page && (await page.evaluate(() => document.activeElement.id === 'q' && document.querySelector('[data-i18n-placeholder]').placeholder !== '')) ? page : null;
  }, 'bar open with a focused field');
  const count = (page) => page.evaluate(() => document.getElementById('count').textContent);
  const counts = (page, expected) => until(async () => (await count(page)) === expected, `counter ${expected}`);
  const webview = async (label) => (await invoke('test_state')).webviews.find((w) => w.label === label);
  const stop = async () => { await g.close().catch(() => {}); server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { g, id, url, invoke, bar, barReady, count, counts, webview, stop, tab: () => g.pages().find((p) => p.url().startsWith(url)) };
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

    await bar.keyboard.type('guppy');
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

    await bar.evaluate(() => { const q = document.getElementById('q'); q.select(); });
    await bar.keyboard.type('zzzz');
    await t.counts(bar, '0 of 0');
    await bar.keyboard.press('Enter');
    await t.counts(bar, '0 of 0');
    await bar.evaluate(() => { const q = document.getElementById('q'); q.select(); });
    await bar.keyboard.press('Backspace');
    await t.counts(bar, '');

    await bar.keyboard.type('guppy');
    await t.counts(bar, '1 of 3');
    await bar.keyboard.press('Escape');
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
