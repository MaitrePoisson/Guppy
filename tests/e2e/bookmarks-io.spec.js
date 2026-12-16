const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp, ROOT, SHOTS_DIR } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}
const fixture = (name) => path.join(ROOT, 'tests', 'fixtures', name);

// Opens guppy://bookmarks in the app and returns helpers to read it and to stub the native dialogs.
async function open(g) {
  const win = await g.app.firstWindow();
  await win.waitForLoadState('load');
  await win.evaluate(() => window.guppy.tabs.create('guppy://bookmarks'));
  const inPage = (code) => g.app.evaluate(({ webContents }, c) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://bookmarks'));
    return wc.executeJavaScript(c);
  }, code);
  await until(() => inPage("window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))").catch(() => false), 'page translated');
  // Next dialog answers: an object { canceled, filePaths | filePath }.
  const stub = (open, save) => g.app.evaluate(({ dialog }, [o, s]) => {
    dialog.showOpenDialog = async () => o;
    dialog.showSaveDialog = async () => s;
  }, [open, save]);
  const click = async (id) => {
    await inPage('document.getElementById("result").textContent = ""; document.getElementById("error").textContent = ""');
    await inPage(`document.getElementById("${id}").click()`);
  };
  const text = (id) => inPage(`document.getElementById("${id}").textContent`);
  // The tree as [title, url] / [title, [children]] read from the main side.
  const shape = () => inPage(`(async () => { const s = (ns) => ns.map((n) => n.type === 'folder' ? [n.title, s(n.children)] : [n.title, n.url]); return s(await window.guppyInternal.bookmarks.tree()); })()`);
  // The page's own contents (the window capture does not include the tab).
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
  return { win, inPage, stub, click, text, shape, shot };
}

test('Bookmarks import/export: Chrome fixture, re-import, export round trip, invalid and cancelled files', { timeout: 180000 }, async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-bmio-'));
  const exported = path.join(out, 'export.html');
  let g = await launchApp();
  let g2;
  try {
    const p = await open(g);
    assert.strictEqual(await p.inPage('document.getElementById("result").getAttribute("role")'), 'status');
    assert.strictEqual(await p.inPage('document.getElementById("error").getAttribute("role")'), 'alert');
    assert.strictEqual(await p.inPage('document.getElementById("import").textContent'), 'Import bookmarks…');
    assert.strictEqual(await p.inPage('document.getElementById("export").textContent'), 'Export bookmarks…');

    // Cancelled dialog: no message at all, nothing changed.
    await p.stub({ canceled: true, filePaths: [] }, { canceled: true });
    await p.click('import');
    await sleep(500);
    assert.strictEqual(await p.text('result') + await p.text('error'), '');
    await p.click('export');
    await sleep(500);
    assert.strictEqual(await p.text('result') + await p.text('error'), '');
    assert.strictEqual(fs.existsSync(exported), false);
    assert.deepStrictEqual(await p.shape(), []);

    // Chrome-style file: 3 links kept (javascript: dropped), the page and the bar follow.
    await p.stub({ canceled: false, filePaths: [fixture('bookmarks-netscape.html')] }, { canceled: true });
    await p.click('import');
    await until(async () => (await p.text('result')) === '3 added, 0 duplicates skipped', 'import result');
    assert.strictEqual(await p.text('error'), '');
    const tree = await p.shape();
    assert.deepStrictEqual(tree, [
      ['Bookmarks bar', [['Alpha & Omega', 'https://alpha.test/'], ['News', [['Caf\u00e9 du jour \u2013 \u{1f41f}', 'https://news.test/?a=1&b=2']]]]],
      ['Other bookmarks', [['Plain', 'http://plain.test/path']]],
    ]);
    await until(() => p.inPage('document.querySelectorAll("#list [role=treeitem]").length === 6'), 'page shows the tree');
    await p.win.evaluate(() => window.guppy.settings.set({ bookmarksBar: true }));
    await until(() => p.win.evaluate(() => document.querySelectorAll('#bm-items .bm').length === 2), 'bar shows imported items');
    await p.win.evaluate(() => window.guppy.settings.set({ bookmarksBar: false }));
    await p.shot('bookmarks-import');

    // Re-import: everything is a duplicate.
    await p.click('import');
    await until(async () => (await p.text('result')) === '0 added, 3 duplicates skipped', 'duplicates result');
    assert.deepStrictEqual(await p.shape(), tree);

    // Invalid and unreadable files: an alert, no result, nothing changed.
    for (const file of [fixture('bookmarks-invalid.html'), path.join(out, 'missing.html')]) {
      await p.stub({ canceled: false, filePaths: [file] }, { canceled: true });
      await p.click('import');
      await until(async () => (await p.text('error')) === 'This file is not a valid bookmarks file.', 'invalid alert for ' + path.basename(file));
      assert.strictEqual(await p.text('result'), '');
      assert.deepStrictEqual(await p.shape(), tree);
    }

    // Export, then import into an empty profile: same tree.
    await p.stub({ canceled: true, filePaths: [] }, { canceled: false, filePath: exported });
    await p.click('export');
    await until(async () => (await p.text('result')) === 'Bookmarks exported.', 'export result');
    assert.match(fs.readFileSync(exported, 'utf8'), /^<!DOCTYPE NETSCAPE-Bookmark-file-1>/);
    // A file that cannot be written: an alert, never a success.
    await p.stub({ canceled: true, filePaths: [] }, { canceled: false, filePath: path.join(out, 'no-such-dir', 'x.html') });
    await p.click('export');
    await until(async () => (await p.text('error')) === 'The bookmarks could not be saved to this file.', 'export failure alert');
    assert.strictEqual(await p.text('result'), '');
    await g.close();
    g = null;

    g2 = await launchApp();
    const q = await open(g2);
    assert.deepStrictEqual(await q.shape(), []);
    await q.stub({ canceled: false, filePaths: [exported] }, { canceled: true });
    await q.click('import');
    await until(async () => (await q.text('result')) === '3 added, 0 duplicates skipped', 'round-trip result');
    assert.deepStrictEqual(await q.shape(), tree);
  } finally {
    if (g) await g.close();
    if (g2) await g2.close();
  }
});

test('Bookmarks import/export: the page can never name a path, the window has no access', { timeout: 120000 }, async () => {
  const g = await launchApp();
  try {
    const p = await open(g);
    // The preload methods take no argument: a path sent by the page is ignored (the dialog result is the only source).
    await p.stub({ canceled: true, filePaths: [] }, { canceled: true });
    assert.deepStrictEqual(await p.inPage('window.guppyInternal.bookmarks.import("C:/Windows/win.ini")'), { status: 'canceled' });
    assert.strictEqual(await p.inPage('window.guppyInternal.bookmarks.import.length + window.guppyInternal.bookmarks.export.length'), 0);
    // The window's own bridge offers neither the channels nor the internal bridge.
    assert.deepStrictEqual(await p.win.evaluate(() => [typeof window.guppyInternal, typeof window.guppy.bookmarks.import, typeof window.guppy.bookmarks.export]), ['undefined', 'undefined', 'undefined']);
  } finally {
    await g.close();
  }
});
