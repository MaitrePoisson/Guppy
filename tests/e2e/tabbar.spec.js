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

test('Tab bar: display, activation, wheel, ✕, "+", last tab replaced', { timeout: 90000 }, async () => {
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tab = win.locator('#tabs .tab');
    const list = () => win.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tab.count()) === 1, 'initial tab displayed');

    // "+": new tab; 3 tabs with local pages
    await win.click('#newtab');
    await until(async () => (await tab.count()) === 2, 'tab created by "+"');
    const [t1, t2] = await list();
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [t1.id, fx('page-a.html')]);
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [t2.id, fx('page-b.html')]);
    await win.evaluate((u) => window.guppy.tabs.create(u), fx('page-a.html'));
    await until(async () => (await tab.count()) === 3, '3 tabs');
    await until(async () => (await tab.locator('.title').allTextContents()).join('|') === 'Page A|Page B|Page A', 'titles displayed');

    // Styled active tab: only one, the last created
    assert.strictEqual(await win.locator('#tabs .tab.active').count(), 1);
    assert.strictEqual(await tab.nth(2).evaluate((e) => e.classList.contains('active')), true);

    // Click = activate
    await tab.nth(0).click();
    await until(async () => tab.nth(0).evaluate((e) => e.classList.contains('active')), 'activation by click');
    assert.strictEqual((await list()).find((t) => t.active).id, t1.id);

    // ✕ visible on hover only (inactive tab)
    const closeVis = (i) => tab.nth(i).locator('.close').evaluate((e) => getComputedStyle(e).visibility);
    await win.mouse.move(600, 500);
    assert.strictEqual(await closeVis(1), 'hidden');
    await tab.nth(1).hover();
    assert.strictEqual(await closeVis(1), 'visible');

    // Truncated title: very long title → ellipsis, bounded width
    await g.app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getTitle() === 'Page B');
      wc.executeJavaScript("document.title = 'A really very very long title that does not fit in a tab'");
    });
    await until(async () => (await tab.nth(1).locator('.title').textContent()).startsWith('A really'), 'long title');
    const m = await tab.nth(1).evaluate((e) => ({ w: e.getBoundingClientRect().width, tr: getComputedStyle(e.querySelector('.title')).textOverflow }));
    assert.strictEqual(m.tr, 'ellipsis');
    assert.ok(m.w <= 220 && m.w >= 120, 'width 120-220: ' + m.w);

    // Spinner: the loading class reflects the loading state
    const spinSeen = win.evaluate(() => new Promise((res) => {
      const mo = new MutationObserver(() => { if (document.querySelector('.tab.loading')) { mo.disconnect(); res(true); } });
      mo.observe(document.getElementById('tabs'), { attributes: true, subtree: true, childList: true });
      setTimeout(() => res(false), 8000);
    }));
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [t1.id, fx('page-b.html')]);
    assert.strictEqual(await spinSeen, true, 'spinner displayed while loading');
    await until(async () => (await win.locator('.tab.loading').count()) === 0, 'spinner removed');

    await capture(g, 'm5-tabbar');

    // Middle click = close; the view is destroyed
    await tab.nth(1).click({ button: 'middle' });
    await until(async () => (await tab.count()) === 2, 'close by middle click');
    assert.strictEqual((await list()).length, 2);

    // ✕ also closes, without activating the tab
    await tab.nth(0).hover();
    await tab.nth(0).locator('.close').click();
    await until(async () => (await tab.count()) === 1, 'close by ✕');

    // Last tab: closable, but always replaced
    const last = (await list())[0].id;
    await tab.nth(0).click({ button: 'middle' });
    await until(async () => { const l = await list(); return l.length === 1 && l[0].id !== last; }, 'last tab replaced');
    assert.strictEqual(await tab.count(), 1);
    assert.strictEqual(await win.locator('#tabs .tab.active').count(), 1);
  } finally {
    await g.close();
  }
});
