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

// Synthetic drag events with a real DataTransfer, played inside the renderer.
const dnd = (win) => ({
  start: (i) => win.evaluate((n) => { window.__dt = new DataTransfer(); let eff = 'none'; Object.defineProperty(window.__dt, 'dropEffect', { get: () => eff, set: (v) => { eff = v; } }); /* a constructed DataTransfer ignores dropEffect: record it */ document.querySelectorAll('#tabs .tab')[n].dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: window.__dt })); }, i),
  // Over the left (side 0) or right (side 1) half of tab i; returns the dropEffect the page set.
  over: (i, side) => win.evaluate(([n, s]) => {
    const r = document.querySelectorAll('#tabs .tab')[n].getBoundingClientRect();
    document.getElementById('tabs').dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.__dt, clientX: r.left + r.width * (s ? 0.75 : 0.25), clientY: r.top + 5 }));
    return window.__dt.dropEffect;
  }, [i, side]),
  drop: () => win.evaluate(() => document.getElementById('tabs').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__dt }))),
  end: () => win.evaluate(() => document.querySelector('#tabs .tab').dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: window.__dt }))),
});

test('Tab bar: drag and drop reordering (feedback, drop, Escape, deferred render, shortcut, session, 20 tabs)', { timeout: 180000 }, async () => {
  let g = await launchApp();
  const dir = g.dir;
  const pages = [fx('page-a.html'), fx('page-b.html'), fx('popup.html')];
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tab = win.locator('#tabs .tab');
    const list = () => win.evaluate(() => window.guppy.tabs.list());
    const order = async () => (await list()).map((t) => t.url);
    const d = dnd(win);
    await until(async () => (await tab.count()) === 1, 'initial tab');
    const first = (await list())[0];
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [first.id, pages[0]]);
    await win.evaluate((u) => window.guppy.tabs.create(u), pages[1]);
    await win.evaluate((u) => window.guppy.tabs.create(u), pages[2]);
    await until(async () => (await tab.count()) === 3 && (await list()).every((t) => t.url && !t.loading), '3 loaded tabs');
    assert.deepStrictEqual(await order(), pages);
    assert.strictEqual(await tab.count(), 3);
    assert.strictEqual(await win.locator('#tabs .tab[draggable="true"]').count(), 3);
    const activeBefore = (await list()).find((t) => t.active).id;
    const wcBefore = await g.app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.id).sort().join());

    // Feedback while dragging: dragged tab dimmed, insertion bar on the targeted slot, dropEffect 'move'
    await d.start(0);
    await until(async () => (await tab.nth(0).evaluate((e) => e.classList.contains('dragging'))), 'dragged tab dimmed');
    assert.strictEqual(await d.over(2, 1), 'move');
    assert.strictEqual(await tab.nth(2).evaluate((e) => e.classList.contains('drop-after')), true, 'bar after the last tab');
    assert.strictEqual(await win.locator('#tabs .drop-before, #tabs .drop-after').count(), 1);
    await capture(g, 'tab-drag');
    await d.over(1, 0);
    assert.strictEqual(await tab.nth(1).evaluate((e) => e.classList.contains('drop-before')), true, 'bar before tab 2');
    await d.over(2, 1);

    // Render deferred while dragging: a tab opened meanwhile appears at dragend
    await win.evaluate((u) => window.guppy.tabs.create(u), pages[0]);
    await sleep(500);
    assert.strictEqual(await tab.count(), 3, 'bar not redrawn during the drag');
    await d.drop();
    await until(async () => JSON.stringify(await order()) === JSON.stringify([pages[1], pages[2], pages[0], pages[0]]), 'order after drop (main)');
    await until(async () => (await tab.count()) === 4, 'bar replayed after the drop');
    assert.strictEqual(await win.locator('#tabs .dragging, #tabs .drop-before, #tabs .drop-after').count(), 0, 'feedback cleared');
    await d.end();
    // The tab dragged is the 3rd now; the new tab (4th, active) stays active; no page reloaded
    assert.notStrictEqual((await list()).find((t) => t.active).id, activeBefore);
    const wcAfter = await g.app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.id).sort().join());
    assert.ok(wcBefore.split(',').every((id) => wcAfter.split(',').includes(id)), 'same web contents (nothing recreated)');

    // Escape cancels: nothing moves, feedback cleared
    const before = await order();
    await d.start(0);
    await d.over(3, 1);
    await win.keyboard.press('Escape');
    assert.strictEqual(await win.locator('#tabs .drop-before, #tabs .drop-after, #tabs .dragging').count(), 0, 'feedback cleared by Escape');
    await d.over(3, 1);
    await d.drop();
    await sleep(300);
    assert.deepStrictEqual(await order(), before, 'Escape: order unchanged');
    await d.end();

    // Dropping at the very same place changes nothing
    await d.start(1);
    await d.over(1, 1);
    await d.drop();
    await sleep(300);
    assert.deepStrictEqual(await order(), before);

    // Keyboard equivalent: Ctrl+Shift+PageUp / PageDown move the active tab
    const act = async () => (await list()).findIndex((t) => t.active);
    const key = (k) => g.app.evaluate(({ webContents }, kc) => {
      const t = webContents.getAllWebContents().find((w) => w.getType() === 'webview' || w.getURL().startsWith('file:')) || webContents.getFocusedWebContents();
      for (const type of ['keyDown', 'keyUp']) t.sendInputEvent({ type, keyCode: kc, modifiers: ['control', 'shift'] });
    }, k);
    const ids0 = (await list()).map((t) => t.id);
    const activeId = (await list())[await act()].id;
    assert.strictEqual(await act(), 3);
    await key('PageUp');
    await until(async () => (await act()) === 2, 'Ctrl+Shift+PageUp moves left');
    assert.strictEqual((await list())[2].id, activeId);
    await key('PageDown'); await key('PageDown');
    await until(async () => (await act()) === 3, 'Ctrl+Shift+PageDown moves right, bounded at the end');
    assert.strictEqual((await list()).length, ids0.length);
    await key('PageUp'); await key('PageUp'); await key('PageUp'); await key('PageUp'); await key('PageUp');
    await until(async () => (await act()) === 0, 'bounded at the start');

    // main side: bounds and validation
    const last = (await list()).at(-1).id;
    await win.evaluate((id) => window.guppy.tabs.move(id, -50), last);
    await until(async () => (await list())[0].id === last, 'index clamped low');
    await win.evaluate((id) => window.guppy.tabs.move(id, 9999), last);
    await until(async () => (await list()).at(-1).id === last, 'index clamped high');
    for (const bad of [['x', 1], [last, 'a'], [last, 1.5], [999999, 0]]) {
      assert.ok(await win.evaluate(([i, n]) => window.guppy.tabs.move(i, n).then(() => false, () => true), bad), 'refused ' + JSON.stringify(bad));
    }

    // Real mouse drag in the window: tab 1 dropped after tab 4
    const ids = (await list()).map((t) => t.id);
    const box = async (i) => tab.nth(i).boundingBox();
    const b0 = await box(0); const bl = await box(3);
    await win.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2);
    await win.mouse.down();
    await win.mouse.move(b0.x + b0.width / 2 + 10, b0.y + b0.height / 2, { steps: 4 });
    await win.mouse.move(bl.x + bl.width * 0.8, bl.y + bl.height / 2, { steps: 12 });
    await win.mouse.up();
    await until(async () => (await list()).at(-1).id === ids[0], 'real mouse drag reorders');
    assert.deepStrictEqual((await list()).slice(0, 3).map((t) => t.id), ids.slice(1));

    // Order saved with the session: close, relaunch
    const want = await order();
    await g.close();
    g = await launchApp({ userDataDir: dir });
    const win2 = await g.app.firstWindow();
    await win2.waitForLoadState('load');
    const urls = async () => (await win2.evaluate(() => window.guppy.tabs.list())).map((t) => t.url);
    await until(async () => JSON.stringify(await urls()) === JSON.stringify(want.filter((u) => u !== 'guppy://home')), 'order restored with the session');

    // 20 tabs: the bar stays usable
    for (let i = 0; i < 20; i++) await win2.evaluate((u) => window.guppy.tabs.create(u), pages[i % 3]);
    const n = (await win2.evaluate(() => window.guppy.tabs.list())).length;
    await until(async () => (await win2.locator('#tabs .tab').count()) === n, 'many tabs displayed');
    const widths = await win2.locator('#tabs .tab').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
    assert.ok(Math.min(...widths) >= 24, 'tabs keep a usable width: ' + Math.min(...widths));
    const dd = dnd(win2);
    const l0 = (await win2.evaluate(() => window.guppy.tabs.list())).map((t) => t.id);
    await dd.start(0);
    await dd.over(n - 1, 1);
    await dd.drop();
    await until(async () => { const l = await win2.evaluate(() => window.guppy.tabs.list()); return l.at(-1).id === l0[0]; }, 'drag works with many tabs');
  } finally {
    await g.close();
  }
});
