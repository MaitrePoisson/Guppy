const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { launchApp, ROOT, SHOTS_DIR } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

test('History: recording, guppy://history page, deletion, clearing, persistence across two launches', { timeout: 180000 }, async () => {
  const srv = http.createServer((q, res) => {
    res.setHeader('content-type', 'text/html');
    // /a changes its title after load: the entry must follow
    res.end(`<title>Page ${q.url.slice(1)}</title>${q.url}<script>setTimeout(() => { if (location.pathname === '/a') document.title = 'Final title'; }, 300)</script>`);
  });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  const fileUrl = pathToFileURL(path.join(ROOT, 'tests', 'fixtures', 'page-a.html')).href;
  let g = await launchApp();
  const dir = g.dir;
  try {
    let win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const go = async (url, title) => {
      await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]);
      await until(async () => { const t = await act(); return t.url === url && t.title === title && !t.loading; }, 'navigation ' + url);
    };
    const inTab = (prefix, code) => g.app.evaluate(({ webContents }, [u, c]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(u));
      return wc.executeJavaScript(c);
    }, [prefix, code]);
    const onDisk = () => JSON.parse(fs.readFileSync(path.join(dir, 'history.json'), 'utf8'));
    const count = (n, label) => until(() => inTab('guppy://history', `document.querySelectorAll(".hist").length === ${n}`), label);

    // Recording: http(s) and file only, reload deduplicated, guppy:// ignored, title updated
    await until(async () => (await act())?.title === 'Home', 'home');
    await go(`${base}/a`, 'Final title');
    await go(`${base}/b`, 'Page b');
    await win.locator('#reload').click();
    await sleep(600);
    await go('guppy://home', 'Home');
    await go(fileUrl, 'Page A');
    await until(() => onDisk().length === 3, '3 entries');
    assert.deepStrictEqual(onDisk().map((h) => [h.url, h.title]), [[fileUrl, 'Page A'], [`${base}/b`, 'Page b'], [`${base}/a`, 'Final title']]);
    assert.ok(onDisk().every((h) => typeof h.id === 'string' && Number.isFinite(h.visitedAt)));

    // guppy://history page: grouped by day, filter
    await go('guppy://history', 'History');
    await count(3, 'list of 3 entries');
    assert.deepStrictEqual(await inTab('guppy://history', '[...document.querySelectorAll(".day")].map(e => e.textContent)'), ['Today']);
    assert.strictEqual(await inTab('guppy://history', 'document.getElementById("empty").hidden'), true);
    const b64 = await g.app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://history')).capturePage()).toPNG().toString('base64'));
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOTS_DIR, 'm10-history-page.png'), Buffer.from(b64, 'base64'));
    const typeFilter = (v) => inTab('guppy://history', `(() => { const f = document.getElementById("filter"); f.value = ${JSON.stringify(v)}; f.dispatchEvent(new Event("input")); })()`);
    await typeFilter('FINAL title');
    await count(1, 'filter by title');
    await typeFilter('/b');
    await count(1, 'filter by URL');
    await typeFilter('nothing');
    await count(0, 'filter with no result');
    assert.strictEqual(await inTab('guppy://history', 'document.getElementById("empty").hidden'), false);
    await typeFilter('');
    await count(3, 'filter cleared');

    // Click: opens the entry (http, then file) in the current tab
    await inTab('guppy://history', 'document.querySelectorAll(".hist .open")[1].click()');
    await until(async () => (await act()).url === `${base}/b`, 'click -> page b');
    await go('guppy://history', 'History');
    await count(4, 'list (the visit to b comes back on top)');
    await inTab('guppy://history', 'document.querySelectorAll(".hist .open")[1].click()'); // file
    await until(async () => (await act()).url === fileUrl, 'click -> file');

    // Single-entry deletion, then persistence across two launches
    await go('guppy://history', 'History');
    await until(() => onDisk().length >= 4, 'entries on disk');
    const before = onDisk();
    await inTab('guppy://history', 'document.querySelectorAll(".hist .del")[0].click()');
    await until(() => onDisk().length === before.length - 1, 'deletion');
    assert.deepStrictEqual(onDisk().map((h) => h.id), before.slice(1).map((h) => h.id));
    const kept = onDisk().map((h) => [h.url, h.title]);
    await g.close();
    g = await launchApp({ userDataDir: dir });
    win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    assert.deepStrictEqual(onDisk().map((h) => [h.url, h.title]), kept);
    await go('guppy://history', 'History');
    await count(kept.length, 'persisted list');

    // Clear: the first press arms, the second erases
    await inTab('guppy://history', 'document.getElementById("clear").click()');
    assert.strictEqual(onDisk().length, kept.length);
    assert.match(await inTab('guppy://history', 'document.getElementById("clear").textContent'), /Confirm/);
    await inTab('guppy://history', 'document.getElementById("clear").click()');
    await until(() => onDisk().length === 0, 'history cleared');
    await count(0, 'empty list');
    assert.strictEqual(await inTab('guppy://history', 'document.getElementById("empty").hidden'), false);
  } finally {
    await g.close();
    srv.close();
  }
});
