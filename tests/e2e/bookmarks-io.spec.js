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

const fixture = (name) => path.join(__dirname, '..', 'fixtures', name);

async function open(g, dialogFile) {
  await g.ui.evaluate(() => window.guppy.tabs.create('guppy://bookmarks'));
  const page = await g.page('guppy.localhost/bookmarks');
  const inPage = (code) => page.evaluate(code);
  await until(() => inPage("window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))"), 'page translated');
  const answer = (open, save) => fs.writeFileSync(dialogFile, JSON.stringify({ open: open ?? null, save: save ?? null }));
  const click = async (id) => {
    await inPage('document.getElementById("result").textContent = ""; document.getElementById("error").textContent = ""');
    await inPage(`document.getElementById("${id}").click()`);
  };
  const text = (id) => inPage(`document.getElementById("${id}").textContent`);
  const shape = () => inPage('(async () => { const s = (ns) => ns.map((n) => n.type === "folder" ? [n.title, s(n.children)] : [n.title, n.url]); return s(await window.guppyInternal.bookmarks.tree()); })()');
  return { page, inPage, answer, click, text, shape };
}

test('bookmarks import/export: Chrome fixture, duplicates, invalid files, cancelled dialogs, export round trip', { timeout: 360000 }, async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-bmio-e2e-'));
  const dialogFile = path.join(out, 'dialog.json');
  const exported = path.join(out, 'export.html');
  const env = { GUPPY_E2E_DIALOG_FILE: dialogFile };
  let g = await launchApp({ language: 'en', env });
  let g2;
  try {
    const p = await open(g, dialogFile);
    assert.equal(await p.inPage('document.getElementById("result").getAttribute("role")'), 'status');
    assert.equal(await p.inPage('document.getElementById("error").getAttribute("role")'), 'alert');
    assert.equal(await p.text('import'), 'Import bookmarks…');
    assert.equal(await p.text('export'), 'Export bookmarks…');

    p.answer();
    await p.click('import');
    await sleep(500);
    await p.click('export');
    await sleep(500);
    assert.equal(await p.text('result') + await p.text('error'), '');
    assert.equal(fs.existsSync(exported), false);
    assert.deepEqual(await p.shape(), []);

    p.answer(fixture('bookmarks-netscape.html'));
    await p.click('import');
    await until(async () => (await p.text('result')) === '3 added, 0 duplicates skipped', 'import result');
    assert.equal(await p.text('error'), '');
    const tree = await p.shape();
    assert.deepEqual(tree, [
      ['Bookmarks bar', [['Alpha & Omega', 'https://alpha.test/'], ['News', [['Caf\u00e9 du jour \u2013 \u{1f41f}', 'https://news.test/?a=1&b=2']]]]],
      ['Other bookmarks', [['Plain', 'http://plain.test/path']]],
    ]);
    const top = (await p.shape()).length;
    await until(async () => (await p.inPage('document.querySelectorAll("#list .bm").length')) === top, 'page shows the top level');
    assert.ok(await p.inPage('document.querySelectorAll("#folders [role=treeitem]").length > 1'), 'the folders are listed on the side');
    await g.ui.evaluate(() => window.guppy.settings.set({ bookmarksBar: true }));
    await until(() => g.ui.evaluate(() => document.querySelectorAll('#bm-items .bm').length === 2), 'bar shows imported items');
    await g.ui.evaluate(() => window.guppy.settings.set({ bookmarksBar: false }));
    await g.screenshot('tauri-m105-bookmarks-import', p.page);

    await p.click('import');
    await until(async () => (await p.text('result')) === '0 added, 3 duplicates skipped', 'duplicates result');
    assert.deepEqual(await p.shape(), tree);

    for (const file of [fixture('bookmarks-invalid.html'), path.join(out, 'missing.html')]) {
      p.answer(file);
      await p.click('import');
      await until(async () => (await p.text('error')) === 'This file is not a valid bookmarks file.', 'invalid alert for ' + path.basename(file));
      assert.equal(await p.text('result'), '');
      assert.deepEqual(await p.shape(), tree);
    }

    p.answer(null, exported);
    await p.click('export');
    await until(async () => (await p.text('result')) === 'Bookmarks exported.', 'export result');
    assert.match(fs.readFileSync(exported, 'utf8'), /^<!DOCTYPE NETSCAPE-Bookmark-file-1>/);
    p.answer(null, path.join(out, 'no-such-dir', 'x.html'));
    await p.click('export');
    await until(async () => (await p.text('error')) === 'The bookmarks could not be saved to this file.', 'export failure alert');
    assert.equal(await p.text('result'), '');
    await g.close();
    g = null;

    g2 = await launchApp({ env });
    const q = await open(g2, dialogFile);
    assert.deepEqual(await q.shape(), []);
    q.answer(exported);
    await q.click('import');
    await until(async () => (await q.text('result')) === '3 added, 0 duplicates skipped', 'round-trip result');
    assert.deepEqual(await q.shape(), tree);
  } finally {
    if (g) await g.close();
    if (g2) await g2.close();
  }
});

test('bookmarks import/export: only guppy://bookmarks may open the dialogs, no argument is read', { timeout: 240000 }, async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-bmio-e2e-'));
  const dialogFile = path.join(out, 'dialog.json');
  const srv = http.createServer((q, res) => {
    res.setHeader('content-type', 'text/html');
    res.end('<title>Web</title>web');
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const g = await launchApp({ language: 'en', env: { GUPPY_E2E_DIALOG_FILE: dialogFile } });
  try {
    fs.writeFileSync(dialogFile, JSON.stringify({ open: fixture('bookmarks-netscape.html'), save: path.join(out, 'stolen.html') }));
    const p = await open(g, dialogFile);
    p.answer();
    assert.deepEqual(await p.inPage('window.guppyInternal.bookmarks.import("C:/Windows/win.ini")'), { status: 'canceled' });
    assert.equal(await p.inPage('window.guppyInternal.bookmarks.import.length + window.guppyInternal.bookmarks.export.length'), 0);

    fs.writeFileSync(dialogFile, JSON.stringify({ open: fixture('bookmarks-netscape.html'), save: path.join(out, 'stolen.html') }));
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://history'));
    const history = await g.page('guppy.localhost/history');
    await history.waitForFunction(() => window.guppyInternal && window.guppyInternal.bookmarks);
    for (const call of ['import', 'export']) {
      const refused = await history.evaluate(`window.guppyInternal.bookmarks.${call}().then(() => 'allowed', (e) => String(e))`);
      assert.match(refused, /bookmarks page/, call);
    }
    assert.deepEqual(await p.shape(), []);
    assert.equal(fs.existsSync(path.join(out, 'stolen.html')), false);

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `http://127.0.0.1:${srv.address().port}/`);
    const web = await g.page(`127.0.0.1:${srv.address().port}`);
    assert.equal(await web.evaluate(() => typeof window.guppyInternal), 'undefined');
    for (const command of ['bookmarks_import', 'bookmarks_export']) {
      assert.match(await web.evaluate((c) => window.__TAURI_INTERNALS__.invoke(c).then(() => 'allowed', (e) => String(e)), command), /not allowed|not found|denied|forbidden/i, command);
    }
    assert.deepEqual(await g.ui.evaluate(() => [typeof window.guppy.bookmarks.import, typeof window.guppy.bookmarks.export]), ['undefined', 'undefined']);
    const direct = await g.ui.evaluate(() => window.__TAURI__.core.invoke('bookmarks_import').then(() => 'allowed', (e) => String(e)));
    assert.match(direct, /not allowed|bookmarks page/);
    assert.deepEqual(await p.shape(), []);
  } finally {
    await g.close();
    srv.close();
  }
});
