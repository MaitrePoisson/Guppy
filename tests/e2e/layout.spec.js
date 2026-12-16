const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const { launchApp, capture, ROOT } = require('../helpers/launch');

const fx = (n) => pathToFileURL(path.join(ROOT, 'tests', 'fixtures', n)).href;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timed out: ' + label);
}

test('Layout at 600x400: toolbar without overflow, omnibox visible, tabs without overlap', { timeout: 90000 }, async () => {
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tab = win.locator('#tabs .tab');
    await until(async () => (await tab.count()) === 1, 'initial tab');
    const [t0] = await win.evaluate(() => window.guppy.tabs.list());
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [t0.id, fx('page-a.html')]);
    await until(async () => (await tab.locator('.title').first().textContent()) === 'Page A', 'title Page A');
    await capture(g, 'm14-one-tab');

    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(600, 400));
    for (let i = 0; i < 9; i++) await win.evaluate((u) => window.guppy.tabs.create(u), fx(i % 2 ? 'page-b.html' : 'page-a.html'));
    await until(async () => (await tab.count()) === 10, '10 tabs');
    await until(async () => (await win.evaluate(() => innerWidth)) === 600, 'window 600 px');
    await sleep(300);

    const m = await win.evaluate(() => {
      const r = (e) => e.getBoundingClientRect();
      const tb = document.getElementById('toolbar'), bar = document.getElementById('tabbar');
      const omni = r(document.getElementById('omnibox'));
      const tabs = [...document.querySelectorAll('#tabs .tab')].map(r);
      const nt = r(document.getElementById('newtab'));
      return {
        toolbar: [tb.scrollWidth, tb.clientWidth], tabbar: [bar.scrollWidth, bar.clientWidth],
        omni: { w: omni.width, left: omni.left, right: omni.right },
        tabs: tabs.map((t) => ({ l: t.left, r: t.right, w: t.width })),
        newtab: { l: nt.left, r: nt.right }, width: innerWidth,
      };
    });
    assert.ok(m.toolbar[0] <= m.toolbar[1], 'toolbar: ' + m.toolbar);
    assert.ok(m.tabbar[0] <= m.tabbar[1], 'tab bar: ' + m.tabbar);
    assert.ok(m.omni.w >= 150 && m.omni.left >= 0 && m.omni.right <= m.width, 'omnibox visible : ' + JSON.stringify(m.omni));
    for (let i = 1; i < m.tabs.length; i++) assert.ok(m.tabs[i].l >= m.tabs[i - 1].r - 0.5, `tabs ${i - 1}/${i} overlap`);
    assert.ok(m.tabs.every((t) => t.w >= 48 && t.w < 220), 'shrunk tabs: ' + m.tabs.map((t) => Math.round(t.w)));
    assert.ok(m.tabs[m.tabs.length - 1].r <= m.newtab.l + 0.5 && m.newtab.r <= m.width, '"+" visible, after the tabs');
    await capture(g, 'm14-many-tabs');

    // With the bookmarks bar shown, many items: the row neither overflows nor moves the page view out of place (y = 112).
    await win.evaluate(() => window.guppy.settings.set({ bookmarksBar: true }));
    await until(() => win.evaluate(() => !document.getElementById('bookmarks-bar').hidden), 'bar shown');
    const bar = await win.evaluate(() => { const b = document.getElementById('bookmarks-bar'), i = document.getElementById('bm-items'); const r = b.getBoundingClientRect(); return { top: r.top, h: r.height, w: r.width, items: [i.scrollWidth, i.clientWidth], tb: document.getElementById('toolbar').getBoundingClientRect().bottom }; });
    assert.deepStrictEqual([bar.top, bar.h, bar.w], [bar.tb, 32, 600], 'bar under the toolbar, 32 px, full width');
    assert.ok(bar.items[0] <= bar.items[1], 'bar items without overflow');
    const view = await g.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return { b: w.contentView.children[w.contentView.children.length - 1].getBounds(), c: w.getContentSize() }; });
    assert.deepStrictEqual([view.b.y, view.b.height], [112, view.c[1] - 112]);
    await capture(g, 'm14-many-tabs-bar');
  } finally {
    await g.close();
  }
});
