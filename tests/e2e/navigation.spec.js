// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { launchApp, ROOT } = require('../helpers/launch');

const fx = (name) => pathToFileURL(path.join(ROOT, 'tests', 'fixtures', name)).href;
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
  let hits = 0;
  const sockets = new Set();
  const page = (title) => `<!doctype html><title>${title}</title><body>${title}</body>`;
  const server = http.createServer((request, response) => {
    if (request.url === '/slow') return;
    if (request.url === '/redirect') return response.writeHead(302, { location: 'file:///C:/Windows/win.ini' }).end();
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(page(request.url === '/ok' ? `OK ${++hits}` : request.url === '/home' ? 'Home HTTP' : `Page ${request.url.slice(1)}`));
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
  return {
    list,
    invoke,
    active: async () => (await list()).find((t) => t.active),
    tab: async (id) => (await list()).find((t) => t.id === id),
    create: (url) => g.ui.evaluate((u) => window.guppy.tabs.create(u), url),
    history: () => invoke('history_list', {}),
  };
};

test('navigation from the address bar: scheme-less input, back, forward, reload, stop, home', { timeout: 180000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    const omnibox = g.ui.locator('#omnibox');
    const disabled = (id) => g.ui.locator('#' + id).isDisabled();
    const goto = async (text) => { await omnibox.click(); await omnibox.fill(text); await omnibox.press('Enter'); };
    const at = (url, title) => until(async () => { const tab = await t.active(); return tab.url === url && !tab.loading && (!title || tab.title === title); }, 'tab on ' + url);
    const base = `http://localhost:${srv.port}`;

    await until(async () => (await t.list()).length === 1 && !(await t.active()).loading, 'initial tab');
    await t.create(fx('page-a.html'));
    await at(fx('page-a.html'), 'Page A');
    await until(async () => (await omnibox.inputValue()) === fx('page-a.html'), 'omnibox = tab URL');
    assert.equal(await disabled('back'), true);
    assert.equal(await disabled('forward'), true);

    await goto(fx('page-b.html'));
    await at(fx('page-b.html'), 'Page B');
    await until(async () => !(await disabled('back')), 'back enabled');
    assert.equal(await disabled('forward'), true);

    await goto(`localhost:${srv.port}/ok`);
    await at(`${base}/ok`, 'OK 1');

    await g.ui.click('#back');
    await at(fx('page-b.html'), 'Page B');
    await until(async () => !(await disabled('forward')), 'forward enabled');
    await g.ui.click('#forward');
    await at(`${base}/ok`, 'OK 1');

    await g.ui.click('#reload');
    await at(`${base}/ok`, 'OK 2');

    const dead = `http://127.0.0.1:${await closedPort()}/gone`;
    await goto(dead);
    await until(async () => (await t.active()).title === dead && !(await t.active()).loading, 'error page for a closed port');
    assert.equal((await t.active()).url, dead);
    await g.ui.click('#back');
    await at(`${base}/ok`);
    await g.ui.click('#forward');
    await until(async () => (await t.active()).title === dead && !(await t.active()).loading, 'forward returns to the error page');
    await g.ui.click('#back');
    await at(`${base}/ok`);

    await goto(`${base}/slow`);
    await until(async () => (await g.ui.locator('#reload').getAttribute('data-mode')) === 'stop', 'reload becomes stop');
    await g.ui.click('#reload');
    await until(async () => !(await t.active()).loading, 'load stopped');
    await until(async () => (await g.ui.locator('#reload').getAttribute('data-mode')) === 'reload', 'stop becomes reload');
    assert.equal((await t.active()).url, `${base}/ok`, 'the previous page stays displayed');
    await until(async () => (await omnibox.inputValue()) === `${base}/ok`, 'omnibox restored after stop');

    await g.ui.evaluate((u) => window.guppy.settings.set({ homepage: u }), `${base}/home`);
    await g.ui.click('#home');
    await at(`${base}/home`, 'Home HTTP');

    await goto('hello brave world');
    await until(async () => (await t.active()).url.startsWith('https://duckduckgo.com/?q=hello'), 'free text becomes a search');

    const unknown = await t.invoke('nav_action', { id: (await t.active()).id, name: 'bogus' }).then(() => null, (e) => String(e));
    assert.match(unknown, /Unknown action: bogus/);
    for (const name of ['reloadHard', 'devtools']) {
      assert.match(await t.invoke('nav_action', { id: (await t.active()).id, name }).then(() => 'accepted', (e) => String(e)), /Unknown action/);
    }
    assert.match(await t.invoke('nav_action', { id: 999, name: 'back' }).then(() => 'accepted', (e) => String(e)), /Unknown tab: 999/);
  } finally {
    await g.close();
    srv.close();
  }
});

test('history, bookmarks, zoom, closed tabs and DevTools', { timeout: 240000 }, async () => {
  const srv = await serve();
  const base = `http://127.0.0.1:${srv.port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-nav-'));
  fs.writeFileSync(path.join(dir, 'bookmarks.json'), JSON.stringify([{ id: 'b1', type: 'bookmark', title: 'Starred', url: `${base}/starred`, parentId: null, addedAt: 1 }]));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const a = await t.create(`${base}/starred`);
    await until(async () => { const tab = await t.tab(a); return tab.title === 'Page starred' && !tab.loading; }, 'starred page');
    assert.equal((await t.tab(a)).bookmarked, true);
    await t.invoke('bookmarks_remove', { id: 'b1' });
    await until(async () => (await t.tab(a)).bookmarked === false, 'bookmarked recomputed after removal');

    const page = await g.page(`${base}/starred`);
    await page.evaluate(() => history.pushState({}, '', '/pushed'));
    await until(async () => (await t.history()).some((h) => h.url === `${base}/pushed`), 'in-page navigation recorded');
    const failed = await t.create('http://127.0.0.1:1/never-recorded');
    await until(async () => (await t.tab(failed)).url === 'http://127.0.0.1:1/never-recorded' && !(await t.tab(failed)).loading, 'failed load');
    await sleep(500);
    await t.invoke('tabs_close', { id: failed });
    await t.invoke('tabs_activate', { id: a });
    const entries = await t.history();
    const starred = entries.find((h) => h.url === `${base}/starred`);
    assert.equal(starred.title, 'Page starred');
    assert.ok(!entries.some((h) => h.url.startsWith('guppy:') || h.url.includes('never-recorded')), 'no internal page or failed load in history');

    const baseline = await page.evaluate(() => window.devicePixelRatio);
    const id = a;
    const zooms = [];
    for (const dir of [1, 1, 1]) zooms.push(await t.invoke('nav_zoom', { dir }));
    assert.deepEqual(zooms, [1.1, 1.2, 1.3]);
    await until(async () => Math.abs((await page.evaluate(() => window.devicePixelRatio)) / baseline - 1.3) < 0.01, 'page zoomed to 1.3');
    await t.invoke('nav_go', { id, input: `${base}/other` });
    await until(async () => (await t.tab(id)).title === 'Page other' && !(await t.tab(id)).loading, 'navigated');
    const after = await g.page(`${base}/other`);
    await until(async () => Math.abs((await after.evaluate(() => window.devicePixelRatio)) / baseline - 1.3) < 0.01, 'zoom kept across navigation');
    assert.equal(await t.invoke('nav_zoom', { dir: 0 }), 1);
    for (let n = 0; n < 30; n++) await t.invoke('nav_zoom', { dir: -1 });
    assert.equal(await t.invoke('nav_zoom', { dir: -1 }), 0.3);
    for (let n = 0; n < 60; n++) await t.invoke('nav_zoom', { dir: 1 });
    assert.equal(await t.invoke('nav_zoom', { dir: 1 }), 5);
    await t.invoke('nav_zoom', { dir: 0 });
    const second = await t.create(`${base}/second`);
    assert.equal(await t.invoke('nav_zoom', { dir: 1 }), 1.1);
    await t.invoke('tabs_activate', { id });
    await until(async () => Math.abs((await after.evaluate(() => window.devicePixelRatio)) / baseline - 1.1) < 0.01, 'other tab of the same host follows the zoom');
    await t.invoke('tabs_close', { id: second });

    const closedUrls = [];
    for (let n = 0; n < 22; n++) closedUrls.push(`${base}/c${n}`);
    for (const url of closedUrls) {
      const tabId = await t.create(url);
      await t.invoke('tabs_close', { id: tabId });
    }
    const reopened = [];
    for (let n = 0; n < 3; n++) reopened.push((await t.tab(await t.invoke('tabs_reopen')))?.url);
    assert.deepEqual(reopened, [`${base}/c21`, `${base}/c20`, `${base}/c19`]);
    let count = 3;
    while (await t.invoke('tabs_reopen')) count += 1;
    assert.equal(count, 20, 'stack capped at 20');

    await t.invoke('test_nav', { id: (await t.active()).id, name: 'devtools' });
    await until(async () => (await (await fetch(`http://127.0.0.1:${g.port}/json/list`)).json()).some((x) => x.url.startsWith('devtools:')), 'DevTools window opened');
    await t.invoke('nav_go', { id: (await t.active()).id, input: `${base}/ok` });
    await t.invoke('nav_action', { id: (await t.active()).id, name: 'reload' });
    await t.invoke('test_nav', { id: (await t.active()).id, name: 'reloadHard' });
    await until(async () => (await t.active()).title === 'OK 2' || (await t.active()).title === 'OK 3', 'reload and hard reload hit the server');
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('security: blocked schemes, external links and redirects never navigate', { timeout: 180000 }, async () => {
  const srv = await serve();
  const base = `http://127.0.0.1:${srv.port}`;
  const hook = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-nav-ext-')), 'opened.txt');
  const g = await launchApp({ language: 'en', env: { GUPPY_E2E_EXTERNAL_FILE: hook } });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const id = await t.create(`${base}/ok`);
    await until(async () => { const tab = await t.tab(id); return tab.title === 'OK 1' && !tab.loading; }, 'page loaded');
    const page = await g.page(`${base}/ok`);

    for (const target of ['file:///C:/Windows/win.ini', 'guppy://settings', 'mailto:someone@example.org', 'tel:+33123456789', 'ms-settings:network', 'data:text/html,<b>x</b>']) {
      await page.evaluate((u) => { location.href = u; }, target);
      await sleep(700);
      const tab = await t.tab(id);
      assert.equal(tab.url, `${base}/ok`, `${target} must not navigate`);
      assert.equal(tab.loading, false);
    }
    assert.equal((await t.list()).length, 2, 'no new tab opened by the blocked links');
    assert.deepEqual(fs.readFileSync(hook, 'utf8').split(/\r?\n/).filter(Boolean), ['mailto:someone@example.org', 'tel:+33123456789'], 'only mailto and tel reach the system');

    await t.invoke('nav_go', { id, input: `${base}/redirect` });
    await sleep(1500);
    const redirected = await t.tab(id);
    assert.ok(!redirected.url.startsWith('file:'), `redirect to file: refused (${redirected.url})`);

    await t.invoke('nav_go', { id, input: 'guppy://settings' });
    await until(async () => (await t.tab(id)).url === 'guppy://settings', 'the user may type a guppy:// address');
    await t.invoke('nav_go', { id, input: fx('page-a.html') });
    await until(async () => (await t.tab(id)).url === fx('page-a.html'), 'the user may open a local file');
    await t.invoke('nav_go', { id, input: 'javascript:alert(1)' });
    await sleep(800);
    assert.ok(!(await t.tab(id)).url.startsWith('javascript:'), 'javascript: becomes a search');
  } finally {
    await g.close();
    srv.close();
  }
});
