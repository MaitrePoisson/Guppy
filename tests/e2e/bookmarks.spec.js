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

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

test('bookmarks: star, sync, home grid, guppy://bookmarks page, tree API, bookmarks:changed, persistence across launches', { timeout: 300000 }, async () => {
  const srv = http.createServer((q, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<title>Page ${q.url.slice(1)}</title>${q.url}`);
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-bm-e2e-'));
  let g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const go = async (url, title) => {
      await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]);
      await until(async () => { const t = await act(); return t.url === url && t.title === title && !t.loading; }, 'navigation ' + url);
    };
    const star = () => g.ui.locator('#star');
    const starOn = async () => (await star().getAttribute('aria-pressed')) === 'true';
    const list = () => g.ui.evaluate(() => window.guppy.bookmarks.list());
    const inPage = async (part, code) => (await g.page(part)).evaluate(code);
    const onDisk = () => JSON.parse(fs.readFileSync(path.join(dir, 'bookmarks.json'), 'utf8'));

    await until(async () => (await act())?.title === 'Home', 'home');
    assert.equal(await star().isDisabled(), true);
    assert.equal((await act()).bookmarked, false);

    await go(`${base}/a`, 'Page a');
    assert.equal(await star().isEnabled(), true);
    assert.equal(await starOn(), false);
    await star().click();
    await until(starOn, 'star on');
    await star().click();
    await until(async () => !(await starOn()), 'star off');
    await star().click();
    await until(starOn, 'star back on');
    assert.equal((await list()).length, 1);
    assert.equal((await list())[0].title, 'Page a');

    await go(`${base}/b`, 'Page b');
    assert.equal(await starOn(), false);
    await star().click();
    await until(starOn, 'bookmark b');
    await g.ui.locator('#back').click();
    await until(async () => (await act()).url === `${base}/a` && (await starOn()), 'back on a: star on');
    const first = (await act()).id;
    await g.ui.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await act()).id !== first && (await act()).title === 'Home', 'new tab');
    assert.equal(await starOn(), false);
    assert.equal(await star().isDisabled(), true);
    const second = (await act()).id;
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), first);
    await until(async () => (await act()).id === first && (await starOn()), 'back on the 1st tab');
    await g.ui.evaluate((id) => window.guppy.tabs.close(id), second);

    await g.ui.locator('#home').click();
    await until(async () => (await act()).title === 'Home', 'home');
    await until(() => inPage('guppy.localhost/home', 'document.querySelectorAll("#favorites .fav").length === 2'), 'grid of 2 bookmarks');
    assert.deepEqual(await inPage('guppy.localhost/home', '[...document.querySelectorAll("#favorites .fav .t")].map(e => e.textContent)'), ['Page a', 'Page b']);
    await inPage('guppy.localhost/home', 'document.querySelectorAll("#favorites .fav")[0].click()');
    await until(async () => (await act()).url === `${base}/a` && (await starOn()), 'home click -> page a');

    await go('guppy://bookmarks', 'Bookmarks');
    await until(() => inPage('guppy.localhost/bookmarks', 'document.querySelectorAll(".bm").length === 2'), 'list of 2 bookmarks');
    assert.equal(await inPage('guppy.localhost/bookmarks', 'document.getElementById("empty").hidden'), true);
    await g.screenshot('tauri-m89-bookmarks', await g.page('guppy.localhost/bookmarks'));
    await inPage('guppy.localhost/bookmarks', 'document.querySelectorAll(".bm .open")[0].click()');
    await until(async () => (await act()).url === `${base}/a`, 'list click -> page a');
    await go('guppy://bookmarks', 'Bookmarks');
    await until(() => inPage('guppy.localhost/bookmarks', 'document.querySelectorAll(".bm").length === 2'), 'list (2)');
    await inPage('guppy.localhost/bookmarks', 'document.querySelectorAll(".bm [data-act=delete]")[1].click()');
    await until(() => inPage('guppy.localhost/bookmarks', 'document.querySelectorAll(".bm").length === 1'), 'removal');
    assert.deepEqual((await list()).map((b) => b.url), [`${base}/a`]);
    await go(`${base}/b`, 'Page b');
    assert.equal(await starOn(), false);
    await go(`${base}/a`, 'Page a');
    await g.screenshot('tauri-m89-star');
    assert.equal(await starOn(), true);

    await go('guppy://bookmarks', 'Bookmarks');
    const api = (code) => inPage('guppy.localhost/bookmarks', `(async () => { const b = window.guppyInternal.bookmarks; ${code} })()`);
    const shape = 'const sh = (ns) => ns.map((n) => n.children ? [n.title, sh(n.children)] : n.title);';
    const folder = await api('return await b.addFolder("  Reading  ")');
    assert.equal(folder.title, 'Reading');
    await until(() => inPage('guppy.localhost/bookmarks', 'document.querySelectorAll(".bm").length === 2'), 'folder shown live (bookmarks:changed)');
    assert.deepEqual(await api(`${shape} return sh(await b.tree())`), ['Page a', ['Reading', []]]);
    await api(`await b.rename("${folder.id}", "Read"); await b.move((await b.list())[0].id, "${folder.id}", 0)`);
    assert.deepEqual(await api(`${shape} return sh(await b.tree())`), [['Read', ['Page a']]]);
    for (const bad of ['b.rename("", "x")', `b.rename("${folder.id}", "  ")`, `b.move("${folder.id}", "${folder.id}", 0)`, 'b.move("x", null, 1.5)', 'b.move("x", null, 99999)', 'b.addFolder(5)', 'b.addFolder("x", 7)']) {
      assert.equal(await api(`try { await ${bad}; return 'ok'; } catch { return 'refused'; }`), 'refused', bad);
    }
    assert.deepEqual(await api(`${shape} return sh(await b.tree())`), [['Read', ['Page a']]]);
    await api(`await b.move((await b.list())[0].id, null, 0); await b.remove("${folder.id}")`);
    assert.deepEqual((await list()).map((b) => b.url), [`${base}/a`]);
    assert.equal(await g.ui.evaluate(() => typeof window.guppy.bookmarks.tree), 'undefined');

    await go(`${base}/a`, 'Page a');
    const events = await g.ui.evaluate(() => new Promise((resolve) => {
      let n = 0;
      window.__TAURI__.event.listen('bookmarks:changed', () => { n++; }).then(() => {
        window.guppy.bookmarks.toggle().finally(() => setTimeout(() => resolve(n), 500));
      });
    }));
    assert.equal(events, 1, 'one bookmarks:changed per toggle');
    assert.equal(await starOn(), false);
    await star().click();
    await until(starOn, 'star on again');

    await g.ui.evaluate(() => window.guppy.settings.set({ restoreTabs: false }));
    await g.close();
    g = await launchApp({ userDataDir: dir });
    assert.deepEqual((await list()).map((b) => [b.title, b.url]), [['Page a', `${base}/a`]]);
    await until(async () => (await act())?.title === 'Home', 'home (2nd launch)');
    await until(() => inPage('guppy.localhost/home', 'document.querySelectorAll("#favorites .fav").length === 1'), 'persisted grid');
    await go(`${base}/a`, 'Page a');
    await until(starOn, 'star on after relaunch');
    await star().click();
    await until(async () => !(await starOn()), 'removal');
    await until(() => onDisk().length === 0, 'removal on disk');
    await g.close();
    g = await launchApp({ userDataDir: dir });
    assert.deepEqual(await list(), []);
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('bookmarks: a web page cannot reach the bookmarks API or toggle', { timeout: 120000 }, async () => {
  const srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Plain</title>ok'); });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const g = await launchApp({ language: 'en' });
  try {
    const url = `http://127.0.0.1:${srv.address().port}/`;
    await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.active)?.title === 'Home', 'home');
    const id = (await g.ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.active).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, url]);
    const page = await until(() => g.pages().find((p) => p.url().startsWith(url)), 'web page');
    assert.equal(await page.evaluate(() => typeof window.guppyInternal), 'undefined');
    const res = await page.evaluate(() => window.__TAURI__?.core.invoke('bookmarks_toggle').then(() => 'ok', () => 'refused') ?? 'no-tauri');
    assert.notEqual(res, 'ok');
  } finally {
    await g.close();
    srv.close();
  }
});
