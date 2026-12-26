// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn().catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

test('the toast appears at the bottom centre with its text, keeps the focus, is replaced by the next one and goes away', { timeout: 240000 }, async () => {
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const toast = () => g.pages().find((p) => p.url().includes('toast.html'));
    const text = (page) => page.evaluate(() => document.getElementById('toast').textContent);
    const webview = async () => (await invoke('test_state')).webviews.find((w) => w.label === 'clip-toast-1');
    const tab = (await g.ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.active).id;
    await invoke('test_focus', { label: 'tab-' + tab });
    assert.equal(await invoke('test_has_focus', { label: 'tab-' + tab }), true);
    assert.equal(toast(), undefined);
    await invoke('test_clip_toast', { window: 1, kind: 'copied' });
    const page = await until(async () => { const p = toast(); return p && (await text(p)) ? p : null; }, 'toast text');
    assert.match(page.url(), /#copied$/);
    assert.equal(await text(page), 'Copied as Markdown');
    assert.equal(await page.evaluate(() => document.getElementById('toast').getAttribute('role')), 'status');
    const state = await invoke('test_state');
    const [scale, bar, site] = [state.scale, state.webviews.find((w) => w.label === 'clip-toast-1'), state.webviews.find((w) => w.label === 'tab-' + tab)];
    const centre = (w) => w.x + w.width / 2;
    assert.ok(Math.abs(centre(bar) - centre(site)) <= 2, 'centred on the page');
    assert.ok(bar.y + bar.height <= site.y + site.height && bar.y > site.y + site.height / 2, 'in the bottom half of the page');
    assert.equal(await invoke('test_hit', { x: centre(bar) / scale, y: (bar.y + bar.height / 2) / scale }), 'clip-toast-1', 'drawn above the page');
    assert.equal(await invoke('test_has_focus', { label: 'tab-' + tab }), true, 'the site keeps the focus');
    assert.equal(await invoke('test_has_focus', { label: 'clip-toast-1' }), false);
    await sleep(400);
    await g.screenshot('clip-toast-light', page);
    await sleep(1200);
    await invoke('test_clip_toast', { window: 1, kind: 'failed' });
    await until(async () => (await text(page)) === 'Capture failed', 'replaced text');
    assert.equal((await invoke('test_state')).webviews.filter((w) => w.label.startsWith('clip-toast')).length, 1, 'one at a time');
    await sleep(1800);
    assert.ok(await webview(), 'the replacement restarts the delay');
    await until(async () => !(await webview()), 'toast destroyed', 6000);
    assert.equal(await invoke('test_has_focus', { label: 'tab-' + tab }), true, 'the site still has the focus');
    await invoke('settings_set', { patch: { theme: 'dark' } });
    await invoke('test_clip_toast', { window: 1, kind: 'pinned' });
    const dark = await until(async () => { const p = toast(); return p && (await text(p)) === 'Pinned' ? p : null; }, 'dark toast');
    await until(async () => (await dark.evaluate(() => document.documentElement.dataset.theme)) === 'dark', 'dark theme');
    await sleep(400);
    await g.screenshot('clip-toast-dark', dark);
  } finally {
    await g.close();
  }
});
