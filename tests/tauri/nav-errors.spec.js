const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { launchApp } = require('../helpers/tauri-launch');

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
    const dead = `http://127.0.0.1:${srv.port + 1}/gone`;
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
