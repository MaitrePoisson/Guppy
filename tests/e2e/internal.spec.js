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

test('Internal guppy:// pages: home, limited preload, validated openUrl', { timeout: 120000 }, async () => {
  const srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Local server</title>ok'); });
  await new Promise((r) => srv.listen(0, r));
  const port = srv.address().port;
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    // JS run in the active tab's page (found by its URL), main side
    const inTab = (url, code) => g.app.evaluate(({ webContents }, [u, c]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().replace(/\/$/, '') === u);
      return wc.executeJavaScript(c);
    }, [url, code]);

    // First tab = home served by the guppy:// protocol
    await until(async () => (await act())?.title === 'Home', 'home loaded');
    assert.strictEqual((await act()).url, 'guppy://home');
    assert.strictEqual(await win.locator('#omnibox').inputValue(), 'guppy://home');
    assert.strictEqual(await inTab('guppy://home', 'document.querySelectorAll("#favorites .fav").length'), 0);
    assert.strictEqual(await inTab('guppy://home', 'document.getElementById("q") !== null && !!document.querySelector("svg")'), true);
    assert.deepStrictEqual(await inTab('guppy://home', 'Object.keys(window.guppyInternal).sort()'), ['bookmarks', 'downloads', 'history', 'i18n', 'openUrl', 'settings']);
    assert.strictEqual(await inTab('guppy://home', 'typeof require + typeof process'), 'undefinedundefined');
    assert.strictEqual(await inTab('guppy://home', 'window.guppy === undefined'), true); // not the UI API
    await capture(g, 'm7-home');
    // the window's capturePage does not include web views: we also capture the home page itself
    const b64 = await g.app.evaluate(async ({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://home'));
      return (await wc.capturePage()).toPNG().toString('base64');
    });
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOTS_DIR, 'm7-home-page.png'), Buffer.from(b64, 'base64'));

    // The 4 pages are served; an unknown page or a file outside the list is refused
    for (const [name, title] of [['history', 'History'], ['bookmarks', 'Bookmarks'], ['settings', 'Settings']]) {
      await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, 'guppy://' + name]);
      await until(async () => (await act()).title === title, 'page ' + name);
    }
    const code = (u) => inTab('guppy://settings', `fetch(${JSON.stringify(u)}).then(r => r.status, () => 'blocked')`);
    assert.strictEqual(await code('guppy://settings/internal.css'), 200);
    assert.strictEqual(await code('guppy://settings/internal-preload.js'), 200); // flat file allowed (no secret)
    assert.strictEqual(await code('guppy://settings/..%2F..%2Fpackage.json'), 404);
    assert.strictEqual(await code('guppy://nope/'), 'blocked') // other origin: refused by the CSP
    assert.strictEqual(await code('guppy://settings/nope.js'), 404);

    // An ordinary web page has NO preload
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, `http://localhost:${port}/`]);
    await until(async () => (await act()).title === 'Local server', 'web page');
    assert.strictEqual(await inTab(`http://localhost:${port}`, 'typeof window.guppyInternal + typeof window.guppy'), 'undefinedundefined');

    // The home button reopens home; so does a new tab
    await win.locator('#home').click();
    await until(async () => (await act()).url === 'guppy://home', 'home button -> home');
    await win.evaluate(() => window.guppy.tabs.create());
    await until(async () => { const t = await act(); return t.url === 'guppy://home' && t.title === 'Home'; }, 'new tab = home');

    // Home search field: input -> resolveInput -> navigation of THIS tab
    const home = await act();
    await inTab('guppy://home', `(() => { const q = document.getElementById('q'); q.value = 'localhost:${port}'; document.getElementById('search').requestSubmit(); })()`);
    await until(async () => (await act()).url === `http://localhost:${port}/`, 'submit -> URL');
    assert.strictEqual((await act()).id, home.id);
    // Free text -> search engine
    await win.locator('#home').click();
    await until(async () => (await act()).title === 'Home', 'back to home');
    await inTab('guppy://home', `(() => { document.getElementById('q').value = 'lost cat'; document.getElementById('search').requestSubmit(); })()`);
    await until(async () => /^https:\/\/duckduckgo\.com\/\?q=lost/.test((await act()).url), 'DuckDuckGo search');

    // openUrl: a javascript: is never opened (treated as a search); empty or too-long input refused
    await win.locator('#home').click();
    await until(async () => (await act()).title === 'Home', 'home (2)');
    const tryOpen = (u) => inTab('guppy://home', `window.guppyInternal.openUrl(${JSON.stringify(u)}).then(() => 'ok', () => 'refused')`);
    assert.strictEqual(await tryOpen('javascript:alert(1)'), 'ok'); // becomes a text search, never a javascript:
    await until(async () => /duckduckgo\.com/.test((await act()).url), 'javascript: treated as a search');
    assert.strictEqual(await tryOpen(''), 'refused');
    assert.strictEqual(await tryOpen('x'.repeat(3000)), 'refused');
  } finally {
    await g.close();
    srv.close();
  }
});
