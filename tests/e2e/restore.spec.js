const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

test('Keyboard zoom and tab restoration (two launches, option can be turned off)', { timeout: 240000 }, async () => {
  const srv = http.createServer((q, res) => { res.setHeader('content-type', 'text/html'); res.end(`<title>Page ${q.url.slice(1)}</title><h1>${q.url}</h1>`); });
  await new Promise((r) => srv.listen(0, r));
  srv.unref();
  const base = `http://localhost:${srv.address().port}`;
  const open = async (g) => {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    return { win, tabs, urls: async () => (await tabs()).map((t) => t.url), act: async () => (await tabs()).find((t) => t.active) };
  };
  let g = await launchApp();
  const dir = g.dir;
  try {
    const { win, tabs, act } = await open(g);
    await until(async () => (await act())?.title === 'Home', 'home');
    const go = async (url, title) => {
      await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]);
      await until(async () => { const t = await act(); return t.url === url && t.title === title && !t.loading; }, 'navigation to ' + url);
    };

    // Zoom: Ctrl+= / Ctrl+- / Ctrl+0 from the web view focus, clamped to 0.5-3
    await go(`${base}/a`, 'Page a');
    const zoom = () => g.app.evaluate(({ webContents }, u) => webContents.getAllWebContents().find((w) => w.getURL() === u).getZoomFactor(), `${base}/a`);
    const press = (key) => g.app.evaluate(({ webContents }, k) => {
      const target = webContents.getFocusedWebContents();
      for (const type of ['keyDown', 'keyUp']) target.sendInputEvent({ type, keyCode: k, modifiers: ['control'] });
    }, key);
    await g.app.evaluate(({ webContents }, u) => webContents.getAllWebContents().find((w) => w.getURL() === u).focus(), `${base}/a`);
    await press('=');
    await until(async () => Math.abs((await zoom()) - 1.1) < 0.001, 'Ctrl+= -> 1.1');
    await press('-'); await press('-');
    await until(async () => Math.abs((await zoom()) - 0.9) < 0.001, 'Ctrl+- x2 -> 0.9');
    await press('0');
    await until(async () => (await zoom()) === 1, 'Ctrl+0 -> 1');
    for (let i = 0; i < 40; i++) await press('=');
    await until(async () => (await zoom()) === 3, 'upper bound 3');
    for (let i = 0; i < 60; i++) await press('-');
    await until(async () => (await zoom()) === 0.5, 'lower bound 0.5');

    // Session: tab /a, tab /b (active), home tab (not saved), internal page
    await win.evaluate((u) => window.guppy.tabs.create(u), `${base}/b`);
    await until(async () => (await act()).url === `${base}/b`, 'tab /b');
    await win.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await until(async () => (await tabs()).length === 3, '3 tabs');
    await win.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    await until(async () => (await act()).url === 'guppy://settings', 'settings');
    await win.evaluate((id) => window.guppy.tabs.activate(id), (await tabs()).find((t) => t.url === `${base}/b`).id);
  } finally {
    await g.close();
  }

  // 2nd launch: same tabs (except home), same active tab
  g = await launchApp({ userDataDir: dir });
  try {
    const { win, tabs, urls, act } = await open(g);
    const want = [`${base}/a`, `${base}/b`, 'guppy://settings'];
    await until(async () => JSON.stringify(await urls()) === JSON.stringify(want), 'tabs restored (order and URLs)');
    assert.strictEqual((await act()).url, `${base}/b`, 'active tab restored');
    await until(async () => (await tabs()).every((t) => !t.loading && t.title !== t.url), 'pages loaded');
    // Option turned off in settings (real page, real click) -> nothing to reopen afterwards
    await win.evaluate((id) => window.guppy.tabs.activate(id), (await tabs()).find((t) => t.url === 'guppy://settings').id);
    await g.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://settings')).executeJavaScript('document.getElementById("restore").click()'));
    await until(async () => (await win.evaluate(() => window.guppy.settings.get())).restoreTabs === false, 'option turned off');
  } finally {
    await g.close();
  }

  // 3rd launch: option off -> a single home tab; the profile does not keep the old session
  g = await launchApp({ userDataDir: dir });
  try {
    const { win, tabs, urls } = await open(g);
    await until(async () => (await tabs()).length === 1, 'a single tab');
    await until(async () => (await tabs())[0].title === 'Home', 'home');
    assert.deepStrictEqual(await urls(), ['guppy://home']);
    await win.evaluate(() => window.guppy.settings.set({ restoreTabs: true }));
    await win.evaluate((u) => window.guppy.tabs.create(u), `${base}/a`);
    await until(async () => (await urls()).includes(`${base}/a`), 'tab /a loaded');
  } finally {
    await g.close();
  }

  // 4th launch: option turned back on before closing -> tab /a comes back
  g = await launchApp({ userDataDir: dir });
  try {
    const { urls } = await open(g);
    await until(async () => (await urls()).length === 1 && (await urls())[0] === `${base}/a`, 'session re-enabled');
  } finally {
    await g.close();
    srv.close();
  }
});
