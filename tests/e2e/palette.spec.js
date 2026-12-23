// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const escape = (page) => page.keyboard.press('Escape').catch(() => {});

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn().catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

async function start({ settings = {} } = {}) {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end('<!doctype html><title>Palette</title><body style="margin:0"><p>page</p><input id=f>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-palette-'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ language: 'en', ...settings }));
  const g = await launchApp({ language: null, userDataDir: dir });
  const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
  const act = async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
  await until(async () => (await act())?.title === 'Home', 'home');
  const id = (await act()).id;
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, url]);
  await until(async () => { const t = await act(); return t.title === 'Palette' && !t.loading; }, 'page loaded');
  const overlays = () => g.pages().filter((p) => p.url().includes('palette.html'));
  const ready = (count = 1) => until(async () => {
    const pages = overlays();
    if (pages.length !== count) return null;
    const ok = await Promise.all(pages.map((p) => p.evaluate(() => document.activeElement.id === 'q' && document.getElementById('q').placeholder !== '' && !document.documentElement.classList.contains('i18n-pending'))));
    return ok.every(Boolean) ? pages[pages.length - 1] : null;
  }, 'palette open with a focused field');
  const webview = async (label) => (await invoke('test_state')).webviews.find((w) => w.label === label);
  const gone = (label) => until(async () => !(await webview(label)), `${label} closed`);
  const focused = (label) => until(() => invoke('test_has_focus', { label }), `${label} focused`);
  const stop = async () => { await g.close().catch(() => {}); server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { g, id, invoke, act, overlays, ready, webview, gone, focused, stop, tab: () => g.pages().find((p) => p.url().startsWith(url)) };
}

test('Ctrl+K opens a centred card with the field focused, Escape and Ctrl+K close it and give the focus back to the page', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    assert.equal(t.overlays().length, 0);
    assert.equal(await t.invoke('test_shortcut', { chord: 'ctrl+k' }), true);
    const page = await t.ready();
    assert.equal(await page.evaluate(() => document.querySelector('[role=dialog]').getAttribute('aria-label')), 'Command palette');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    assert.equal(await page.evaluate(() => document.getElementById('q').value), '');
    const state = await t.invoke('test_state');
    const { scale, mainSize } = state;
    const card = state.webviews.find((w) => w.label === 'palette-1');
    assert.ok(card.width / scale <= 560.5 && card.width / scale > 400, 'at most 560 wide');
    assert.ok(Math.abs(card.x + card.width / 2 - mainSize.width / 2) <= 2, 'centred');
    assert.equal(await t.invoke('test_hit', { x: (card.x + card.width / 2) / scale, y: (card.y + 20) / scale }), 'palette-1', 'drawn above the page');
    await t.g.screenshot('palette-dark', page);

    await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    await sleep(500);
    assert.equal(t.overlays().length, 0, 'a second Ctrl+K closes it');
    await t.gone('palette-1');
    await t.focused('tab-' + t.id);

    await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    const again = await t.ready();
    await sleep(300);
    assert.equal(t.overlays().length, 1, 'one overlay per window');
    await escape(again);
    await t.gone('palette-1');
    await t.focused('tab-' + t.id);
    assert.equal(await t.tab().evaluate(() => document.title), 'Palette');
  } finally {
    await t.stop();
  }
});

test('Ctrl+K typed in the field closes the palette; Ctrl+K from the address bar returns the focus to it', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    await t.ready();
    const typed = await t.invoke('test_foreground', { label: 'main' }).catch(() => false);
    await t.invoke('test_focus', { label: 'palette-1' });
    const physical = typed && await t.invoke('test_keys', { chord: 'ctrl+k' }).then(() => true, () => false);
    if (!physical) await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    await t.gone('palette-1');
    await t.focused('tab-' + t.id);

    await t.invoke('test_shortcut', { chord: 'ctrl+l' });
    await until(() => t.g.ui.evaluate(() => document.activeElement.id === 'omnibox'), 'address bar focused');
    await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    const page = await t.ready();
    await escape(page);
    await t.gone('palette-1');
    await t.focused('ui-1');
    assert.equal(await t.g.ui.evaluate(() => document.activeElement.id), 'omnibox', 'the address bar keeps its focus');
  } finally {
    await t.stop();
  }
});

test('the card follows the window size and never leaves a 600 by 400 window', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    const page = await t.ready();
    const fits = async (width, height) => {
      const { scale } = await t.invoke('test_state');
      const size = (await t.invoke('test_state')).mainSize;
      const card = await t.webview('palette-1');
      return card.x >= 0 && card.y >= 0 && card.width > 0 && card.height > 0 && card.x + card.width <= size.width + 1 && card.y + card.height <= size.height + 1 && Math.abs(size.width / scale - width) <= 2 && Math.abs(size.height / scale - height) <= 2;
    };
    await t.invoke('test_window', { action: 'size', width: 600, height: 400 });
    await until(() => fits(600, 400), 'inside a 600 by 400 window');
    await t.g.screenshot('palette-narrow', page);
    const narrow = await t.webview('palette-1');
    await t.invoke('test_window', { action: 'size', width: 1100, height: 700 });
    await until(async () => (await t.webview('palette-1')).x > narrow.x && (await t.webview('palette-1')).height > narrow.height && (await fits(1100, 700)), 'follows the growth');
  } finally {
    await t.stop();
  }
});

test('the palette opens in the light theme, from the interface, and each window has its own', { timeout: 240000 }, async () => {
  const t = await start({ settings: { theme: 'light' } });
  try {
    await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    const page = await t.ready();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    await t.g.screenshot('palette-light', page);
    await escape(page);
    await t.gone('palette-1');

    await t.invoke('test_shortcut', { chord: 'ctrl+n' });
    await until(async () => (await t.invoke('test_state')).windows.includes('win-2'), 'second window');
    await until(async () => (await t.webview('ui-2')) && (await t.webview('tab-2')), 'second window views');
    await t.invoke('test_shortcut', { chord: 'ctrl+k', window: 1 });
    await t.ready(1);
    await t.invoke('test_shortcut', { chord: 'ctrl+k', window: 2 });
    await t.ready(2);
    assert.ok(await t.webview('palette-1') && await t.webview('palette-2'), 'one overlay in each window');
    await t.invoke('test_shortcut', { chord: 'ctrl+k', window: 2 });
    await t.gone('palette-2');
    assert.ok(await t.webview('palette-1'), 'the other window keeps its palette');
    await t.invoke('test_shortcut', { chord: 'ctrl+k', window: 2 });
    await t.ready(2);
    await t.invoke('test_window', { action: 'close', window: 'win-2' });
    await t.gone('palette-2');
    assert.ok(await t.webview('palette-1'), 'closing a window does not touch the other palette');
  } finally {
    await t.stop();
  }
});
