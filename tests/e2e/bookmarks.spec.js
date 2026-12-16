const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { launchApp, capture, ROOT, SHOTS_DIR } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

test('Bookmarks: star, sync, guppy:// pages, persistence across two launches', { timeout: 180000 }, async () => {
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
    const star = () => win.locator('#star');
    const starOn = async () => (await star().getAttribute('aria-pressed')) === 'true';
    const inTab = (url, code) => g.app.evaluate(({ webContents }, [u, c]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().replace(/\/$/, '') === u);
      return wc.executeJavaScript(c);
    }, [url, code]);

    // guppy:// page: star disabled, no toggle possible
    await until(async () => (await act())?.title === 'Home', 'home');
    assert.strictEqual(await star().isDisabled(), true);
    assert.strictEqual((await act()).bookmarked, false);

    // Toggle: adds, state follows, removes, re-adds (uniqueness)
    await go(`${base}/a`, 'Page a');
    assert.strictEqual(await star().isEnabled(), true);
    assert.strictEqual(await starOn(), false);
    await star().click();
    await until(starOn, 'star on');
    await star().click();
    await until(async () => !(await starOn()), 'star off');
    await star().click();
    await until(starOn, 'star back on');
    assert.strictEqual((await win.evaluate(() => window.guppy.bookmarks.list())).length, 1);

    // Sync: other page -> off; back -> on; other tab -> off, back -> on
    await go(`${base}/b`, 'Page b');
    assert.strictEqual(await starOn(), false);
    await star().click();
    await until(starOn, 'bookmark b');
    await win.locator('#back').click();
    await until(async () => (await act()).url === `${base}/a` && (await starOn()), 'back on a: star on');
    const first = (await act()).id;
    await win.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await act()).id !== first && (await act()).title === 'Home', 'new tab');
    assert.strictEqual(await starOn(), false);
    assert.strictEqual(await star().isDisabled(), true);
    const second = (await act()).id;
    await win.evaluate((id) => window.guppy.tabs.activate(id), first);
    await until(async () => (await act()).id === first && (await starOn()), 'back on the 1st tab');
    await win.evaluate((id) => window.guppy.tabs.close(id), second); // a single guppy://home tab afterwards

    // Home: clickable grid
    await win.locator('#home').click();
    await until(async () => (await act()).title === 'Home', 'home');
    await until(() => inTab('guppy://home', 'document.querySelectorAll("#favorites .fav").length === 2'), 'grid of 2 bookmarks');
    assert.deepStrictEqual(await inTab('guppy://home', '[...document.querySelectorAll("#favorites .fav .t")].map(e => e.textContent)'), ['Page a', 'Page b']);
    await inTab('guppy://home', 'document.querySelectorAll("#favorites .fav")[0].click()');
    await until(async () => (await act()).url === `${base}/a` && (await starOn()), 'home click -> page a');

    // guppy://bookmarks: list, click, removal synced with the star
    await go('guppy://bookmarks', 'Bookmarks');
    await until(() => inTab('guppy://bookmarks', 'document.querySelectorAll(".bm").length === 2'), 'list of 2 bookmarks');
    const fs_ = (u) => inTab('guppy://bookmarks', u);
    assert.strictEqual(await fs_('document.getElementById("empty").hidden'), true);
    const b64 = await g.app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://bookmarks')).capturePage()).toPNG().toString('base64'));
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOTS_DIR, 'm9-bookmarks-page.png'), Buffer.from(b64, 'base64'));
    await fs_('document.querySelectorAll(".bm .open")[0].click()');
    await until(async () => (await act()).url === `${base}/a`, 'list click -> page a');
    await go('guppy://bookmarks', 'Bookmarks');
    await until(() => inTab('guppy://bookmarks', 'document.querySelectorAll(".bm").length === 2'), 'list (2)');
    await fs_('document.querySelectorAll(".bm .del")[1].click()'); // deletes b (the last added)
    await until(() => inTab('guppy://bookmarks', 'document.querySelectorAll(".bm").length === 1'), 'removal');
    assert.deepStrictEqual((await win.evaluate(() => window.guppy.bookmarks.list())).map((b) => b.url), [`${base}/a`]);
    await go(`${base}/b`, 'Page b');
    assert.strictEqual(await starOn(), false); // b is no longer bookmarked
    await go(`${base}/a`, 'Page a');
    await capture(g, 'm9-star');
    assert.strictEqual(await starOn(), true);

    // v2 channels from the guppy:// page: tree, folder, rename, move, validation of the arguments
    await go('guppy://bookmarks', 'Bookmarks');
    const api = (code) => inTab('guppy://bookmarks', `(async () => { const b = window.guppyInternal.bookmarks; ${code} })()`);
    const shape = 'const sh = (ns) => ns.map((n) => n.children ? [n.title, sh(n.children)] : n.title);';
    const folder = await api('return await b.addFolder("  Reading  ")');
    assert.strictEqual(folder.title, 'Reading');
    assert.deepStrictEqual(await api(`${shape} return sh(await b.tree())`), ['Page a', ['Reading', []]]);
    await api(`await b.rename("${folder.id}", "Read"); await b.move((await b.list())[0].id, "${folder.id}", 0)`);
    assert.deepStrictEqual(await api(`${shape} return sh(await b.tree())`), [['Read', ['Page a']]]);
    for (const bad of ['b.rename("", "x")', 'b.rename("' + folder.id + '", "  ")', 'b.move("' + folder.id + '", "' + folder.id + '", 0)', 'b.move("x", null, 1.5)', 'b.move("x", null, 99999)', 'b.addFolder(5)', 'b.addFolder("x", 7)'])
      assert.strictEqual(await api(`try { await ${bad}; return 'ok'; } catch { return 'refused'; }`), 'refused', bad);
    assert.deepStrictEqual(await api(`${shape} return sh(await b.tree())`), [['Read', ['Page a']]]);
    assert.strictEqual(await api('return typeof window.guppyInternal.bookmarks.tree'), 'function');
    await api(`await b.move((await b.list())[0].id, null, 0); await b.remove("${folder.id}")`); // back to the earlier state
    assert.deepStrictEqual((await win.evaluate(() => window.guppy.bookmarks.list())).map((b) => b.url), [`${base}/a`]);
    // the main-window API does not expose the v2 channels
    assert.strictEqual(await win.evaluate(() => typeof window.guppy.bookmarks.tree), 'undefined');

    // Persistence: second launch with the same profile
    await win.evaluate(() => window.guppy.settings.set({ restoreTabs: false })); // this test expects the home page on relaunch
    await g.close();
    g = await launchApp({ userDataDir: dir });
    win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    assert.deepStrictEqual((await win.evaluate(() => window.guppy.bookmarks.list())).map((b) => [b.title, b.url]), [['Page a', `${base}/a`]]);
    await until(async () => (await act())?.title === 'Home', 'home (2nd launch)');
    await until(() => inTab('guppy://home', 'document.querySelectorAll("#favorites .fav").length === 1'), 'persisted grid');
    await go(`${base}/a`, 'Page a');
    await until(starOn, 'star on after relaunch');
    await star().click(); // the removal persists too
    await until(async () => !(await starOn()), 'removal (2)');
    await g.close();
    g = await launchApp({ userDataDir: dir });
    win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    assert.deepStrictEqual(await win.evaluate(() => window.guppy.bookmarks.list()), []);
  } finally {
    await g.close();
    srv.close();
  }
});
