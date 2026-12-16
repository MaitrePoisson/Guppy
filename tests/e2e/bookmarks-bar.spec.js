const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { launchApp, capture } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timed out: ' + label);
}

test('Bookmarks bar: Ctrl+Shift+B, layout, click, folder menu, context menu, overflow, persistence', { timeout: 240000 }, async () => {
  const srv = http.createServer((q, res) => { res.setHeader('content-type', 'text/html'); res.end(`<title>Page ${q.url.slice(1)}</title>${q.url}`); });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  let g = await launchApp();
  const dir = g.dir;
  try {
    let win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const go = async (url, title) => {
      await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]);
      await until(async () => { const t = await act(); return t.url === url && t.title === title && !t.loading; }, 'navigation ' + url);
    };
    const bounds = () => g.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return { v: w.contentView.children[w.contentView.children.length - 1].getBounds(), c: w.getContentSize() }; });
    const ctrlShiftB = () => g.app.evaluate(({ BrowserWindow }) => { const v = BrowserWindow.getAllWindows()[0].contentView.children[0]; for (const type of ['keyDown', 'keyUp']) v.webContents.sendInputEvent({ type, keyCode: 'B', modifiers: ['control', 'shift'] }); });
    const barShown = () => win.evaluate(() => !document.getElementById('bookmarks-bar').hidden);
    const names = () => win.evaluate(() => [...document.querySelectorAll('#bm-items .bm')].filter((b) => !b.hidden).map((b) => b.textContent));
    const hiddenNames = () => win.evaluate(() => [...document.querySelectorAll('#bm-items .bm')].filter((b) => b.hidden).map((b) => b.textContent));
    const inTab = (url, code) => g.app.evaluate(({ webContents }, [u, c]) => webContents.getAllWebContents().find((w) => w.getURL().replace(/\/$/, '') === u).executeJavaScript(c), [url, code]);
    // Native popups are captured instead of shown; the last menu is kept (labels + a way to click an entry by its path).
    await g.app.evaluate(({ Menu }) => { Menu.prototype.popup = function () { globalThis.__last = this; }; });
    const popped = async (trigger) => {
      await g.app.evaluate(() => { globalThis.__last = null; });
      await trigger();
      return until(() => g.app.evaluate(() => globalThis.__last && globalThis.__last.items.map((i) => i.label)), 'menu popup');
    };
    const choose = (path) => g.app.evaluate((_e, p) => { let m = globalThis.__last; let it; for (const l of p) { it = m.items.find((i) => i.label === l); m = it.submenu; } it.click(); }, path);
    const threeDot = () => popped(() => win.locator('#menu').click());

    // Hidden by default: no row, page view right under the navigation bar.
    await until(async () => (await act())?.title === 'Home', 'home');
    assert.strictEqual(await barShown(), false);
    assert.strictEqual((await bounds()).v.y, 80);
    assert.ok((await threeDot()).includes('Show Bookmarks Bar'));

    // Three bookmarks through the star.
    for (const p of ['a', 'b', 'c']) {
      await go(`${base}/${p}`, `Page ${p}`);
      await win.locator('#star').click();
      await until(async () => (await act()).bookmarked, 'bookmarked ' + p);
    }
    await go('guppy://bookmarks', 'Bookmarks');
    const api = (code) => inTab('guppy://bookmarks', `(async () => { const b = window.guppyInternal.bookmarks; ${code} })()`);
    const folder = await api('return await b.addFolder("Reading")');
    await api(`await b.move((await b.list())[0].id, "${folder.id}", 0)`); // Page a goes into the folder
    await go(`${base}/b`, 'Page b');

    // Ctrl+Shift+B shows the bar: role=toolbar, 32 px, page view moves down to y = 112, state persisted.
    await ctrlShiftB();
    await until(barShown, 'bar shown');
    assert.deepStrictEqual(await win.evaluate(() => { const b = document.getElementById('bookmarks-bar'); return [b.getAttribute('role'), b.getBoundingClientRect().height, b.getBoundingClientRect().top]; }), ['toolbar', 32, 80]);
    await until(async () => (await bounds()).v.y === 112, 'view moved to y = 112');
    assert.deepStrictEqual(await names(), ['Page b', 'Page c', 'Reading']);
    assert.strictEqual(await win.locator('#bm-items .bm').first().getAttribute('title'), `${base}/b`);
    assert.strictEqual((await win.evaluate(() => window.guppy.settings.get())).bookmarksBar, true);
    assert.ok((await threeDot()).includes('Hide Bookmarks Bar'));
    await capture(g, 'bookmarks-bar');

    // Click (and keyboard) opens in the current tab.
    const before = (await tabs()).length;
    await win.locator('#bm-items .bm', { hasText: 'Page c' }).click();
    await until(async () => (await act()).url === `${base}/c`, 'click opens in the current tab');
    await win.locator('#bm-items .bm', { hasText: 'Page b' }).focus();
    await win.keyboard.press('Enter');
    await until(async () => (await act()).url === `${base}/b`, 'Enter opens');
    await win.locator('#bm-items .bm', { hasText: 'Page c' }).focus();
    await win.keyboard.press('Space');
    await until(async () => (await act()).url === `${base}/c`, 'Space opens');
    assert.strictEqual((await tabs()).length, before);

    // Folder: native menu of its children; choosing one opens it.
    assert.deepStrictEqual(await popped(() => win.locator('#bm-items .bm', { hasText: 'Reading' }).click()), ['Page a']);
    await choose(['Page a']);
    await until(async () => (await act()).url === `${base}/a`, 'folder entry opens');

    // Right click: Open in new tab, Rename…, Delete.
    assert.deepStrictEqual(await popped(() => win.locator('#bm-items .bm', { hasText: 'Page b' }).click({ button: 'right' })), ['Open in New Tab', 'Rename…', 'Delete']);
    await choose(['Open in New Tab']);
    await until(async () => (await tabs()).length === before + 1 && (await act()).url === `${base}/b`, 'opened in a new tab');
    await popped(() => win.locator('#bm-items .bm', { hasText: 'Page c' }).click({ button: 'right' }));
    await choose(['Rename…']);
    await until(async () => (await act()).url === 'guppy://bookmarks', 'rename opens the manager');
    await popped(() => win.locator('#bm-items .bm', { hasText: 'Page c' }).click({ button: 'right' }));
    await choose(['Delete']);
    await until(async () => (await names()).join() === 'Page b,Reading', 'deleted item leaves the bar');

    // The star adds to the bar.
    await go(`${base}/d`, 'Page d');
    await win.locator('#star').click();
    await until(async () => (await names()).includes('Page d'), 'star adds to the bar');

    // Overflow: more items than the minimum window width holds → the more button with the hidden items in a native menu.
    await go('guppy://bookmarks', 'Bookmarks');
    for (let i = 1; i <= 6; i++) await api(`await b.addFolder("Long folder name ${i}")`);
    await go(`${base}/d`, 'Page d');
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(600, 400));
    await until(async () => (await hiddenNames()).length > 0 && !(await win.locator('#bm-more').isHidden()), 'overflow button');
    const hidden = await hiddenNames();
    const entries = await popped(() => win.locator('#bm-more').click());
    assert.deepStrictEqual(entries, hidden);
    assert.ok(await win.evaluate(() => { const i = document.getElementById('bm-items'); return i.scrollWidth <= i.clientWidth; }), 'no scrolling in the bar');
    assert.strictEqual((await bounds()).v.y, 112);
    assert.strictEqual((await bounds()).v.height, 400 - 112, 'view follows the resize');
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 700));
    await until(async () => (await hiddenNames()).length === 0 && (await win.locator('#bm-more').isHidden()), 'everything fits again');
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize());
    await until(async () => { const b = await bounds(); return b.v.height === b.c[1] - 112; }, 'maximized: view follows');
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());

    // Persistence after a relaunch.
    await g.close();
    g = await launchApp({ userDataDir: dir });
    win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    await until(barShown, 'bar shown after relaunch');
    await until(async () => (await bounds()).v.y === 112, 'view at y = 112 after relaunch');
    await until(async () => (await names()).includes('Page d'), 'items after relaunch');

    // Ctrl+Shift+B hides it again; the view goes back up.
    await g.app.evaluate(({ Menu }) => { Menu.prototype.popup = function () { globalThis.__last = this; }; });
    await ctrlShiftB();
    await until(async () => !(await barShown()), 'bar hidden');
    await until(async () => (await bounds()).v.y === 80, 'view back at y = 80');
    assert.strictEqual((await win.evaluate(() => window.guppy.settings.get())).bookmarksBar, false);
    assert.ok((await popped(() => win.locator('#menu').click())).includes('Show Bookmarks Bar'));
  } finally {
    await g.close();
    srv.close();
  }
});
