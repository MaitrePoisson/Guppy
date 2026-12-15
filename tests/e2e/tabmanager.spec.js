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

test('TabManager: create/close/activate/navigate via IPC, views fitted under the UI bar', { timeout: 90000 }, async () => {
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = (fn, arg) => win.evaluate(fn, arg);
    const list = () => tabs(() => window.guppy.tabs.list());
    // Attached view(s) + real geometry on the main side
    const geo = () => g.app.evaluate(({ BrowserWindow, webContents }) => {
      const w = BrowserWindow.getAllWindows()[0];
      return {
        children: w.contentView.children.map((c) => c.getBounds()),
        size: w.getContentSize(),
        wcs: webContents.getAllWebContents().length,
      };
    });
    const expectBounds = async (label) => {
      const s = await until(async () => {
        const x = await geo();
        const b = x.children[0];
        return x.children.length === 1 && b.x === 0 && b.y === 80 && b.width === x.size[0] && b.height === x.size[1] - 80 && x;
      }, 'bounds ' + label);
      return s;
    };

    await tabs(() => { window.__ups = []; window.guppy.tabs.onUpdate((l) => window.__ups.push(l)); });
    // Initial tab opened at startup
    await until(async () => (await list()).length === 1, 'initial tab');
    const idA = await tabs((u) => window.guppy.tabs.create(u), fx('page-a.html'));
    const idB = await tabs((u) => window.guppy.tabs.create(u), fx('page-b.html'));
    const idC = await tabs((u) => window.guppy.tabs.create(u), fx('page-a.html'));
    let l = await list();
    assert.strictEqual(l.length, 4);
    assert.deepStrictEqual(l.filter((t) => t.active).map((t) => t.id), [idC]);
    // Inactive views removed from contentView: only one attached
    await expectBounds('after creation');

    // Activation, title and loading state
    await tabs((id) => window.guppy.tabs.activate(id), idA);
    await until(async () => (await list()).find((t) => t.id === idA).title === 'Page A', 'title A');
    assert.strictEqual((await list()).find((t) => t.id === idA).active, true);
    await expectBounds('after activation');

    // Navigation: input resolved on the main side, back/forward states
    await tabs(([id, u]) => window.guppy.tabs.navigate(id, u), [idA, fx('page-b.html')]);
    const nb = await until(async () => { const t = (await list()).find((x) => x.id === idA); return t.title === 'Page B' && !t.loading && t; }, 'navigation to B');
    assert.strictEqual(nb.url, fx('page-b.html'));
    assert.strictEqual(nb.canGoBack, true);
    assert.strictEqual(nb.canGoForward, false);
    assert.deepStrictEqual(Object.keys(nb).sort(), ['active', 'bookmarked', 'canGoBack', 'canGoForward', 'favicon', 'id', 'loading', 'title', 'url']);
    // State events pushed to the renderer
    const ups = await tabs(() => window.__ups);
    assert.ok(ups.length > 5);
    assert.ok(ups.some((u) => u.some((t) => t.id === idA && t.loading)), 'a loading=true state was emitted');

    // Re-fit: resize, maximize, full screen
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 600));
    await expectBounds('resize');
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize());
    await expectBounds('maximize');
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(true));
    await expectBounds('full screen');
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(false));
    await expectBounds('leaving full screen');
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
    await expectBounds('unmaximize');

    await capture(g, 'm4-tabs');

    // Closing: the webContents is destroyed, a neighbour becomes active
    const before = (await geo()).wcs;
    await tabs((id) => window.guppy.tabs.close(id), idA);
    l = await list();
    assert.strictEqual(l.length, 3);
    assert.strictEqual(l.filter((t) => t.active).length, 1);
    await until(async () => (await geo()).wcs === before - 1, 'webContents destroyed');
    await expectBounds('after closing');

    // Close all tabs: one always remains
    for (const t of await list()) await tabs((id) => window.guppy.tabs.close(id), t.id);
    l = await list();
    assert.strictEqual(l.length, 1);
    assert.ok(![idA, idB, idC].includes(l[0].id));
    assert.strictEqual(l[0].active, true);
    await expectBounds('after closing all');

    // Invalid arguments and unknown tab rejected
    const bad = (fn, arg) => win.evaluate(fn, arg).then(() => 'ok', () => 'rejected');
    assert.strictEqual(await bad((id) => window.guppy.tabs.close(id), 'x'), 'rejected');
    assert.strictEqual(await bad((id) => window.guppy.tabs.close(id), 9999), 'rejected');
    assert.strictEqual(await bad(() => window.guppy.tabs.create(42)), 'rejected');
  } finally {
    await g.close();
  }
});
