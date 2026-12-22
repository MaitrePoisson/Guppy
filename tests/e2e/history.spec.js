// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { launchApp, ROOT } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

test('history: recording, guppy://history page, filter, deletion, clearing, live refresh, persistence across two launches', { timeout: 240000 }, async () => {
  const srv = http.createServer((q, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<title>Page ${q.url.slice(1)}</title>${q.url}<script>setTimeout(() => { if (location.pathname === '/a') document.title = 'Final title'; }, 300)</script>`);
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const fileUrl = pathToFileURL(path.join(ROOT, 'tests', 'fixtures', 'page-a.html')).href;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-history-'));
  let g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const go = async (url, title) => {
      await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]);
      await until(async () => { const t = await act(); return t.url === url && t.title === title && !t.loading; }, 'navigation ' + url);
    };
    const inHistory = async (code) => (await g.page('guppy.localhost/history')).evaluate(code);
    const onDisk = () => JSON.parse(fs.readFileSync(path.join(dir, 'history.json'), 'utf8'));
    const count = (n, label) => until(() => inHistory(`document.querySelectorAll(".hist").length === ${n}`), label);

    await until(async () => (await act())?.title === 'Home', 'home');
    await go(`${base}/a`, 'Final title');
    await go(`${base}/b`, 'Page b');
    await g.ui.evaluate((id) => window.guppy.tabs.action(id, 'reload'), (await act()).id);
    await sleep(600);
    await go('guppy://home', 'Home');
    await go(fileUrl, 'Page A');
    await until(() => onDisk().length === 3, '3 entries');
    assert.deepEqual(onDisk().map((h) => [h.url, h.title]), [[fileUrl, 'Page A'], [`${base}/b`, 'Page b'], [`${base}/a`, 'Final title']]);
    assert.ok(onDisk().every((h) => typeof h.id === 'string' && Number.isFinite(h.visitedAt)));

    await go('guppy://history', 'History');
    await count(3, 'list of 3 entries');
    assert.deepEqual(await inHistory('[...document.querySelectorAll(".day")].map(e => e.textContent)'), ['Today']);
    assert.equal(await inHistory('document.getElementById("empty").hidden'), true);
    await g.screenshot('tauri-m88-history', await g.page('guppy.localhost/history'));
    const typeFilter = (v) => inHistory(`(() => { const f = document.getElementById("filter"); f.value = ${JSON.stringify(v)}; f.dispatchEvent(new Event("input")); })()`);
    await typeFilter('FINAL title');
    await count(1, 'filter by title');
    await typeFilter('/b');
    await count(1, 'filter by URL');
    await typeFilter('nothing');
    await count(0, 'filter with no result');
    assert.equal(await inHistory('document.getElementById("empty").hidden'), false);
    await typeFilter('');
    await count(3, 'filter cleared');

    await inHistory('document.querySelectorAll(".hist .open")[1].click()');
    await until(async () => (await act()).url === `${base}/b`, 'click -> page b');
    await go('guppy://history', 'History');
    await count(4, 'list (the visit to b comes back on top)');
    await inHistory('document.querySelectorAll(".hist .open")[1].click()');
    await until(async () => (await act()).url === fileUrl, 'click -> file');

    await go('guppy://history', 'History');
    await until(() => onDisk().length >= 4, 'entries on disk');
    const before = onDisk();
    await inHistory('document.querySelectorAll(".hist .del")[0].click()');
    await until(() => onDisk().length === before.length - 1, 'deletion');
    assert.deepEqual(onDisk().map((h) => h.id), before.slice(1).map((h) => h.id));
    await count(before.length - 1, 'list follows the deletion');

    const shown = before.length - 1;
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${base}/live`);
    await until(() => onDisk().some((h) => h.url === `${base}/live`), 'live visit recorded');
    await until(async () => (await g.page('guppy.localhost/history')).evaluate('document.querySelectorAll(".hist").length'), 'history page alive');
    await count(shown + 1, 'history page refreshed by history:changed');

    const kept = onDisk().map((h) => [h.url, h.title]);
    await g.close();
    g = await launchApp({ userDataDir: dir, language: 'en' });
    assert.deepEqual(onDisk().map((h) => [h.url, h.title]), kept);
    await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).length >= 1, 'tabs restored');
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://history'));
    await count(kept.length, 'persisted list');

    await inHistory('document.getElementById("clear").click()');
    assert.equal(onDisk().length, kept.length);
    assert.match(await inHistory('document.getElementById("clear").textContent'), /Confirm/);
    await inHistory('document.getElementById("clear").click()');
    await until(() => onDisk().length === 0, 'history cleared');
    await count(0, 'empty list');
    assert.equal(await inHistory('document.getElementById("empty").hidden'), false);
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
