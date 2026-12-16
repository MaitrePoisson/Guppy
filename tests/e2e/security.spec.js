const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { launchApp, ROOT } = require('../helpers/launch');

const FIX = path.join(ROOT, 'tests', 'fixtures');
const fileUrl = (n) => pathToFileURL(path.join(FIX, n)).href;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

// Serves tests/fixtures; /redir redirects to a local file (must never succeed).
function startServer() {
  const server = http.createServer((req, res) => {
    if (req.url === '/redir') { res.statusCode = 302; res.setHeader('location', fileUrl('page-a.html')); return res.end(); }
    const f = path.join(FIX, path.basename(req.url));
    if (!fs.existsSync(f)) { res.statusCode = 404; return res.end('404'); }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(fs.readFileSync(f));
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ port: server.address().port, close: () => server.close() })));
}

test('Security: external links, blocked navigations, permissions, isolation', { timeout: 180000 }, async () => {
  const srv = await startServer();
  const base = `http://127.0.0.1:${srv.port}`;
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const omni = win.locator('#omnibox');
    const goto = async (text) => { await omni.click(); await omni.fill(text); await omni.press('Enter'); };
    const at = (url) => until(async () => { const t = await act(); return t.url === url && !t.loading; }, 'tab on ' + url);
    // JS run (with a user gesture) in the page with the given URL
    const inPage = (url, code) => g.app.evaluate(({ webContents }, [u, c]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL() === u);
      return wc.executeJavaScript(c, true);
    }, [url, code]);
    const click = (url, id) => inPage(url, `document.getElementById('${id}').click()`);

    // Spies on shell.openExternal: nothing really goes to the OS.
    await g.app.evaluate(({ shell }) => { globalThis.__ext = []; shell.openExternal = async (u) => { globalThis.__ext.push(u); }; });
    const external = () => g.app.evaluate(() => globalThis.__ext);

    await until(async () => (await act())?.title === 'Home', 'home');
    const popup = `${base}/popup.html`;
    await goto(popup);
    await at(popup);
    await until(async () => (await act()).title === 'Popup', 'Popup title');
    const count0 = (await tabs()).length;

    // target=_blank and window.open -> new internal tab (never a window)
    await click(popup, 'blank');
    await until(async () => (await tabs()).length === count0 + 1, 'target=_blank tab');
    await at(`${base}/page-b.html`);
    await g.app.evaluate(({ BrowserWindow }) => { if (BrowserWindow.getAllWindows().length !== 1) throw new Error('extra window'); });
    await win.evaluate((id) => window.guppy.tabs.close(id), (await act()).id);
    await at(popup);
    await inPage(popup, `window.open('/page-b.html')`);
    await until(async () => (await tabs()).length === count0 + 1, 'window.open tab');
    await win.evaluate((id) => window.guppy.tabs.close(id), (await act()).id);
    await at(popup);

    // mailto/tel -> OS; other schemes are never opened; the page does not move
    for (const id of ['mailto', 'tel', 'ftp', 'custom', 'js', 'data', 'file', 'internal']) await click(popup, id);
    await inPage(popup, `window.open('guppy-test://x')`);
    await inPage(popup, `window.open('file:///C:/Windows/win.ini')`);
    await inPage(popup, `window.open('javascript:window.__y = 1')`);
    await sleep(800);
    assert.deepStrictEqual(await external(), ['mailto:ami@example.org', 'tel:+33123456789']);
    assert.strictEqual((await act()).url, popup);
    assert.strictEqual((await tabs()).length, count0);
    // A javascript: link clicked in the page emits no navigation event (Chromium runs it in the page itself, without privilege): only window.open and redirects can be filtered.
    assert.strictEqual(await inPage(popup, 'window.__y'), undefined, 'window.open(javascript:) not executed');
    await inPage(popup, `window.open('mailto:b@example.org')`);
    await until(async () => (await external()).length === 3, 'window.open mailto');

    // Server redirect to file: blocked (we never end up on the file)
    await click(popup, 'redir');
    await sleep(1000);
    assert.ok(!(await act()).url.startsWith('file:'), 'redirect to file: refused');

    // file: typed by the user: allowed; but a file: link from a file: page stays blocked
    await goto(fileUrl('page-a.html'));
    await at(fileUrl('page-a.html'));
    await inPage(fileUrl('page-a.html'), `location.href = ${JSON.stringify(fileUrl('page-b.html'))}`);
    await sleep(800);
    assert.strictEqual((await act()).url, fileUrl('page-a.html'));

    // Web permissions denied by default
    await goto(popup);
    await at(popup);
    const perms = await inPage(popup, `new Promise((res) => {
      navigator.geolocation.getCurrentPosition(() => res(['granted']), (e) => Notification.requestPermission().then((n) => res([e.code, n])));
    })`);
    assert.deepStrictEqual(perms, [1, 'denied']);

    // Web content: no require, no process, no window.guppy; guppy:// has a restricted API, without Node
    assert.strictEqual(await inPage(popup, `[typeof require, typeof process, typeof window.guppy, typeof window.guppyInternal].join()`), 'undefined,undefined,undefined,undefined');
    await goto('guppy://home');
    await at('guppy://home');
    const home = 'guppy://home/';
    assert.strictEqual(await inPage(home, `[typeof require, typeof process, typeof window.guppy, Object.keys(window.guppyInternal).sort().join('+')].join()`), 'undefined,undefined,undefined,bookmarks+downloads+history+i18n+openUrl+settings');

    // webPreferences of all contents (interface and tabs)
    const prefs = await g.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() !== 'backgroundPage').map((w) => {
      const p = w.getLastWebPreferences();
      return [p.contextIsolation, p.sandbox, p.nodeIntegration];
    }));
    assert.ok(prefs.length >= 2);
    for (const p of prefs) assert.deepStrictEqual(p, [true, true, false]);

    // The interface never navigates; CSP present
    assert.match(await win.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'), /default-src 'self'.*frame-src 'none'/);
    await win.evaluate(() => { location.href = 'https://example.org/'; });
    await sleep(500);
    assert.match(win.url(), /index\.html$/);
  } finally {
    await g.close();
    srv.close();
  }
});
