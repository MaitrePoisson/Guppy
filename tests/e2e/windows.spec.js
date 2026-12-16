const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

async function server() {
  const srv = http.createServer((q, res) => { res.setHeader('content-type', 'text/html'); res.end(`<title>Page ${q.url.slice(1)}</title><h1>guppy ${q.url}</h1>`); });
  await new Promise((r) => srv.listen(0, r));
  srv.unref();
  return { srv, base: `http://localhost:${srv.address().port}` };
}

// Helpers on one window (Playwright page of its interface view).
function tools(g) {
  const bw = (page) => g.app.browserWindow(page);
  const tabs = (page) => page.evaluate(() => window.guppy.tabs.list());
  const act = async (page) => (await tabs(page)).find((t) => t.active);
  const go = async (page, url, title) => {
    await page.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act(page)).id, url]);
    await until(async () => { const t = await act(page); return t.url === url && t.title === title && !t.loading; }, 'navigation to ' + url);
  };
  // Focuses the window, then sends an accelerator to its interface view: the menu acts on the focused window.
  const press = async (page, keyCode, modifiers = ['control']) => {
    const h = await bw(page);
    await h.evaluate((w) => { w.show(); w.focus(); });
    await until(() => h.evaluate((w) => w.isFocused()), 'window focused');
    await h.evaluate((w, [k, m]) => { for (const type of ['keyDown', 'keyUp']) w.webContents.sendInputEvent({ type, keyCode: k, modifiers: m }); }, [keyCode, modifiers]);
  };
  const children = async (page) => (await bw(page)).evaluate((w) => w.contentView.children.length);
  const windowCount = () => g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  const wcCount = () => g.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => !w.isDestroyed()).length);
  // Opens a second window with Ctrl+N from window A and returns its page.
  const uiPages = () => g.app.windows().filter((p) => p.url().endsWith('/index.html')); // windows() also lists tab views and overlays
  const openSecond = async (a) => {
    await press(a, 'N');
    const b = await until(() => uiPages().find((p) => p !== a), 'second window page');
    await b.waitForLoadState('load');
    await until(async () => { const t = await act(b).catch(() => null); return t?.url && t.title && !t.loading; }, 'second window tab');
    return b;
  };
  return { tabs, act, go, press, children, windowCount, wcCount, openSecond, uiPages, bw };
}

test('Two independent windows: tabs, navigation, find, shortcuts, closing', { timeout: 240000 }, async () => {
  const { base } = await server();
  const g = await launchApp();
  const T = tools(g);
  try {
    const a = await g.app.firstWindow();
    await a.waitForLoadState('load');
    await until(async () => (await T.act(a))?.title === 'Home', 'home A');
    await T.go(a, `${base}/a`, 'Page a');
    const wcBefore = await T.wcCount();

    // Ctrl+N: second window with the home page, which is a context of its own
    const b = await T.openSecond(a);
    assert.strictEqual(await T.windowCount(), 2);
    assert.strictEqual((await T.act(b)).url, 'guppy://home');
    assert.strictEqual((await T.tabs(b)).length, 1);
    assert.strictEqual((await T.act(a)).url, `${base}/a`); // A untouched
    await T.go(b, `${base}/b`, 'Page b');
    assert.strictEqual((await T.act(a)).url, `${base}/a`);

    // Ctrl+T in B acts on B only
    await T.press(b, 'T');
    await until(async () => (await T.tabs(b)).length === 2, 'Ctrl+T in B');
    assert.strictEqual((await T.tabs(a)).length, 1);
    // Ctrl+W in B closes B's active tab, A keeps its page
    await T.press(b, 'W');
    await until(async () => (await T.tabs(b)).length === 1, 'Ctrl+W in B');
    assert.strictEqual((await T.act(a)).url, `${base}/a`);

    // Ctrl+F in B opens the bar in B only (one extra view above the page)
    const [ca, cb] = [await T.children(a), await T.children(b)];
    await T.press(b, 'F');
    await until(async () => (await T.children(b)) === cb + 1, 'find bar in B');
    assert.strictEqual(await T.children(a), ca);
    // Ctrl+F in A: A gets its own bar while B's stays
    await T.press(a, 'F');
    await until(async () => (await T.children(a)) === ca + 1, 'find bar in A');
    assert.strictEqual(await T.children(b), cb + 1);
    await T.press(a, 'N'); // third window, then immediately close it again below
    await until(async () => (await T.windowCount()) === 3, 'third window');
    const c = T.uiPages().find((p) => p !== a && p !== b);
    await c.waitForLoadState('load');
    await until(async () => (await T.act(c).catch(() => null))?.url, 'third window tab');
    await (await T.bw(c)).evaluate((w) => w.close());
    await until(async () => (await T.windowCount()) === 2, 'third window closed');

    // Close B: A still works, its views are released
    await (await T.bw(b)).evaluate((w) => w.close());
    await until(async () => (await T.windowCount()) === 1, 'B closed');
    await until(async () => (await T.wcCount()) <= wcBefore + 1, 'views of B and C released'); // +1: A's find bar
    assert.strictEqual((await T.act(a)).url, `${base}/a`);
    await T.go(a, `${base}/a2`, 'Page a2');

    // Closing the last window ends the application
    const exited = new Promise((r) => g.app.process().once('exit', r));
    await (await T.bw(a)).evaluate((w) => w.close());
    await Promise.race([exited, sleep(15000).then(() => { throw new Error('app still running'); })]);
  } finally {
    await g.close();
  }
});

test('Settings, language and bookmarks are shared; welcome only in the first window', { timeout: 240000 }, async () => {
  const { base } = await server();
  const g = await launchApp();
  const T = tools(g);
  try {
    const a = await g.app.firstWindow();
    await a.waitForLoadState('load');
    await until(async () => (await T.act(a))?.title === 'Home', 'home A');
    await T.go(a, `${base}/a`, 'Page a');
    const b = await T.openSecond(a);
    await b.evaluate(() => { window.__bm = 0; window.guppy.bookmarks.onChange(() => window.__bm++); });
    const label = (p) => p.evaluate(() => document.getElementById('reload').getAttribute('aria-label'));
    assert.strictEqual(await label(a), 'Reload');
    assert.strictEqual(await label(b), 'Reload');

    // Language chosen in A: visible in both windows, no reload
    await a.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await until(async () => (await label(a)) === 'Actualiser' && (await label(b)) === 'Actualiser', 'French in both windows');

    // Bookmark added in A: B is notified and sees it
    assert.strictEqual(await a.evaluate(() => window.guppy.bookmarks.toggle()), true);
    await until(() => b.evaluate(() => window.__bm > 0), 'bookmarks:changed in B');
    assert.ok((await b.evaluate(() => window.guppy.bookmarks.list())).some((x) => x.url === `${base}/a`));

    // Bookmarks bar: each window has its own row, both follow the setting
    await a.evaluate(() => window.guppy.settings.set({ bookmarksBar: true }));
    await until(async () => (await Promise.all([a, b].map((p) => p.evaluate(() => !document.getElementById('bookmarks-bar').hidden)))).every(Boolean), 'bar in both windows');
  } finally {
    await g.close();
  }

  // First launch (no language): the welcome screen is for the first window only
  const g2 = await launchApp({ language: null });
  const T2 = tools(g2);
  try {
    const a = await g2.app.firstWindow();
    await a.waitForLoadState('load');
    await until(async () => (await T2.act(a))?.url === 'guppy://welcome', 'welcome in A');
    const b = await T2.openSecond(a);
    assert.strictEqual((await T2.act(b)).url, 'guppy://home');
    assert.strictEqual((await T2.tabs(a)).filter((t) => t.url === 'guppy://welcome').length, 1);
  } finally {
    await g2.close();
  }
});

test('app.quit with two windows keeps the session of the focused window', { timeout: 240000 }, async () => {
  const { base } = await server();
  let g = await launchApp();
  const dir = g.dir;
  try {
    const T = tools(g);
    const a = await g.app.firstWindow();
    await a.waitForLoadState('load');
    await until(async () => (await T.act(a))?.title === 'Home', 'home A');
    await T.go(a, `${base}/a`, 'Page a');
    const b = await T.openSecond(a);
    await T.go(b, `${base}/b`, 'Page b');
    await (await T.bw(b)).evaluate((w) => { w.show(); w.focus(); });
    await g.app.evaluate(({ app }) => app.quit());
    await sleep(1500);
  } finally {
    await g.close();
  }
  g = await launchApp({ userDataDir: dir });
  try {
    const T = tools(g);
    const a = await g.app.firstWindow();
    await a.waitForLoadState('load');
    const urls = async () => (await T.tabs(a)).map((t) => t.url);
    await until(async () => (await urls()).includes(`${base}/b`), 'the focused window tab is restored');
    assert.ok(!(await urls()).includes(`${base}/a`)); // the other window's tab is not part of the session (documented limit)
    assert.strictEqual(await T.windowCount(), 1); // one window only at relaunch
  } finally {
    await g.close();
  }
});

// ---- moving a tab between windows (M64) ----
const { startSlowServer } = require('../helpers/slow-server');
const { startAuthServer } = require('../helpers/auth-server');

// webContents of the tab showing `url`: its id, and a probe run inside the page (survives only if the page was not reloaded).
const wcOf = (g, url) => g.app.evaluate(({ webContents }, u) => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL() === u)?.id ?? null, url);
const inWc = (g, id, code) => g.app.evaluate(({ webContents }, [i, c]) => webContents.fromId(i).executeJavaScript(c), [id, code]);
const winId = async (T, page) => (await T.bw(page)).evaluate((w) => w.id);
// Replaces the native menu builder to capture templates instead of popping a menu up.
const spyMenu = (g) => g.app.evaluate(({ Menu }) => {
  globalThis.__orig ??= Menu.buildFromTemplate;
  Menu.buildFromTemplate = (tpl) => { globalThis.__tpl = tpl; return { popup() {} }; };
});
const lastMenu = (g) => g.app.evaluate(() => { const t = globalThis.__tpl; globalThis.__tpl = null; return t && t.map((i) => ({ label: i.label, sub: i.submenu?.map((s) => s.label) })); });
const clickMenu = (g, path) => g.app.evaluate((_a, p) => { let items = globalThis.__tpl; let it; for (const l of p) { it = items.find((i) => i.label === l); items = it.submenu; } it.click(); }, path);

test('A tab moves between windows without reloading: same webContents, listeners follow, closing is normal', { timeout: 240000 }, async () => {
  const { base } = await server();
  const g = await launchApp();
  const T = tools(g);
  try {
    const a = await g.app.firstWindow();
    await a.waitForLoadState('load');
    await until(async () => (await T.act(a))?.title === 'Home', 'home A');
    await T.go(a, `${base}/a`, 'Page a');
    const X = (await T.act(a)).id;
    const wcId = await wcOf(g, `${base}/a`);
    assert.strictEqual(await inWc(g, wcId, 'window.__kept = 42'), 42);
    await a.evaluate(() => window.guppy.tabs.create()); // A keeps a second tab
    const b = await T.openSecond(a);
    const aId = await winId(T, a);
    const bChildren = await T.children(b);

    await b.evaluate(([w, id]) => window.guppy.tabs.adopt(w, id), [aId, X]);
    await until(async () => (await T.act(b))?.id === X, 'tab active in B');
    assert.ok(!(await T.tabs(a)).some((t) => t.id === X), 'gone from A');
    assert.strictEqual((await T.act(a)).url, 'guppy://home'); // A's remaining tab is active
    assert.strictEqual(await T.children(b), bChildren, 'B shows the moved view instead of its home view'); // one tab view shown at a time
    assert.strictEqual(await T.children(a), 1); // A: its remaining tab view only
    assert.strictEqual(await wcOf(g, `${base}/a`), wcId, 'same webContents');
    assert.strictEqual(await inWc(g, wcId, 'window.__kept'), 42, 'page not reloaded');

    // Listeners report to B: title change and navigation.
    await inWc(g, wcId, "document.title = 'Moved title'");
    await until(async () => (await T.act(b)).title === 'Moved title', 'title in B');
    await T.go(b, `${base}/b`, 'Page b');
    assert.strictEqual((await T.tabs(a)).filter((t) => t.url === `${base}/b`).length, 0);
    assert.strictEqual(await wcOf(g, `${base}/b`), wcId);

    // Closing the moved tab is a normal close; no view leaks.
    const before = await T.wcCount();
    await b.evaluate((id) => window.guppy.tabs.close(id), X);
    await until(async () => (await T.wcCount()) === before - 1, 'the closed tab view is destroyed');
    await until(async () => (await T.tabs(b)).length === 1 && (await T.act(b)).url === 'guppy://home', 'B back to its home tab');
    assert.strictEqual(await g.app.evaluate(({ webContents }, i) => webContents.fromId(i) == null || webContents.fromId(i).isDestroyed(), wcId), true);

    // Validation: unknown ids and own window are refused.
    await assert.rejects(b.evaluate(([w, id]) => window.guppy.tabs.adopt(w, id), [aId, 99999]), /unknown source tab/);
    await assert.rejects(b.evaluate(([w, id]) => window.guppy.tabs.adopt(w, id), [aId + 100, 1]), /unknown source tab/);
    await assert.rejects(b.evaluate(() => window.guppy.tabs.detach(99999, 10, 10)), /Unknown tab/);
  } finally {
    await g.close();
  }
});

test('Detach opens a window at the pointer (clamped to the screen); moving the only tab closes its window', { timeout: 240000 }, async () => {
  const { base } = await server();
  const g = await launchApp();
  const T = tools(g);
  try {
    const a = await g.app.firstWindow();
    await a.waitForLoadState('load');
    await until(async () => (await T.act(a))?.title === 'Home', 'home A');
    await T.go(a, `${base}/a`, 'Page a');
    const X = (await T.act(a)).id;
    const wcId = await wcOf(g, `${base}/a`);
    await inWc(g, wcId, 'window.__kept = 7');
    await a.evaluate(() => window.guppy.tabs.create());
    const work = await g.app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);

    await a.evaluate(([id, x, y]) => window.guppy.tabs.detach(id, x, y), [X, work.x + 120, work.y + 90]);
    const c = await until(() => T.uiPages().find((p) => p !== a), 'new window');
    await c.waitForLoadState('load');
    await until(async () => (await T.act(c))?.id === X && (await T.act(c)).title === 'Page a', 'tab shown in the new window');
    const cWin = await T.bw(c);
    const bounds = await cWin.evaluate((w) => w.getBounds());
    assert.deepStrictEqual([bounds.x, bounds.y], [work.x + 120, work.y + 90]);
    assert.strictEqual(await T.windowCount(), 2);
    assert.strictEqual((await T.tabs(c)).length, 1); // no extra home tab
    assert.strictEqual(await inWc(g, wcId, 'window.__kept'), 7);
    assert.ok(!(await T.tabs(a)).some((t) => t.id === X));

    // Moving the only tab of C to a new window closes C; the pointer position far off screen is clamped inside the work area.
    await c.evaluate(([id, x, y]) => window.guppy.tabs.detach(id, x, y), [X, work.x + work.width + 3000, work.y + work.height + 3000]).catch(() => {}); // C closes while answering
    await until(async () => (await T.windowCount()) === 2 && T.uiPages().length === 2 && !T.uiPages().includes(c), 'C closed, D open');
    const d = T.uiPages().find((p) => p !== a);
    await until(async () => (await T.act(d))?.id === X, 'tab in D');
    const db = await (await T.bw(d)).evaluate((w) => w.getBounds());
    const slack = 2; // frame size rounding at fractional display scaling
    assert.ok(db.x >= work.x && db.y >= work.y && db.x + db.width <= work.x + work.width + slack && db.y + db.height <= work.y + work.height + slack, JSON.stringify([db, work]));
    assert.strictEqual(await inWc(g, wcId, 'window.__kept'), 7);
    // Out-of-range pointer values are refused.
    await assert.rejects(d.evaluate((id) => window.guppy.tabs.detach(id, 1e9, 0), X), /invalid/);
    await assert.rejects(d.evaluate((id) => window.guppy.tabs.detach(id, 1.5, 0), X), /invalid/);
  } finally {
    await g.close();
  }
});

test('Tab menu: Move to new window / Move to window, with keyboard equivalent and French labels', { timeout: 240000 }, async () => {
  const { base } = await server();
  const FR = require('../../src/i18n/locales/fr.json'); // labels read from the dictionary (the sources stay English-only)
  const NEW = FR['tabs.moveToNewWindow'];
  const TO = FR['tabs.moveToWindow'];
  const g = await launchApp({ language: 'fr' });
  const T = tools(g);
  try {
    const a = await g.app.firstWindow();
    await a.waitForLoadState('load');
    await until(async () => (await T.act(a))?.url === 'guppy://home', 'home A');
    await T.go(a, `${base}/a`, 'Page a');
    await a.evaluate(() => window.guppy.tabs.create()); // A keeps a tab when X leaves
    await spyMenu(g);
    const X = (await T.tabs(a)).find((t) => t.url === `${base}/a`).id;
    // Only one window: just "new window" (translated).
    await a.evaluate((id) => window.guppy.tabs.menu(id, 40, 20), X);
    const solo = await until(() => lastMenu(g), 'menu');
    assert.deepStrictEqual(solo, [{ label: NEW, sub: undefined }]);

    const b = await T.openSecond(a);
    await T.go(b, `${base}/b`, 'Page b');
    // Keyboard equivalent: Shift+F10 on the focused close button of the tab opens the same menu.
    await g.app.evaluate(() => { globalThis.__tpl = null; });
    await a.evaluate((id) => window.guppy.tabs.activate(id), X); // the close button of an inactive tab is not focusable
    await until(async () => (await T.act(a)).id === X, 'X active');
    const aw = await T.bw(a);
    await aw.evaluate((w) => { w.show(); w.focus(); w.webContents.focus(); }); // the interface view, not the page, receives the keys
    await until(() => aw.evaluate((w) => w.isFocused() && w.webContents.isFocused()), 'interface view focused');
    await a.evaluate((id) => document.querySelector(`.tab[data-id="${id}"] .close`).focus(), X);
    await (await T.bw(a)).evaluate((w) => { w.webContents.focus(); for (const type of ['rawKeyDown', 'keyUp']) w.webContents.sendInputEvent({ type, keyCode: 'F10', modifiers: ['shift'] }); });
    const kb = await until(() => lastMenu(g), 'keyboard menu');
    assert.deepStrictEqual(kb.map((i) => i.label), [NEW, TO]);
    assert.deepStrictEqual(kb[1].sub, ['Page b']); // named by the other window's active tab

    // Move to window › Page b
    await a.evaluate((id) => window.guppy.tabs.menu(id, 40, 20), X);
    await until(() => g.app.evaluate(() => !!globalThis.__tpl), 'menu again');
    await clickMenu(g, [TO, 'Page b']);
    await until(async () => (await T.act(b))?.id === X, 'tab moved to B');
    // Move to new window (from B, it has two tabs now).
    await b.evaluate((id) => window.guppy.tabs.menu(id, 40, 20), X);
    await until(() => g.app.evaluate(() => !!globalThis.__tpl), 'menu B');
    await clickMenu(g, [NEW]);
    await until(async () => T.uiPages().length === 3, 'third window');
    const c = T.uiPages().find((p) => p !== a && p !== b);
    await until(async () => (await T.act(c))?.id === X, 'tab in the new window');
    assert.strictEqual((await T.tabs(b)).length, 1);
  } finally {
    await g.close();
  }
});

test('A download in progress and an open login dialog do not stop a tab from moving', { timeout: 240000 }, async () => {
  const srv = await startSlowServer();
  const auth = await startAuthServer();
  const dl = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'guppy-dl-'));
  const g = await launchApp({ env: { GUPPY_DOWNLOADS_DIR: dl } });
  const T = tools(g);
  try {
    const a = await g.app.firstWindow();
    await a.waitForLoadState('load');
    await until(async () => (await T.act(a))?.title === 'Home', 'home A');
    const b = await T.openSecond(a);
    const aId = await winId(T, a);
    // A guppy:// page reads the downloads list (ids and counters only).
    await a.evaluate(() => window.guppy.tabs.create('guppy://history'));
    const list = () => g.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().startsWith('guppy://history'))?.executeJavaScript('window.guppyInternal && window.guppyInternal.downloads.list()'));
    await until(async () => Array.isArray(await list().catch(() => null)), 'internal page');

    // Download started by a tab, then the tab moves while it is still receiving.
    await a.evaluate((u) => window.guppy.tabs.create(u), srv.url + '/slow.bin');
    const first = await until(async () => (await list()).find((e) => e.name === 'slow.bin' && e.receivedBytes > 0), 'download started');
    const tabX = (await T.tabs(a)).find((t) => t.active).id;
    await b.evaluate(([w, id]) => window.guppy.tabs.adopt(w, id), [aId, tabX]);
    await until(async () => (await T.act(b))?.id === tabX, 'download tab moved');
    const later = await until(async () => { const e = (await list()).find((x) => x.name === 'slow.bin'); return e.receivedBytes > first.receivedBytes && e; }, 'progress continues after the move');
    assert.strictEqual(later.state, 'progressing');

    // Login dialog open while the tab moves: closed (Cancel), the 401 page is shown, nothing throws.
    await a.evaluate((u) => window.guppy.tabs.create(u), auth.url + '/');
    const dialogs = () => g.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => !w.isDestroyed() && w.getURL().endsWith('/auth/auth.html')).length);
    await until(async () => (await dialogs()) === 1, 'login dialog');
    const tabY = (await T.tabs(a)).find((t) => t.active).id;
    await b.evaluate(([w, id]) => window.guppy.tabs.adopt(w, id), [aId, tabY]);
    await until(async () => (await T.act(b))?.id === tabY, 'auth tab moved');
    await until(async () => (await dialogs()) === 0, 'dialog closed');
    await until(async () => { const t = await T.act(b); return t.id === tabY && !t.loading; }, 'tab settled after cancel');
  } finally {
    await g.close();
    await srv.close?.();
    await auth.close?.();
  }
});

// ---- Mouse drag between windows (M65). A real OS drag cannot be automated: DragEvents are played inside the windows (manual check in TEST_GUIDE).
const MIME = 'application/x-guppy-tab';
// Plays one DragEvent in a window. The DataTransfer lives in window.__dt (created at 'dragstart' or when `payload` is given);
// its dropEffect is recorded by hand because a constructed DataTransfer ignores it. `tab`: target of dragstart/dragend; `at`: tab the pointer is over.
const dragEv = (page, type, o = {}) => page.evaluate(([type, o, MIME]) => {
  if (o.payload !== undefined || type === 'dragstart') {
    const dt = new DataTransfer(); let eff = 'none';
    Object.defineProperty(dt, 'dropEffect', { get: () => eff, set: (v) => { eff = v; } });
    if (o.payload !== undefined) dt.setData(MIME, o.payload);
    window.__dt = dt;
  }
  if (o.effect) window.__dt.dropEffect = o.effect;
  const tabs = document.querySelectorAll('#tabs .tab');
  const target = o.tab !== undefined ? tabs[o.tab] : document.getElementById('tabbar');
  const r = tabs[o.at ?? o.tab ?? 0].getBoundingClientRect();
  target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: window.__dt, clientX: r.left + r.width * (o.side ? 0.75 : 0.25), clientY: o.y ?? r.top + 5, screenX: o.sx ?? 0, screenY: o.sy ?? 0 }));
  return { effect: window.__dt.dropEffect, payload: window.__dt.getData(MIME), marks: [...document.querySelectorAll('#tabs .tab')].map((t) => (t.classList.contains('drop-before') ? 'B' : t.classList.contains('drop-after') ? 'A' : '-')).join('') };
}, [type, o, MIME]);

// Captures the windows' interface views one under the other (drawn on a canvas of the first page) into the screenshots folder.
async function captureWindows(g, page, name) {
  const { SHOTS_DIR } = require('../helpers/launch');
  const shots = await g.app.evaluate(async ({ BrowserWindow }) => Promise.all(BrowserWindow.getAllWindows().map(async (w) => (await w.webContents.capturePage()).toPNG().toString('base64'))));
  const b64 = await page.evaluate(async (list) => {
    const imgs = await Promise.all(list.map((s) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = 'data:image/png;base64,' + s; })));
    const c = document.createElement('canvas');
    c.width = Math.max(...imgs.map((i) => i.width)); c.height = imgs.reduce((h, i) => h + i.height + 8, 0);
    const x = c.getContext('2d'); x.fillStyle = '#888'; x.fillRect(0, 0, c.width, c.height);
    let y = 0; for (const i of imgs) { x.drawImage(i, 0, y); y += i.height + 8; }
    return c.toDataURL('image/png').split(',')[1];
  }, shots);
  require('fs').writeFileSync(require('path').join(SHOTS_DIR, name + '.png'), Buffer.from(b64, 'base64'));
}

test('Mouse drag between windows: detach, attach at an index, cancel, lone tab', { timeout: 300000 }, async () => {
  const { base } = await server();
  const g = await launchApp();
  const T = tools(g);
  try {
    const a = await g.app.firstWindow();
    await a.waitForLoadState('load');
    await until(async () => (await T.act(a))?.title === 'Home', 'home A');
    await T.go(a, `${base}/a`, 'Page a');
    const X = (await T.act(a)).id;
    const wcId = await wcOf(g, `${base}/a`);
    await inWc(g, wcId, 'window.__kept = 11');
    await a.evaluate(() => window.guppy.tabs.create());
    await a.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await T.tabs(a)).length === 3, 'A has 3 tabs');
    const aId = await winId(T, a);
    const work = await g.app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
    const OUT = 300; // clientY below the tab bar

    // The payload names the window and the tab.
    const start = await dragEv(a, 'dragstart', { tab: 0 });
    assert.deepStrictEqual(JSON.parse(start.payload), { windowId: aId, tabId: X });

    // Escape cancels: released away from the bar, nothing leaves.
    await a.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await dragEv(a, 'dragend', { tab: 0, y: OUT, sx: work.x + 50, sy: work.y + 50 });
    await sleep(500);
    assert.strictEqual(await T.windowCount(), 1, 'cancelled drag: no new window');
    assert.strictEqual((await T.tabs(a)).length, 3);

    // Released on the origin bar (the page accepted the drop: dropEffect move) or inside the bar: nothing leaves.
    await dragEv(a, 'dragstart', { tab: 0 });
    assert.strictEqual((await dragEv(a, 'dragover', { at: 2, side: 1 })).effect, 'move');
    await dragEv(a, 'drop', {});
    await dragEv(a, 'dragend', { tab: 0, y: OUT, effect: 'move' });
    await until(async () => (await T.tabs(a)).at(-1).id === X, 'dropped on the origin bar: reordered');
    await dragEv(a, 'dragstart', { tab: 0 });
    await dragEv(a, 'dragend', { tab: 0, y: 10 }); // none, but still over the bar
    await sleep(500);
    assert.strictEqual(await T.windowCount(), 1, 'released inside the bar: no new window');
    assert.strictEqual((await T.tabs(a)).at(-1).id, X);

    // Released over nothing and away from the bar: the tab leaves for a new window at the pointer, page not reloaded.
    await dragEv(a, 'dragstart', { tab: 2 });
    await dragEv(a, 'dragend', { tab: 2, y: OUT, sx: work.x + 160, sy: work.y + 110 });
    const c = await until(() => T.uiPages().find((p) => p !== a), 'new window');
    await c.waitForLoadState('load');
    await until(async () => (await T.act(c))?.id === X && (await T.act(c)).title === 'Page a', 'tab shown in the new window');
    const cb = await (await T.bw(c)).evaluate((w) => w.getBounds());
    assert.deepStrictEqual([cb.x, cb.y], [work.x + 160, work.y + 110]);
    assert.strictEqual((await T.tabs(c)).length, 1);
    assert.strictEqual((await T.tabs(a)).length, 2);
    assert.strictEqual(await inWc(g, wcId, 'window.__kept'), 11, 'page not reloaded');

    // A lone tab released in the void: nothing (no twin window).
    await dragEv(c, 'dragstart', { tab: 0 });
    await dragEv(c, 'dragend', { tab: 0, y: OUT, sx: work.x + 300, sy: work.y + 200 });
    await sleep(600);
    assert.strictEqual(await T.windowCount(), 2, 'lone tab stays');
    assert.strictEqual((await T.act(c)).id, X);

    // Attach: a tab of A dropped on C's bar lands at the targeted index, with an insertion bar while hovering.
    await c.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await T.tabs(c)).length === 2, 'C has 2 tabs');
    const cTabs = (await T.tabs(c)).map((t) => t.id);
    const Y = (await T.tabs(a))[0].id;
    const payload = (await dragEv(a, 'dragstart', { tab: 0 })).payload;
    assert.strictEqual(JSON.parse(payload).tabId, Y);
    const hover = await dragEv(c, 'dragover', { payload, at: 1, side: 0 });
    assert.strictEqual(hover.effect, 'move');
    assert.strictEqual(hover.marks, '-B', 'insertion bar before the 2nd tab');
    await captureWindows(g, a, 'tab-detach');
    assert.strictEqual((await dragEv(c, 'dragleave', {})).marks, '--', 'insertion bar cleared when the pointer leaves');
    await dragEv(c, 'dragover', { at: 1, side: 0 });
    await dragEv(c, 'drop', {});
    await until(async () => (await T.tabs(c)).map((t) => t.id).join() === [cTabs[0], Y, cTabs[1]].join(), 'tab inserted at index 1');
    assert.strictEqual((await T.act(c)).id, Y);
    await dragEv(a, 'dragend', { tab: 0, y: OUT, effect: 'move' }); // the drop was accepted: the source does not detach
    await until(async () => (await T.tabs(a)).length === 1, 'tab left A');
    assert.strictEqual(await T.windowCount(), 2);

    // Unusable drops are ignored: broken payload, own window's tab, unknown tab.
    await dragEv(c, 'dragover', { payload: 'not json', at: 0 });
    await dragEv(c, 'drop', {});
    await dragEv(c, 'dragover', { payload: JSON.stringify({ windowId: await winId(T, c), tabId: X }), at: 0 });
    await dragEv(c, 'drop', {});
    await dragEv(c, 'dragover', { payload: JSON.stringify({ windowId: aId, tabId: 99999 }), at: 0 });
    await dragEv(c, 'drop', {});
    await sleep(500);
    assert.strictEqual((await T.tabs(c)).length, 3);
    assert.strictEqual(await T.windowCount(), 2);

    // Dropping the last tab of A on C's bar closes A.
    const last = (await T.tabs(a))[0].id;
    const p2 = (await dragEv(a, 'dragstart', { tab: 0 })).payload;
    await dragEv(c, 'dragover', { payload: p2, at: 2, side: 1 });
    await dragEv(c, 'drop', {});
    await until(async () => (await T.tabs(c)).at(-1).id === last, 'tab appended at the end');
    await dragEv(a, 'dragend', { tab: 0, y: OUT, effect: 'move' }).catch(() => {}); // A may already be closing
    await until(async () => (await T.windowCount()) === 1, 'A closed with its last tab');
    assert.strictEqual(await inWc(g, wcId, 'window.__kept'), 11, 'page still not reloaded');
  } finally {
    await g.close();
  }
});
