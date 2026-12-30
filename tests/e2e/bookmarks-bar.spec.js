// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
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

const labels = (entries) => entries.map((e) => (e.type === 'separator' ? '-' : e.label));
const menuLabels = (entries) => entries.flatMap((e) => (e.type === 'item' ? [e.label] : e.type === 'submenu' ? [e.label, ...menuLabels(e.items)] : []));

test('Bookmarks bar: Ctrl+Shift+B, layout, click, folder menu, context menu, overflow, persistence', { timeout: 360000 }, async () => {
  const srv = http.createServer((q, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<title>Page ${q.url.slice(1)}</title>${q.url}`);
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-bar-e2e-'));
  let g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const go = async (url, title) => {
      await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]);
      await until(async () => { const t = await act(); return t.url === url && t.title === title && !t.loading; }, 'navigation ' + url);
    };
    const barShown = () => g.ui.evaluate(() => !document.getElementById('bookmarks-bar').hidden);
    const names = () => g.ui.evaluate(() => [...document.querySelectorAll('#bm-items .bm')].filter((b) => !b.hidden).map((b) => b.textContent));
    const hiddenNames = () => g.ui.evaluate(() => [...document.querySelectorAll('#bm-items .bm')].filter((b) => b.hidden).map((b) => b.textContent));
    const item = (text) => g.ui.locator('#bm-items .bm', { hasText: text });
    const bounds = async () => {
      const s = await invoke('test_state');
      const at = (label) => s.webviews.find((w) => w.label === label);
      const ui = s.webviews.find((w) => w.label.startsWith('ui-'));
      return { ui, tab: at(`tab-${(await act()).id}`), scale: s.scale, height: s.mainSize.height };
    };
    const px = (n, scale) => Math.round(n * scale);
    const near = (a, b, label) => assert.ok(Math.abs(a - b) <= 2, `${label}: ${a} vs ${b}`);
    const popped = async (trigger) => {
      await invoke('test_context_menu');
      await trigger();
      return until(async () => { const m = await invoke('test_context_menu'); return m && m.entries ? m : null; }, 'menu popup');
    };
    const threeDot = async () => menuLabels(await invoke('test_menu'));
    const shortcut = (chord) => invoke('test_shortcut', { chord });
    const inPage = async (part, code) => (await g.page(part)).evaluate(code);
    const api = (code) => inPage('guppy.localhost/bookmarks', `(async () => { const b = window.guppyInternal.bookmarks; ${code} })()`);

    await until(async () => (await act())?.title === 'Home', 'home');
    assert.equal(await barShown(), false);
    let m = await bounds();
    near(m.ui.height, px(80, m.scale), 'ui height without the bar');
    near(m.tab.y, px(80, m.scale), 'page view right under the navigation bar');
    assert.ok((await threeDot()).includes('Show Bookmarks Bar'));

    for (const p of ['a', 'b', 'c']) {
      await go(`${base}/${p}`, `Page ${p}`);
      await g.ui.locator('#star').click();
      await until(async () => (await act()).bookmarked, 'bookmarked ' + p);
    }
    await go('guppy://bookmarks', 'Bookmarks');
    const folder = await api('return await b.addFolder("Reading")');
    await api(`await b.move((await b.list())[0].id, "${folder.id}", 0)`);
    await go(`${base}/b`, 'Page b');

    await until(barShown, 'bar revealed by the first bookmark');
    await shortcut('ctrl+shift+b');
    await until(async () => !(await barShown()), 'bar hidden');
    await shortcut('ctrl+shift+b');
    await until(barShown, 'bar shown');
    await until(() => g.ui.evaluate(() => document.getElementById('bookmarks-bar').getBoundingClientRect().height > 0), 'bar laid out');
    assert.deepEqual(await g.ui.evaluate(() => { const b = document.getElementById('bookmarks-bar'); const r = b.getBoundingClientRect(); return [b.getAttribute('role'), r.height, r.top]; }), ['toolbar', 32, 80]);
    await invoke('test_update_event', { name: 'error', arg: { message: 'network down' } });
    await until(() => g.ui.evaluate(() => !document.getElementById('update').hidden), 'update error shown');
    await g.ui.evaluate(() => { const b = document.getElementById('blocked'); b.hidden = false; b.querySelector('span').textContent = '9999'; });
    await g.screenshot('theme-window-badges');
    await g.ui.locator('#update').click();
    await until(() => g.ui.evaluate(() => document.getElementById('update').hidden), 'update error dismissed');
    await until(async () => { m = await bounds(); return Math.abs(m.tab.y - px(112, m.scale)) <= 2; }, 'page view moved to y = 112');
    near(m.ui.height, px(112, m.scale), 'ui height with the bar');
    near(m.tab.height, m.height - px(112, m.scale), 'page view height with the bar');
    assert.deepEqual(await names(), ['Page b', 'Page c', 'Reading']);
    assert.equal(await item('Page b').first().getAttribute('title'), `${base}/b`);
    assert.equal((await g.ui.evaluate(() => window.guppy.settings.get())).bookmarksBar, true);
    assert.ok((await threeDot()).includes('Hide Bookmarks Bar'));
    await g.screenshot('tauri-m104-bookmarks-bar');

    const before = (await tabs()).length;
    await item('Page c').click();
    await until(async () => (await act()).url === `${base}/c`, 'click opens in the current tab');
    await item('Page b').focus();
    await g.ui.keyboard.press('Enter');
    await until(async () => (await act()).url === `${base}/b`, 'Enter opens');
    await item('Page c').focus();
    await g.ui.keyboard.press('Space');
    await until(async () => (await act()).url === `${base}/c`, 'Space opens');
    assert.equal((await tabs()).length, before);

    m = await popped(() => item('Reading').click());
    assert.deepEqual(labels(m.entries), ['Page a']);
    await invoke('test_context_pick', { id: m.entries[0].id });
    await until(async () => (await act()).url === `${base}/a`, 'folder entry opens');

    m = await popped(() => item('Page b').click({ button: 'right' }));
    assert.deepEqual(labels(m.entries), ['Open in New Tab', 'Rename…', 'Delete']);
    await invoke('test_context_pick', { id: m.entries[0].id });
    await until(async () => (await tabs()).length === before + 1 && (await act()).url === `${base}/b`, 'opened in a new tab');
    m = await popped(() => item('Page c').click({ button: 'right' }));
    await invoke('test_context_pick', { id: m.entries[1].id });
    await until(async () => (await act()).url === 'guppy://bookmarks', 'rename opens the manager');
    m = await popped(() => item('Page c').click({ button: 'right' }));
    await invoke('test_context_pick', { id: m.entries[2].id });
    await until(async () => (await names()).join() === 'Page b,Reading', 'deleted item leaves the bar');
    m = await popped(() => item('Reading').click({ button: 'right' }));
    assert.deepEqual(labels(m.entries), ['Rename…', 'Delete']);

    await go(`${base}/d`, 'Page d');
    await g.ui.locator('#star').click();
    await until(async () => (await names()).includes('Page d'), 'star adds to the bar');

    await go('guppy://bookmarks', 'Bookmarks');
    for (let i = 1; i <= 6; i++) await api(`await b.addFolder("Long folder name ${i}")`);
    await go(`${base}/d`, 'Page d');
    await invoke('test_window', { action: 'size', width: 600, height: 400 });
    await until(async () => (await hiddenNames()).length > 0 && !(await g.ui.locator('#bm-more').isHidden()), 'overflow button');
    const hidden = await hiddenNames();
    m = await popped(() => g.ui.locator('#bm-more').click());
    assert.deepEqual(labels(m.entries), hidden);
    assert.ok(await g.ui.evaluate(() => { const i = document.getElementById('bm-items'); return i.scrollWidth <= i.clientWidth; }), 'no scrolling in the bar');
    await until(async () => { m = await bounds(); return Math.abs(m.tab.height - (m.height - px(112, m.scale))) <= 2 && m.height < 600 * m.scale + 80; }, 'view follows the resize');
    near(m.tab.y, px(112, m.scale), 'view stays under the bar when narrow');
    await g.screenshot('tauri-m104-bookmarks-overflow');
    await invoke('test_window', { action: 'size', width: 1100, height: 700 });
    await until(async () => (await hiddenNames()).length === 0 && (await g.ui.locator('#bm-more').isHidden()), 'everything fits again');
    await invoke('test_window', { action: 'maximize' });
    await until(async () => { m = await bounds(); return Math.abs(m.tab.height - (m.height - px(112, m.scale))) <= 2 && m.height > 700 * m.scale; }, 'maximized: view follows');
    await invoke('test_window', { action: 'unmaximize' });

    await g.close();
    g = await launchApp({ userDataDir: dir, language: 'en' });
    await until(barShown, 'bar shown after relaunch');
    await until(async () => { m = await bounds(); return m.tab && Math.abs(m.tab.y - px(112, m.scale)) <= 2; }, 'view at y = 112 after relaunch');
    await until(async () => (await names()).includes('Page d'), 'items after relaunch');

    await invoke('test_menu_pick', { id: 'bookmarksBar' });
    await until(async () => !(await barShown()), 'bar hidden by the menu entry');
    await until(async () => { m = await bounds(); return Math.abs(m.tab.y - px(80, m.scale)) <= 2; }, 'view back at y = 80');
    assert.equal((await g.ui.evaluate(() => window.guppy.settings.get())).bookmarksBar, false);
    assert.ok((await threeDot()).includes('Show Bookmarks Bar'));
  } finally {
    await g.close().catch(() => {});
    srv.closeAllConnections();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
