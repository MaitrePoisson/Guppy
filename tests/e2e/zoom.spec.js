// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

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

const serve = () => new Promise((resolve) => {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<title>Page ${request.url.slice(1)}</title><body style="height:5000px">${request.url}</body>`);
  });
  server.listen(0, () => resolve(server));
});

const api = (g) => {
  const list = () => g.ui.evaluate(() => window.guppy.tabs.list());
  return {
    list,
    invoke: (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args }),
    tab: async (id) => (await list()).find((t) => t.id === id),
    create: (url) => g.ui.evaluate((u) => window.guppy.tabs.create(u), url),
    go: (id, url) => g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, url]),
    activate: (id) => g.ui.evaluate((i) => window.guppy.tabs.activate(i), id),
  };
};

const ratioOf = async (page) => Math.round((await page.evaluate(() => window.devicePixelRatio)) * 1000) / 1000;
const zoomFile = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'zoom.json'), 'utf8')); } catch { return null; } };

test('zoom is per host: shared by tabs and windows, bounded, reset removes the entry, other hosts untouched', { timeout: 300000 }, async () => {
  const srv = await serve();
  const port = srv.address().port;
  const same = (name) => `http://127.0.0.1:${port}/${name}`;
  const other = (name) => `http://localhost:${port}/${name}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-zoom-'));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const a = await t.create(same('a'));
    await until(async () => (await t.tab(a))?.title === 'Page a' && !(await t.tab(a)).loading, 'page a');
    const pageA = await g.page(same('a'));
    const base = await ratioOf(pageA);
    const b = await t.create(same('b'));
    await until(async () => (await t.tab(b))?.title === 'Page b' && !(await t.tab(b)).loading, 'page b');
    const pageB = await g.page(same('b'));
    const c = await t.create(other('c'));
    await until(async () => (await t.tab(c))?.title === 'Page c' && !(await t.tab(c)).loading, 'page c');
    const pageC = await g.page(other('c'));

    await t.activate(b);
    assert.deepEqual([await t.invoke('nav_zoom', { dir: 1 }), await t.invoke('nav_zoom', { dir: 1 })], [1.1, 1.2]);
    await until(async () => Math.abs((await ratioOf(pageA)) / base - 1.2) < 0.01, 'the other tab of the host follows');
    await until(async () => Math.abs((await ratioOf(pageB)) / base - 1.2) < 0.01, 'the active tab is zoomed');
    assert.ok(Math.abs((await ratioOf(pageC)) / base - 1) < 0.01, 'another host is untouched');
    await until(() => zoomFile(dir)?.['127.0.0.1'] === 120, 'level written to zoom.json');

    await t.go(b, other('d'));
    await until(async () => (await t.tab(b))?.title === 'Page d' && !(await t.tab(b)).loading, 'moved to localhost');
    const pageD = await g.page(other('d'));
    await until(async () => Math.abs((await ratioOf(pageD)) / base - 1) < 0.01, 'localhost starts at 100%');
    await t.go(b, same('b'));
    await until(async () => (await t.tab(b))?.title === 'Page b' && !(await t.tab(b)).loading, 'back on 127.0.0.1');
    const backB = await g.page(same('b'));
    await until(async () => Math.abs((await ratioOf(backB)) / base - 1.2) < 0.01, 'remembered level restored');

    for (let n = 0; n < 40; n++) await t.invoke('nav_zoom', { dir: -1 });
    assert.equal(await t.invoke('nav_zoom', { dir: -1 }), 0.3);
    for (let n = 0; n < 60; n++) await t.invoke('nav_zoom', { dir: 1 });
    assert.equal(await t.invoke('nav_zoom', { dir: 1 }), 5);
    assert.equal(await t.invoke('nav_zoom', { dir: 0 }), 1);
    await until(() => zoomFile(dir) && !('127.0.0.1' in zoomFile(dir)), 'Ctrl 0 removes the entry');
    await until(async () => Math.abs((await ratioOf(pageA)) / base - 1) < 0.01, 'the other tab is back at 100%');

    await t.invoke('nav_zoom', { dir: 1 });
    await g.ui.evaluate(([id, x, y]) => window.guppy.tabs.detach(id, x, y), [a, 200, 150]);
    await until(async () => !(await t.list()).some((tab) => tab.id === a), 'tab a left the main window');
    await t.activate(b);
    await t.invoke('nav_zoom', { dir: 1 });
    await until(async () => Math.abs((await ratioOf(await g.page(same('a')))) / base - 1.2) < 0.01, 'a tab of another window follows');

    const settings = await t.create('guppy://settings');
    await until(async () => (await t.tab(settings))?.url === 'guppy://settings' && !(await t.tab(settings)).loading, 'settings page');
    assert.equal(await t.invoke('nav_zoom', { dir: 1 }), 1.1);
    const pageS = await g.page('guppy.localhost/settings');
    await until(async () => (await ratioOf(pageS)) / base > 1.05, 'guppy:// page zoomed for the session');
    assert.ok(!Object.keys(zoomFile(dir) || {}).some((host) => host.includes('settings')), 'guppy:// page not persisted');
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a sleeping tab is skipped by the host update and gets the level on waking', { timeout: 180000 }, async () => {
  const srv = await serve();
  const port = srv.address().port;
  const same = (name) => `http://127.0.0.1:${port}/${name}`;
  const g = await launchApp({ language: 'en', env: { GUPPY_DISCARD_MS: '1500' } });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const a = await t.create(same('a'));
    await until(async () => (await t.tab(a))?.title === 'Page a' && !(await t.tab(a)).loading, 'page a');
    const base = await ratioOf(await g.page(same('a')));
    const b = await t.create(`http://localhost:${port}/b`);
    await until(async () => (await t.tab(a))?.discarded === true, 'tab a asleep');
    const c = await t.create(same('c'));
    await until(async () => (await t.tab(c))?.title === 'Page c' && !(await t.tab(c)).loading, 'page c');
    assert.deepEqual([await t.invoke('nav_zoom', { dir: 1 }), await t.invoke('nav_zoom', { dir: 1 })], [1.1, 1.2]);
    assert.equal((await t.tab(a)).discarded, true, 'still asleep after the zoom');
    await t.activate(a);
    await until(async () => { const tab = await t.tab(a); return tab && !tab.discarded && !tab.loading && tab.title === 'Page a'; }, 'tab a awake');
    await until(async () => Math.abs((await ratioOf(await g.page(same('a')))) / base - 1.2) < 0.01, 'woken tab has the host level');
    assert.ok(b);
  } finally {
    await g.close();
    srv.close();
  }
});

test('Ctrl + wheel zooms one of our steps per notch, without Ctrl the page scrolls, and a burst keeps the interface responsive', { timeout: 240000 }, async () => {
  const srv = await serve();
  const port = srv.address().port;
  const site = `http://127.0.0.1:${port}/a`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-zoom-'));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const a = await t.create(site);
    await until(async () => (await t.tab(a))?.title === 'Page a' && !(await t.tab(a)).loading, 'page a');
    const page = await g.page(site);
    const base = await ratioOf(page);
    await page.mouse.move(100, 100);
    const notches = async (count, deltaY) => {
      await page.keyboard.down('Control');
      for (let n = 0; n < count; n++) await page.mouse.wheel(0, deltaY);
      await page.keyboard.up('Control');
    };

    await notches(5, -100);
    await until(() => zoomFile(dir)?.['127.0.0.1'] === 150, 'five notches up = 150%');
    await until(async () => Math.abs((await ratioOf(page)) / base - 1.5) < 0.01, 'devicePixelRatio follows our steps');
    assert.equal(await page.evaluate(() => window.scrollY), 0, 'the page did not scroll');
    await notches(5, 100);
    await until(() => zoomFile(dir) && !('127.0.0.1' in zoomFile(dir)), 'five notches down = back to 100%');
    await until(async () => Math.abs((await ratioOf(page)) / base - 1) < 0.01, 'ratio back to 100%');

    await page.mouse.wheel(0, 400);
    await until(async () => (await page.evaluate(() => window.scrollY)) > 0, 'a wheel without Ctrl scrolls');
    assert.ok(Math.abs((await ratioOf(page)) / base - 1) < 0.01, 'no zoom without Ctrl');

    for (const payload of ['x', '{"guppyZoom":5}', '{"guppyZoom":1,"tab":1}', '[1]']) await page.evaluate((p) => window.guppyZoom(p), payload);
    await sleep(500);
    assert.equal(zoomFile(dir) && '127.0.0.1' in zoomFile(dir), false, 'invalid page messages are ignored');

    await notches(30, -100);
    const started = Date.now();
    await t.list();
    assert.ok(Date.now() - started < 3000, 'the interface answers during a burst');
    await until(() => zoomFile(dir)?.['127.0.0.1'] === 400, 'thirty notches up = 400%');
    await until(async () => Math.abs((await ratioOf(page)) / base - 4) < 0.02, 'ratio at 400%');
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Ctrl + wheel works in a popup, a second window, a cross-host iframe and a guppy:// page, and does nothing on the interface bar', { timeout: 300000 }, async () => {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    const name = request.url.slice(1);
    const body = name === 'host'
      ? `<title>Page host</title><body style="margin:0"><iframe src="http://localhost:${server.address().port}/inner" style="width:100%;height:400px;border:0"></iframe>`
      : `<title>Page ${name}</title><body style="height:5000px">${name}`;
    response.end(body);
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const same = (name) => `http://127.0.0.1:${port}/${name}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-zoom-'));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const t = api(g);
  const loaded = (id, title) => until(async () => (await t.tab(id))?.title === title && !(await t.tab(id)).loading, `page ${title}`);
  const level = () => zoomFile(dir)?.['127.0.0.1'] ?? 100;
  const wheel = async (page, count, deltaY, at = [100, 100]) => {
    await page.mouse.move(...at);
    await page.keyboard.down('Control');
    for (let n = 0; n < count; n++) await page.mouse.wheel(0, deltaY);
    await page.keyboard.up('Control');
  };
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const a = await t.create(same('a'));
    await loaded(a, 'Page a');
    const pageA = await g.page(same('a'));
    const base = await ratioOf(pageA);
    await wheel(pageA, 2, -100);
    await until(() => level() === 120, 'tab: two notches = 120%');

    const before = (await t.list()).map((tab) => tab.id);
    await pageA.evaluate((u) => { window.open(u); }, same('pop'));
    const pop = await until(async () => (await t.list()).find((tab) => !before.includes(tab.id))?.id, 'popup tab');
    await loaded(pop, 'Page pop');
    const pagePop = await g.page(same('pop'));
    await until(async () => Math.abs((await ratioOf(pagePop)) / base - 1.2) < 0.01, 'the popup opens at the host level');
    await wheel(pagePop, 1, 100);
    await until(() => level() === 110, 'popup: one notch down = 110%');
    await until(async () => Math.abs((await ratioOf(pageA)) / base - 1.1) < 0.01, 'the opener follows the popup');

    await g.ui.evaluate(([id, x, y]) => window.guppy.tabs.detach(id, x, y), [a, 200, 150]);
    await until(async () => !(await t.list()).some((tab) => tab.id === a), 'tab a moved to a second window');
    const moved = await g.page(same('a'));
    await wheel(moved, 1, -100);
    await until(() => level() === 120, 'second window: one notch up = 120%');

    const host = await t.create(same('host'));
    await loaded(host, 'Page host');
    const frame = await g.page(same('host'));
    await until(async () => (await frame.frames()).length > 1 || frame.mainFrame().childFrames().length > 0, 'iframe attached');
    await wheel(frame, 1, -100, [200, 200]);
    await until(() => level() === 130, 'iframe of another host: the top host level changes');
    assert.equal('localhost' in (zoomFile(dir) || {}), false, 'the iframe host has no level of its own');

    const home = await t.create('guppy://home');
    await until(async () => (await t.tab(home))?.title === 'Home' && !(await t.tab(home)).loading, 'home page');
    const pageHome = await g.page('guppy.localhost/home');
    const homeBase = await ratioOf(pageHome);
    await wheel(pageHome, 2, -100);
    await until(async () => Math.abs((await ratioOf(pageHome)) / homeBase - 1.2) < 0.01, 'guppy://home: session zoom 120%');
    assert.equal(level(), 130, 'the web host level is untouched');
    assert.equal(Object.keys(zoomFile(dir) || {}).some((key) => key.includes('home')), false, 'guppy://home not persisted');

    const bar = await ratioOf(g.ui);
    const tabsBefore = (await t.list()).length;
    await wheel(g.ui, 3, -100, [300, 20]);
    await sleep(500);
    assert.equal(level(), 130, 'the bar wheel changed no site level');
    assert.equal(Math.round((await ratioOf(await g.page(same('a')))) / base * 10), 13, 'the tab zoom is unchanged');
    assert.equal(Math.round((await ratioOf(pageHome)) / homeBase * 10), 12, 'the session zoom of the active tab is unchanged');
    assert.equal((await t.list()).length, tabsBefore, 'the interface still answers');
    assert.ok(bar > 0);

    await t.activate(host);
    assert.equal(await t.invoke('nav_zoom', { dir: 0 }), 1);
    await until(() => zoomFile(dir) && !('127.0.0.1' in zoomFile(dir)), 'Ctrl 0 removes the level');
    assert.equal(await t.invoke('nav_zoom', { dir: 1 }), 1.1);
    await wheel(await g.page(same('a')), 1, -100);
    await until(() => level() === 120, 'Ctrl + after the wheel stays coherent');
  } finally {
    await g.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
