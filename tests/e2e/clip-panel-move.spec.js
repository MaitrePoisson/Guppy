// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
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

const SHOTS = process.env.GUPPY_SHOTS_DIR || path.join(__dirname, '..', '..', 'test-output', 'screenshots');

test('the panel moves and resizes by its bar and corner (screen coordinates), by keyboard, collapses, hands focus back on Escape and is found again on reopening', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => response.setHeader('content-type', 'text/html; charset=utf-8').end('<!doctype html><title>Site</title><body style="margin:0;background:#cde"><h1>Site</h1><input id=q aria-label=q>'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `http://127.0.0.1:${server.address().port}/`]);
    await until(async () => (await tabs()).find((t) => t.title === 'Site' && !t.loading), 'page loaded');
    await invoke('test_clip_panel', { window: 1, open: true });
    const p = await until(async () => g.pages().find((q) => q.url().includes('clip.html')), 'panel page');
    await p.waitForFunction(() => document.querySelector('.panel') && !document.documentElement.classList.contains('i18n-pending'));
    const get = () => p.evaluate(() => window.guppyClip.get());
    let last;
    const settle = async (check, label) => until(async () => { last = await get(); return check(last) && last; }, label).catch((e) => { throw new Error(`${e.message} ${JSON.stringify(last)} start ${JSON.stringify(start)}`); });

    const start = await get();
    assert.ok(start.width >= 240 && start.height >= 160 && !start.collapsed);

    await p.evaluate(() => { Element.prototype.setPointerCapture = () => {}; });
    const pointer = (selector, type, screenX, screenY) => p.evaluate(([s, t, x, y]) => document.querySelector(s).dispatchEvent(new PointerEvent(t, { bubbles: true, button: 0, pointerId: 1, screenX: x, screenY: y, clientX: 5000 - x, clientY: 5000 - y })), [selector, type, screenX, screenY]);
    await pointer('#bar', 'pointerdown', 1000, 500);
    await pointer('#bar', 'pointermove', 960, 470);
    const moved = await settle((s) => Math.abs(s.x - (start.x - 40)) < 1.5 && Math.abs(s.y - (start.y - 30)) < 1.5, 'moved by the bar');
    await pointer('#bar', 'pointermove', 1000 - 4000, 500 - 4000);
    const corner = await settle((s) => s.x === 0 && s.y < 100, 'bounded at the top left');
    const page = await invoke('test_state');
    assert.ok(corner.x >= 0 && corner.y >= 0, JSON.stringify({ corner, page: page.webviews.length }));
    await pointer('#bar', 'pointerup', 1000 - 4000, 500 - 4000);
    await pointer('#bar', 'pointermove', 0, 0);
    await sleep(300);
    assert.deepEqual(await get(), corner, 'no move once the pointer is released');

    await pointer('#grip', 'pointerdown', 100, 100);
    await pointer('#grip', 'pointermove', 140, 130);
    const grown = await settle((s) => Math.abs(s.width - (corner.width + 40)) < 1.5 && Math.abs(s.height - (corner.height + 30)) < 1.5, 'grown by the corner');
    await pointer('#grip', 'pointermove', 100 - 2000, 100 - 2000);
    const small = await settle((s) => s.width === 240 && s.height === 160, 'minimum size');
    await pointer('#grip', 'pointerup', 0, 0);

    await p.evaluate(() => window.guppyClip.move(300, 300));
    await p.locator('#bar').focus();
    const before = await settle((s) => s.x === 300 && s.y === 300, 'placed');
    await p.keyboard.press('ArrowRight');
    await settle((s) => s.x === 316 && s.y === 300, 'arrow moves by 16');
    await p.keyboard.press('Shift+ArrowUp');
    await settle((s) => s.x === 316 && s.y === 236, 'shift+arrow moves by 64');
    await p.keyboard.press('Alt+ArrowRight');
    await settle((s) => s.width === before.width + 16 && s.height === before.height, 'Alt+arrow resizes by 16');
    await p.keyboard.press('Alt+Shift+ArrowDown');
    await settle((s) => s.width === before.width + 16 && s.height === before.height + 64, 'Alt+Shift+arrow resizes by 64');

    await p.locator('#collapse').click();
    await settle((s) => s.collapsed, 'collapsed');
    assert.equal(await p.locator('#collapse').getAttribute('aria-expanded'), 'false');
    const state = await invoke('test_state');
    const bar = state.webviews.find((w) => w.label === 'clip-1');
    assert.ok(bar.height <= 40 * state.scale + 1, 'the view is only the bar when collapsed');
    await p.locator('#collapse').click();
    await settle((s) => !s.collapsed, 'expanded again');

    await invoke('test_focus', { label: 'clip-1' });
    await p.locator('#bar').focus();
    await until(async () => (await invoke('test_has_focus', { label: 'clip-1' })) === true, 'the panel has focus');
    await p.keyboard.press('Escape');
    await until(async () => (await invoke('test_has_focus', { label: 'clip-1' })) === false, 'focus left the panel');

    await p.locator('#collapse').click();
    const remembered = await settle((s) => s.collapsed, 'collapsed before closing');
    await invoke('test_clip_panel', { window: 1, open: false });
    await until(async () => !g.pages().find((q) => q.url().includes('clip.html')), 'panel closed');
    await invoke('test_clip_panel', { window: 1, open: true });
    const again = await until(async () => g.pages().find((q) => q.url().includes('clip.html')), 'panel reopened');
    await again.waitForFunction(() => document.querySelector('.panel.collapsed'));
    assert.deepEqual(await again.evaluate(() => window.guppyClip.get()), remembered);

    await again.locator('#collapse').click();
    await again.locator('#bar').focus();
    const style = await again.evaluate(() => { const s = getComputedStyle(document.querySelector('.panel')); return { border: s.borderTopWidth, bg: s.backgroundColor, focus: document.querySelector('.panel').matches(':focus-within') }; });
    assert.equal(style.focus, true);
    assert.ok(parseFloat(style.border) >= 2.5, style.border);
    assert.notEqual(style.bg, 'rgba(0, 0, 0, 0)');
    const labels = await again.evaluate(() => [...document.querySelectorAll('button, [role=group], [role=region], #grip')].filter((e) => !e.getAttribute('aria-label') && !e.title && !e.textContent.trim()).map((e) => e.id));
    assert.deepEqual(labels, []);

    fs.mkdirSync(SHOTS, { recursive: true });
    assert.equal(await again.locator('#content').isVisible(), false, 'nothing to act on while the list is empty');
    assert.equal(await again.locator('#empty').isVisible(), true);
    await again.locator('#bar').focus();
    for (const [w, h] of [[800, 600], [1280, 800]]) {
      await invoke('test_window', { action: 'size', width: w, height: h });
      await sleep(600);
      const st = await invoke('test_state');
      const view = st.webviews.find((x) => x.label === 'clip-1');
      const site = st.webviews.find((x) => x.label.startsWith('tab-'));
      assert.ok(view.x >= site.x - 1 && view.y >= site.y - 1 && view.x + view.width <= site.x + site.width + 1 && view.y + view.height <= site.y + site.height + 1, `inside the page at ${w}x${h}`);
      for (const [name, theme, media] of [['light', 'light', { forcedColors: 'none' }], ['dark', 'dark', { forcedColors: 'none' }], ['forced', 'light', { forcedColors: 'active' }]]) {
        await invoke('settings_set', { patch: { theme } });
        await until(async () => (await again.evaluate(() => document.documentElement.dataset.theme)) === theme, 'theme ' + theme);
        await again.emulateMedia({ ...media, reducedMotion: 'reduce' });
        await sleep(150);
        await again.screenshot({ path: path.join(SHOTS, `clip-panel-move-${w}-${name}.png`) });
      }
    }
    await again.screenshot({ path: path.join(SHOTS, 'clip-panel-move.png') });
    assert.ok(grown.width > 0 && small.width === 240 && moved.x !== start.x);
  } finally {
    await g.close().catch(() => {});
    server.close();
  }
});
