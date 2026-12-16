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
