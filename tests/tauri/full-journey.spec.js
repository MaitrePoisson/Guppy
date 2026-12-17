const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/tauri-launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

test('full journey: three sites, bookmark, history, settings, French, sleep, relaunch and restore', { timeout: 360000 }, async () => {
  const srv = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    if (request.url === '/popup') return response.end('<title>Popup</title><a id="blank" target="_blank" href="/b">open</a>');
    response.end(`<title>Page ${request.url.slice(1)}</title>${request.url}`);
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-journey-'));
  let g = await launchApp({ userDataDir: dir, language: 'en', env: { GUPPY_DISCARD_MS: '2500' } });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const at = (url, title) => until(async () => { const t = await act(); return t?.url === url && (!title || t.title === title) && !t.loading; }, 'tab on ' + url);
    const type = async (text) => { const o = g.ui.locator('#omnibox'); await o.click(); await o.fill(text); await o.press('Enter'); };
    const star = () => g.ui.locator('#star');
    const starOn = async () => (await star().getAttribute('aria-pressed')) === 'true';
    const inPage = async (part, code) => (await g.page(part)).evaluate(code);

    await until(async () => (await act())?.title === 'Home', 'home');
    assert.equal((await tabs()).length, 1);

    await type(`${base}/a`);
    await at(`${base}/a`, 'Page a');
    await g.ui.locator('#newtab').click();
    await until(async () => (await tabs()).length === 2 && (await act()).title === 'Home', 'second tab');
    await type(`${base}/b`);
    await at(`${base}/b`, 'Page b');
    await type(`${base}/c`);
    await at(`${base}/c`, 'Page c');
    await g.ui.locator('#back').click();
    await at(`${base}/b`);
    await g.ui.locator('#forward').click();
    await at(`${base}/c`);

    await g.ui.locator('.tab').first().click();
    await at(`${base}/a`);
    await star().click();
    await until(starOn, 'star on');

    await type('guppy://history');
    await until(async () => (await act()).title === 'History', 'history page');
    await until(async () => inPage('guppy.localhost/history', 'document.querySelectorAll(".hist").length >= 3'), 'history: a, b, c');
    const urls = await inPage('guppy.localhost/history', '[...document.querySelectorAll(".hist .open")].map((e) => e.href || e.textContent)');
    for (const p of ['/a', '/b', '/c']) assert.ok(urls.join('\n').includes(p), 'history contains ' + p);

    await type('guppy://settings');
    await until(async () => (await act()).title === 'Settings', 'settings page');
    await inPage('guppy.localhost/settings', '(() => { const l = document.getElementById("language"); l.value = "fr"; l.dispatchEvent(new Event("change")); })()');
    await until(async () => (await act()).title === 'Param\u00e8tres', 'language fr applied live');

    await until(async () => (await tabs()).some((t) => t.discarded), 'an inactive tab is put to sleep', 30000);
    await g.screenshot('tauri-m92-journey');
    await g.ui.locator('.tab').nth(1).click();
    await until(async () => { const t = await act(); return t.url === `${base}/c` && !t.discarded && t.title === 'Page c'; }, 'sleeping tab wakes on the same page');
    await g.ui.evaluate(() => window.guppy.settings.set({ discardAfterMinutes: 0 }));
  } finally {
    await g.close();
  }

  g = await launchApp({ userDataDir: dir });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const at = (url) => until(async () => { const t = await act(); return t?.url === url && !t.loading; }, 'tab on ' + url);
    const type = async (text) => { const o = g.ui.locator('#omnibox'); await o.click(); await o.fill(text); await o.press('Enter'); };
    const starOn = async () => (await g.ui.locator('#star').getAttribute('aria-pressed')) === 'true';

    await until(async () => {
      const urls = (await tabs()).map((t) => t.url);
      return urls.includes(`${base}/c`) && urls.includes('guppy://settings');
    }, 'tabs restored');
    assert.equal((await g.ui.evaluate(() => window.guppy.settings.get())).language, 'fr');
    assert.deepEqual((await g.ui.evaluate(() => window.guppy.bookmarks.list())).map((b) => b.url), [`${base}/a`]);
    const history = JSON.parse(fs.readFileSync(path.join(dir, 'history.json'), 'utf8'));
    assert.ok(JSON.stringify(history).includes(`${base}/b`), 'history persisted');

    await type('guppy://history');
    await until(async () => (await act()).title === 'Historique', 'history page in French');
    await type(`${base}/a`);
    await at(`${base}/a`);
    await until(starOn, 'star on after relaunch');

    await type(`${base}/popup`);
    await until(async () => (await act())?.title === 'Popup', 'popup page');
    const before = (await tabs()).length;
    const page = await g.page(`${base}/popup`);
    await page.evaluate('document.getElementById("blank").click()');
    await until(async () => (await tabs()).length === before + 1, 'target=_blank opens a tab');
    await at(`${base}/b`);
    assert.equal((await g.browser.contexts().flatMap((c) => c.pages()).filter((p) => p.url().includes('tauri.localhost'))).length, 1);
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
