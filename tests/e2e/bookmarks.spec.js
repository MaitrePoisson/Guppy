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
    await fs_('document.querySelectorAll(".bm [data-act=delete]")[1].click()'); // deletes b (the last added)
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

test('Bookmarks manager: folders, rename, move, reorder, drag and drop, delete, filter, refresh, persistence', { timeout: 240000 }, async () => {
  const srv = http.createServer((q, res) => { res.setHeader('content-type', 'text/html'); res.end(`<title>Page ${q.url.slice(1)}</title>${q.url}`); });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'guppy-bm-'));
  // Old-format profile (no type, no parent): the manager must read it as three root bookmarks.
  fs.writeFileSync(path.join(dir, 'bookmarks.json'), JSON.stringify(['Alpha', 'Beta', 'Gamma'].map((n, i) => ({ id: 'id-' + n, title: n, url: `${base}/${n.toLowerCase()}`, addedAt: i }))));
  let g = await launchApp({ userDataDir: dir });
  try {
    let win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const act = async () => (await win.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
    const inPage = (code) => g.app.evaluate(({ webContents }, c) => webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://bookmarks')).executeJavaScript(c), code);
    // Helpers inside the page: the row of a title and one of its buttons.
    const H = 'const row = (t) => [...document.querySelectorAll("#list li")].find((li) => li.querySelector(":scope > .tn .open > span")?.textContent === t); const btn = (t, a) => row(t).querySelector(":scope > .tn [data-act=" + a + "]");';
    const run = (code) => inPage(`(() => { ${H} ${code} })()`);
    const names = () => inPage('[...document.querySelectorAll("#list li")].map((li) => { const r = li.querySelector(":scope > .tn .rename"); return (r ? r.value : li.querySelector(":scope > .tn .open > span").textContent) + "@" + li.getAttribute("aria-level"); })');
    const expectNames = async (want, label) => { let got; try { await until(async () => { got = (await names()).join(' '); return got === want; }, label); } catch (e) { throw new Error(`${e.message}: got "${got}", wanted "${want}"`); } };
    const type = (value) => inPage(`document.querySelector(".rename").value = ${JSON.stringify(value)}`);
    const key = (k) => inPage(`(document.querySelector(".rename") || document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`);
    const shot = async (name) => {
      let err;
      for (let i = 0; i < 20; i++) {
        try {
          const b64 = await g.app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://bookmarks')).capturePage()).toPNG().toString('base64'));
          fs.mkdirSync(SHOTS_DIR, { recursive: true });
          return fs.writeFileSync(path.join(SHOTS_DIR, name + '.png'), Buffer.from(b64, 'base64'));
        } catch (e) { err = e; await sleep(250); }
      }
      throw err;
    };
    // Synthetic drag: dragstart on `src`, dragover on `dst` at fraction `y` of its row, then drop (or dragend). Returns what was visible.
    const dnd = (src, dst, y, drop) => run(`
      const dt = new DataTransfer();
      const ev = (type, el, clientY) => { const e = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientY }); el.dispatchEvent(e); return e; };
      const s = row(${JSON.stringify(src)}).querySelector(":scope > .tn");
      const d = row(${JSON.stringify(dst)}).querySelector(":scope > .tn");
      ev("dragstart", s, 0);
      const dimmed = s.classList.contains("dragging");
      const r = d.getBoundingClientRect();
      const over = ev("dragover", d, r.top + r.height * ${y});
      const marks = [...d.classList].filter((c) => c.startsWith("drop-"));
      if (${drop}) ev("drop", d, r.top + r.height * ${y}); else ev("dragend", s, 0);
      return { dimmed, accepted: over.defaultPrevented, marks };`);

    await until(async () => (await act())?.title === 'Home', 'home');
    await win.evaluate((id) => window.guppy.tabs.navigate(id, 'guppy://bookmarks'), (await act()).id);
    await until(async () => (await act()).title === 'Bookmarks' && (await names().catch(() => [])).length === 3, 'the 3 bookmarks');
    await expectNames('Alpha@1 Beta@1 Gamma@1', 'legacy file');
    assert.strictEqual(await inPage('document.getElementById("list").getAttribute("role")'), 'tree');
    assert.strictEqual(await inPage('[...document.querySelectorAll("#list li")].every((li) => li.getAttribute("role") === "treeitem")'), true);

    // New folder: created in rename mode, Enter validates.
    await inPage('document.getElementById("new-folder").click()');
    await until(() => inPage('document.activeElement?.classList.contains("rename")'), 'rename field focused');
    await type('Reading');
    await key('Enter');
    await expectNames('Alpha@1 Beta@1 Gamma@1 Reading@1', 'new folder');
    assert.strictEqual(await run('return row("Reading").getAttribute("aria-expanded")'), 'true');

    // Rename: Escape cancels, Enter validates, an empty name changes nothing.
    await run('btn("Beta", "rename").click()');
    await until(() => inPage('!!document.querySelector(".rename")'), 'rename field');
    await type('Nope');
    await key('Escape');
    await expectNames('Alpha@1 Beta@1 Gamma@1 Reading@1', 'Escape cancels');
    await run('btn("Beta", "rename").click()');
    await until(() => inPage('!!document.querySelector(".rename")'), 'rename field (2)');
    await type('Beta2');
    await key('Enter');
    await expectNames('Alpha@1 Beta2@1 Gamma@1 Reading@1', 'rename');
    await until(() => inPage('document.activeElement?.dataset.act === "rename"'), 'the keyboard stays on the row');
    await run('btn("Beta2", "rename").click()');
    await until(() => inPage('!!document.querySelector(".rename")'), 'rename field (3)');
    await type('   ');
    await key('Enter');
    await expectNames('Alpha@1 Beta2@1 Gamma@1 Reading@1', 'empty name ignored');

    // Move up / down: the buttons at the ends are disabled, the focus follows the moved row.
    assert.strictEqual(await run('return btn("Alpha", "up").disabled && btn("Reading", "down").disabled && !btn("Alpha", "down").disabled'), true);
    await run('btn("Beta2", "down").click()');
    await expectNames('Alpha@1 Gamma@1 Beta2@1 Reading@1', 'move down');
    await until(() => inPage('document.activeElement?.dataset.act === "down" && document.activeElement.closest("li").dataset.id === "id-Beta"'), 'focus follows the moved row');
    await run('btn("Beta2", "up").click()');
    await expectNames('Alpha@1 Beta2@1 Gamma@1 Reading@1', 'move up');

    // Move to… : a list of folders, then the item lands in the folder; Escape closes the list.
    await run('btn("Alpha", "moveTo").click()');
    await until(() => inPage('!!document.querySelector(".acts select")'), 'folder list');
    assert.deepStrictEqual(await inPage('[...document.querySelectorAll(".acts select option")].map((o) => o.textContent.trim())'), ['Top level', 'Reading']);
    await key('Escape');
    await until(async () => !(await inPage('!!document.querySelector(".acts select")')), 'list closed');
    await run('btn("Alpha", "moveTo").click()');
    await until(() => inPage('!!document.querySelector(".acts select")'), 'folder list (2)');
    await inPage('(() => { const s = document.querySelector(".acts select"); s.value = s.options[1].value; s.dispatchEvent(new Event("change")); })()');
    await expectNames('Beta2@1 Gamma@1 Reading@1 Alpha@2', 'moved into the folder');

    // Collapse / expand.
    await run('btn("Reading", "toggle").click()');
    await until(async () => (await run('return row("Reading").getAttribute("aria-expanded")')) === 'false' && (await run('return row("Alpha").offsetParent === null')), 'collapsed');
    await run('btn("Reading", "toggle").click()');
    await until(() => run('return row("Alpha").offsetParent !== null'), 'expanded');

    // Drag and drop: the dragged row is dimmed, a line shows the insertion, a folder cannot go into itself.
    let d = await dnd('Gamma', 'Beta2', 0.1, false);
    assert.deepStrictEqual(d, { dimmed: true, accepted: true, marks: ['drop-before'] });
    await dnd('Gamma', 'Beta2', 0.1, true);
    await expectNames('Gamma@1 Beta2@1 Reading@1 Alpha@2', 'drop before');
    await dnd('Gamma', 'Beta2', 0.9, true);
    await expectNames('Beta2@1 Gamma@1 Reading@1 Alpha@2', 'drop after');
    d = await dnd('Beta2', 'Reading', 0.5, false);
    assert.deepStrictEqual(d.marks, ['drop-into']);
    await dnd('Beta2', 'Reading', 0.5, true);
    await expectNames('Gamma@1 Reading@1 Alpha@2 Beta2@2', 'drop into a folder');
    d = await dnd('Reading', 'Alpha', 0.5, false);
    assert.deepStrictEqual([d.accepted, d.marks], [false, []]);
    await dnd('Beta2', 'Gamma', 0.1, true);
    await expectNames('Beta2@1 Gamma@1 Reading@1 Alpha@2', 'drop back to the top level');
    await shot('bookmarks-manager');

    // Filter: flat results, no ordering tools; an unknown word shows the message.
    const setFilter = (v) => inPage(`(() => { const f = document.getElementById("filter"); f.value = ${JSON.stringify(v)}; f.dispatchEvent(new Event("input")); })()`);
    await setFilter('alp');
    await expectNames('Alpha@null', 'filter'); // flat results: no tree level
    assert.strictEqual(await inPage('document.getElementById("list").getAttribute("role") + document.querySelectorAll("[data-act=up]").length'), 'list0');
    await setFilter('zzz');
    await until(() => inPage('!document.getElementById("empty").hidden'), 'no result message');
    await setFilter('');
    await expectNames('Beta2@1 Gamma@1 Reading@1 Alpha@2', 'filter cleared');

    // The page refreshes by itself when the star is used on another tab.
    await win.evaluate((u) => window.guppy.tabs.create(u), `${base}/star`);
    await until(async () => { const t = await act(); return t.url === `${base}/star` && t.title === 'Page star' && !t.loading; }, 'star page');
    await win.locator('#star').click();
    await until(async () => (await names()).join(' ') === 'Beta2@1 Gamma@1 Reading@1 Alpha@2 Page star@1', 'star adds to the open page');
    await win.locator('#star').click();
    await until(async () => (await names()).join(' ') === 'Beta2@1 Gamma@1 Reading@1 Alpha@2', 'star removes from the open page');
    await win.evaluate((id) => window.guppy.tabs.close(id), (await act()).id);
    await until(async () => (await act()).title === 'Bookmarks', 'back on the manager');

    // Persistence of the structure across a relaunch (the file keeps tree and order).
    await win.evaluate(() => window.guppy.settings.set({ restoreTabs: false }));
    await g.close();
    g = await launchApp({ userDataDir: dir });
    win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    await until(async () => (await act())?.title === 'Home', 'home (2nd launch)');
    await win.evaluate((id) => window.guppy.tabs.navigate(id, 'guppy://bookmarks'), (await act()).id);
    await until(async () => (await act()).title === 'Bookmarks' && (await names().catch(() => [])).length === 4, 'the tree after relaunch');
    await expectNames('Beta2@1 Gamma@1 Reading@1 Alpha@2', 'after relaunch');

    // Delete: a bookmark at once; a folder with content asks first (Cancel keeps it), then takes its content with it.
    await run('btn("Gamma", "delete").click()');
    await expectNames('Beta2@1 Reading@1 Alpha@2', 'bookmark deleted');
    await run('btn("Reading", "delete").click()');
    await until(() => inPage('!!document.querySelector(".confirm")'), 'confirmation');
    assert.match(await inPage('document.querySelector(".confirm").textContent'), /1 items/);
    await shot('bookmarks-manager-confirm');
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(600, 400));
    await until(async () => (await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize()))[0] <= 600, 'window 600x400');
    await sleep(300);
    await shot('bookmarks-manager-600x400');
    await run('row("Reading").querySelector("[data-act=cancel]").click()');
    await expectNames('Beta2@1 Reading@1 Alpha@2', 'cancel keeps the folder');
    await run('btn("Reading", "delete").click()');
    await until(() => inPage('!!document.querySelector(".confirm")'), 'confirmation (2)');
    await run('row("Reading").querySelector("[data-act=confirm]").click()');
    await expectNames('Beta2@1', 'folder and content deleted');
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'bookmarks.json'), 'utf8'));
    assert.deepStrictEqual(saved.map((b) => b.title), ['Beta2']);
  } finally {
    await g.close();
    srv.close();
  }
});
