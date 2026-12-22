// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright-core');
const { launchApp } = require('../helpers/launch');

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

const serve = () => new Promise((resolve) => {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(request.url === '/flood'
      ? '<title>Flood</title><script>for (let i = 0; i < 30; i++) window.open("/x" + i)</script>'
      : `<title>Page ${request.url}</title><body>${request.url}</body>`);
  });
  server.listen(0, '127.0.0.1', () => resolve(server));
});

test('Robustness: null session, overflowing bar, limited window.open', { timeout: 240000 }, async () => {
  const srv = await serve();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-robust-'));
  let g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    await g.close();
    fs.writeFileSync(path.join(dir, 'session.json'), 'null');
    g = await launchApp({ userDataDir: dir, language: 'en' });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tabs()).length === 1, 'one tab despite session.json = null');

    for (let i = 0; i < 24; i++) await g.ui.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await tabs()).length === 25, '25 tabs');
    await sleep(300);
    const visible = await g.ui.evaluate(() => {
      const active = document.querySelector('.tab.active').getBoundingClientRect();
      const bar = document.getElementById('tabs').getBoundingClientRect();
      return active.left >= bar.left - 1 && active.right <= bar.right + 1;
    });
    assert.ok(visible, 'the active tab is visible');
    for (const tab of (await tabs()).slice(1)) await g.ui.evaluate((id) => window.guppy.tabs.close(id), tab.id);
    await until(async () => (await tabs()).length === 1, 'back to one tab');

    const id = (await tabs())[0].id;
    await g.ui.evaluate(([tab, url]) => window.guppy.tabs.navigate(tab, url), [id, `${base}/flood`]);
    await until(async () => (await tabs()).length > 1, 'tabs opened by the page');
    await sleep(1500);
    assert.equal((await tabs()).length, 1 + 5, 'five tabs at most within five seconds');
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Robustness: a crashed tab offers a retry, the other tabs and the window keep working', { timeout: 240000 }, async () => {
  const srv = await serve();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${base}/a`);
    const victim = await g.page(`${base}/a`);
    await until(async () => (await tabs()).some((t) => t.title === 'Page /a' && !t.loading), 'page a loaded');
    const crashedId = (await tabs()).find((t) => t.title === 'Page /a').id;
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${base}/b`);
    await g.page(`${base}/b`);
    await until(async () => (await tabs()).some((t) => t.title === 'Page /b' && !t.loading), 'page b loaded');
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), crashedId);

    const session = await g.browser.contexts()[0].newCDPSession(victim);
    await session.send('Page.crash').catch(() => {});

    await until(() => g.pages().some((p) => p.url().includes('guppy.localhost/error')), 'error page after the crash', 20000);
    const fresh = await chromium.connectOverCDP(`http://127.0.0.1:${g.port}`);
    const error = fresh.contexts()[0].pages().find((p) => p.url().includes('guppy.localhost/error'));
    await until(async () => /The tab crashed\./.test(await error.evaluate('document.body.innerText').catch(() => '')), 'crash message');
    assert.doesNotMatch(await error.evaluate('document.body.innerText'), /\(crashed\)/);
    const shown = (await tabs()).find((t) => t.id === crashedId);
    assert.equal(shown.url, `${base}/a`, 'the tab keeps the address of the crashed page');
    assert.equal(shown.active, true, 'the crashed tab stays active and shows a page');
    await g.screenshot('tauri-m106-crashed-tab', error);

    assert.equal((await tabs()).length, 3, 'no tab lost');
    assert.equal(await error.evaluate('document.getElementById("retry").hidden'), false, 'the retry button is offered');
    await error.click('#retry');
    await until(async () => (await tabs()).find((t) => t.id === crashedId)?.title === 'Page /a', 'page reloaded after the crash');
    const again = await until(() => fresh.contexts()[0].pages().find((p) => p.url() === `${base}/a`), 'reloaded page');
    assert.match(await again.evaluate('document.body.innerText'), /\/a/);
    await fresh.close();

    await g.ui.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await tabs()).length === 4, 'the window still opens tabs');
  } finally {
    await g.close();
    srv.close();
  }
});
