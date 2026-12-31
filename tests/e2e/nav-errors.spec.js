// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

async function closedPort() {
  const server = require('net').createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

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

function serve() {
  const sockets = new Set();
  const server = http.createServer((request, response) => {
    const status = /^\/status\/(\d+)(-empty)?$/.exec(request.url);
    if (request.url === '/slow') return;
    if (status) {
      response.writeHead(Number(status[1]), { 'content-type': 'text/html; charset=utf-8' });
      return response.end(status[2] ? '' : `<!doctype html><title>Body ${status[1]}</title><h1>custom body ${status[1]}</h1>`);
    }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>Page ${request.url.slice(1)}</title><body>Page ${request.url.slice(1)}</body>`);
  });
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    port: server.address().port,
    close: () => { for (const socket of sockets) socket.destroy(); server.close(); },
  })));
}

const api = (g) => {
  const list = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
  return { list, invoke, active: async () => (await list()).find((t) => t.active) };
};

const reason = async (g) => {
  const page = g.pages().filter((p) => p.url().includes('guppy.localhost/error')).at(-1);
  return page ? page.locator('#reason').textContent() : null;
};

test('HTTP error statuses show the site page, never a connection error', { timeout: 180000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  const base = `http://127.0.0.1:${srv.port}`;
  try {
    await until(async () => { const tab = (await t.list())[0]; return tab && tab.title === 'Home' && !tab.loading; }, 'initial tab');
    for (const code of [403, 404, 410, 500, 503]) {
      const url = `${base}/status/${code}`;
      const id = (await t.active()).id;
      await t.invoke('nav_go', { id, input: url });
      await until(async () => { const tab = await t.active(); return tab.url === url && !tab.loading && tab.title === `Body ${code}`; }, `body of ${code}`);
      assert.equal(await reason(g), null, `no error page for ${code}`);
      const page = g.pages().find((p) => p.url() === url);
      assert.match(await page.locator('h1').textContent(), new RegExp(`custom body ${code}`));
    }
    for (const code of [404, 500]) {
      const url = `${base}/status/${code}-empty`;
      await t.invoke('nav_go', { id: (await t.active()).id, input: url });
      await until(async () => { const tab = await t.active(); return tab.url === url && !tab.loading; }, `empty ${code}`);
      assert.equal(await reason(g), null, `no connection error for an empty ${code}`);
    }
    const history = await t.invoke('history_list', {});
    assert.ok(history.some((entry) => entry.url === `${base}/status/404`), 'a served error page is recorded');
    await t.invoke('nav_go', { id: (await t.active()).id, input: 'guppy://HISTORY' });
    await until(async () => { const tab = await t.active(); return tab.url === 'guppy://history' && !tab.loading; }, 'host of a guppy:// address is case-insensitive');
    assert.equal(await reason(g), null);
    const dead = `http://127.0.0.1:${await closedPort()}/gone`;
    await t.invoke('nav_go', { id: (await t.active()).id, input: dead });
    await until(async () => (await reason(g)) && /ERR_CONNECTION_REFUSED/.test(await reason(g)), 'refused port keeps its code');
  } finally {
    await g.close();
    srv.close();
  }
});

test('a second address typed during a slow load wins and the first is cancelled quietly', { timeout: 180000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  const base = `http://127.0.0.1:${srv.port}`;
  try {
    await until(async () => { const tab = (await t.list())[0]; return tab && tab.title === 'Home' && !tab.loading; }, 'initial tab');
    const id = (await t.active()).id;
    for (const gap of [500, 50]) {
      await t.invoke('nav_go', { id, input: `${base}/slow` });
      await until(async () => (await t.active()).loading, 'slow load started');
      await sleep(gap);
      await t.invoke('nav_go', { id, input: `${base}/fast${gap}` });
      await until(async () => { const tab = await t.active(); return tab.url === `${base}/fast${gap}` && !tab.loading && tab.title === `Page fast${gap}`; }, `second navigation wins (gap ${gap})`);
      assert.equal(await reason(g), null, 'the cancelled load opens no error page');
    }
    const omnibox = g.ui.locator('#omnibox');
    await omnibox.click();
    await omnibox.fill(`${base}/slow`);
    await omnibox.press('Enter');
    await until(async () => (await t.active()).loading, 'slow load from the omnibox');
    await omnibox.click();
    await omnibox.fill(`${base}/typed`);
    await omnibox.press('Enter');
    await until(async () => { const tab = await t.active(); return tab.url === `${base}/typed` && !tab.loading; }, 'omnibox second address wins');
  } finally {
    await g.close();
    srv.close();
  }
});

test('TLS to a plain HTTP port gives an SSL error, and an error page bookmark is named after its address', { timeout: 180000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await until(async () => { const tab = (await t.list())[0]; return tab && tab.title === 'Home' && !tab.loading; }, 'initial tab');
    const url = `https://127.0.0.1:${srv.port}/`;
    await t.invoke('nav_go', { id: (await t.active()).id, input: url });
    await until(async () => (await reason(g)) && !(await t.active()).loading, 'error page for TLS to a plain port');
    assert.doesNotMatch(await reason(g), /ERR_CONNECTION_REFUSED/);
    assert.match(await reason(g), /ERR_SSL_PROTOCOL_ERROR/);
    assert.equal(await t.invoke('bookmarks_toggle', {}), true);
    const entry = (await t.invoke('bookmarks_list', {})).find((b) => b.url === url);
    assert.equal(entry && entry.title, url);
  } finally {
    await g.close();
    srv.close();
  }
});

function serveRedirects() {
  const server = http.createServer((request, response) => {
    const target = { '/to-guppy': 'guppy://history', '/to-local': 'http://guppy.localhost/history', '/to-file': 'file:///C:/Windows/win.ini' }[request.url];
    if (target) {
      response.writeHead(302, { location: target });
      return response.end();
    }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>Page ${request.url.slice(1)}</title><body>Page ${request.url.slice(1)}</body>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, close: () => server.close() })));
}

test('a reload keeps the title of the page, in the tab and in a bookmark', { timeout: 180000 }, async () => {
  const srv = await serveRedirects();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  const url = `http://127.0.0.1:${srv.port}/p`;
  try {
    await until(async () => { const tab = (await t.list())[0]; return tab && tab.title === 'Home' && !tab.loading; }, 'initial tab');
    const id = (await t.active()).id;
    await t.invoke('nav_go', { id, input: url });
    await until(async () => { const tab = await t.active(); return tab.url === url && !tab.loading && tab.title === 'Page p'; }, 'page loaded');
    const reloads = {
      F5: () => t.invoke('test_shortcut', { chord: 'f5' }),
      'Ctrl+R': () => t.invoke('test_shortcut', { chord: 'ctrl+r' }),
      Enter: () => t.invoke('nav_go', { id, input: url }),
    };
    for (const [name, reload] of Object.entries(reloads)) {
      await reload();
      for (let i = 0; i < 15; i += 1) {
        assert.equal((await t.active()).title, 'Page p', `title kept during ${name}`);
        await sleep(100);
      }
      await until(async () => !(await t.active()).loading, `${name} finished`);
      assert.equal((await t.active()).title, 'Page p', `title kept after ${name}`);
    }
    assert.equal(await t.invoke('bookmarks_toggle', {}), true);
    assert.equal((await t.invoke('bookmarks_list', {})).find((b) => b.url === url).title, 'Page p');
  } finally {
    await g.close();
    srv.close();
  }
});

test('a visitedAt that is not a date never shows Invalid Date in the history', { timeout: 180000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-visited-'));
  const now = Date.now();
  fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify([
    { id: 'a', title: 'Text date', url: 'https://text.test/', visitedAt: 'x' },
    { id: 'b', title: 'Huge date', url: 'https://huge.test/', visitedAt: 1e300 },
    { id: 'c', title: 'Fine date', url: 'https://fine.test/', visitedAt: now },
  ]));
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  const t = api(g);
  try {
    await until(async () => { const tab = (await t.list())[0]; return tab && tab.title === 'Home' && !tab.loading; }, 'initial tab');
    await t.invoke('nav_go', { id: (await t.active()).id, input: 'guppy://history' });
    await until(async () => (await t.active()).title === 'History' && !(await t.active()).loading, 'history page');
    const page = await g.page('guppy.localhost/history');
    await until(async () => (await page.evaluate('document.querySelectorAll(".hist").length')) >= 1, 'entries listed');
    const text = await page.evaluate('document.body.innerText');
    assert.doesNotMatch(text, /Invalid Date/);
    assert.match(text, /Fine date/);
  } finally {
    await g.close();
  }
});

test('a redirect to guppy://, guppy.localhost or file: leaves the tab on its page', { timeout: 180000 }, async () => {
  const srv = await serveRedirects();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  const base = `http://127.0.0.1:${srv.port}`;
  try {
    await until(async () => { const tab = (await t.list())[0]; return tab && tab.title === 'Home' && !tab.loading; }, 'initial tab');
    const id = (await t.active()).id;
    await t.invoke('nav_go', { id, input: `${base}/start` });
    await until(async () => { const tab = await t.active(); return tab.url === `${base}/start` && !tab.loading && tab.title === 'Page start'; }, 'start page');
    for (const route of ['/to-guppy', '/to-local', '/to-file']) {
      await t.invoke('nav_go', { id, input: base + route });
      await until(async () => { const tab = await t.active(); return tab.url === base + route || tab.url === `${base}/start`; }, `${route} started`);
      await sleep(2500);
      const tab = await t.active();
      assert.equal(tab.loading, false, `${route} stopped loading`);
      assert.equal(await reason(g), null, `${route}: no error page`);
      assert.equal(g.pages().filter((p) => p.url().startsWith('file:')).length, 0, `${route}: no file page`);
      assert.equal(tab.title, 'Page start', `${route}: title of the previous page`);
      assert.equal(tab.url, `${base}/start`, `${route}: address of the previous page`);
    }
  } finally {
    await g.close();
    srv.close();
  }
});
