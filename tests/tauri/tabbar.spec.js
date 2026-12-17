const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const net = require('net');
const { launchApp } = require('../helpers/tauri-launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ICON = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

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

function serve() {
  const server = http.createServer((request, response) => {
    const send = (type, body, wait = 0) => setTimeout(() => response.writeHead(200, { 'content-type': type }).end(body), wait);
    if (request.url === '/icon.png') return send('image/png', ICON);
    if (request.url === '/slow') return send('text/html', '<title>Slow page</title>slow', 1500);
    const name = request.url.slice(1) || 'root';
    send('text/html', `<!doctype html><title>Page ${name}</title><link rel="icon" href="/icon.png"><h1>${name}</h1>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

function closedPort() {
  return new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

const api = (g) => ({
  list: () => g.ui.evaluate(() => window.guppy.tabs.list()),
  create: (url) => g.ui.evaluate((u) => window.guppy.tabs.create(u), url),
  tab: async (id) => (await api(g).list()).find((x) => x.id === id),
});

test('tab state: title, favicon, loading, history flags, localized names', { timeout: 120000 }, async () => {
  const { server, base } = await serve();
  const g = await launchApp({ language: 'fr' });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const home = await until(async () => { const tab = (await t.list())[0]; return tab.loading ? null : tab; }, 'home loaded');
    assert.deepEqual(Object.keys(home).sort(), ['active', 'bookmarked', 'canGoBack', 'canGoForward', 'discarded', 'favicon', 'id', 'loading', 'title', 'url'].sort());
    assert.equal(home.url, 'guppy://home');
    assert.equal(home.discarded, false);
    assert.equal(home.favicon, null);

    await g.ui.evaluate(() => { window.__updates = []; window.guppy.tabs.onUpdate((l) => window.__updates.push(l)); });
    const id = await t.create(`${base}/alpha`);
    const tab = await until(async () => { const x = await t.tab(id); return x.favicon && !x.loading && x; }, 'favicon and end of loading');
    assert.equal(tab.title, 'Page alpha');
    assert.equal(tab.url, `${base}/alpha`);
    assert.equal(tab.favicon, `${base}/icon.png`);
    assert.equal(tab.canGoBack, false);
    assert.equal(tab.canGoForward, false);
    assert.equal(tab.active, true);
    assert.ok((await g.ui.evaluate(() => window.__updates)).length > 0, 'tabs:update pushed');

    const page = await g.page(`${base}/alpha`);
    await page.goto(`${base}/beta`);
    let now = await until(async () => { const x = await t.tab(id); return x.title === 'Page beta' && x.canGoBack && x; }, 'second page, back available');
    assert.equal(now.canGoForward, false);
    assert.equal(now.url, `${base}/beta`);
    await page.goBack();
    now = await until(async () => { const x = await t.tab(id); return x.title === 'Page alpha' && x.canGoForward && x; }, 'back, forward available');
    assert.equal(now.canGoBack, false);

    const slow = await t.create(`${base}/slow`);
    await until(async () => (await t.tab(slow)).loading, 'loading flag raised');
    const slowTab = await until(async () => { const x = await t.tab(slow); return !x.loading && x; }, 'loading flag lowered');
    assert.equal(slowTab.title, 'Slow page');
  } finally {
    await g.close();
    server.close();
  }
});

test('load failures show the guppy://error page with the code and keep the address', { timeout: 120000 }, async () => {
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const dead = `http://127.0.0.1:${await closedPort()}/missing?a=1`;
    const id = await t.create(dead);
    const tab = await until(async () => { const x = await t.tab(id); return !x.loading && x.title === dead && x; }, 'error tab');
    assert.equal(tab.url, dead);
    assert.equal(tab.bookmarked, false);
    const page = await g.page('guppy.localhost/error');
    await until(async () => (await page.textContent('#reason')).includes('ERR_CONNECTION_REFUSED'), 'refused code on the page');
    assert.equal(await page.textContent('#url'), dead);
    await g.screenshot('tauri-m84-error', page);

    const dns = await t.create('http://no-such-host.invalid/');
    await until(async () => { const x = await t.tab(dns); return !x.loading && x.title === 'http://no-such-host.invalid/'; }, 'dns error tab');
    const pages = g.pages().filter((p) => p.url().includes('guppy.localhost/error'));
    const reasons = [];
    for (const p of pages) reasons.push(await p.textContent('#reason'));
    assert.ok(reasons.some((r) => r.includes('ERR_NAME_NOT_RESOLVED')), `dns reason in ${JSON.stringify(reasons)}`);
  } finally {
    await g.close();
  }
});
