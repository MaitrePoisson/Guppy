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
    const pageHome = await until(() => g.pages().filter((p) => p.url().includes('guppy.localhost/home')).at(-1), 'the new home page');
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

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('levels survive a restart with the same profile, each host keeps its own, Ctrl 0 forgets, and a quit right after a zoom keeps it', { timeout: 420000 }, async () => {
  const srv = await serve();
  const port = srv.address().port;
  const same = (name) => `http://127.0.0.1:${port}/${name}`;
  const other = (name) => `http://localhost:${port}/${name}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-zoom-'));
  let base;
  const open = async (urls) => {
    const g = await launchApp({ language: 'en', userDataDir: dir });
    const t = api(g);
    await until(async () => (await t.list()).length >= 1, 'initial tab');
    const ids = [];
    for (const [name, url] of Object.entries(urls)) {
      const id = await t.create(url);
      await until(async () => (await t.tab(id))?.title === 'Page ' + name && !(await t.tab(id)).loading, 'page ' + name);
      ids.push(id);
    }
    return { g, t, ids };
  };
  const ratio = async (g, url) => (await ratioOf(await g.page(url))) / base;
  const near = async (g, url, want, label) => until(async () => Math.abs((await ratio(g, url)) - want) < 0.01, label);
  try {
    let run = await open({ a: same('a'), b: other('b') });
    base = await ratioOf(await run.g.page(other('b')));
    await run.t.activate(run.ids[0]);
    for (let n = 0; n < 5; n++) await run.t.invoke('nav_zoom', { dir: 1 });
    await near(run.g, same('a'), 1.5, '127.0.0.1 at 150%');
    assert.ok(Math.abs((await ratio(run.g, other('b'))) - 1) < 0.01, 'localhost stays at 100%');
    const second = await run.t.create(same('a2'));
    await until(async () => (await t_title(run.t, second)) === 'Page a2', 'second tab of the host');
    await near(run.g, same('a2'), 1.5, 'two tabs of the same host share the level');
    await run.g.close();

    run = await open({ a: same('a'), b: other('b') });
    await near(run.g, same('a'), 1.5, '127.0.0.1 reopens at 150%');
    assert.ok(Math.abs((await ratio(run.g, other('b'))) - 1) < 0.01, 'localhost reopens at 100%');
    await run.t.activate(run.ids[1]);
    for (let n = 0; n < 2; n++) await run.t.invoke('nav_zoom', { dir: -1 });
    await near(run.g, other('b'), 0.8, 'localhost at 80%');
    await run.t.activate(run.ids[0]);
    await near(run.g, same('a'), 1.5, 'switching tabs keeps each host level');
    await run.t.activate(run.ids[1]);
    await near(run.g, other('b'), 0.8, 'and the other one too');
    await run.g.close();

    run = await open({ a: same('a'), b: other('b') });
    await near(run.g, same('a'), 1.5, '150% after a second restart');
    await near(run.g, other('b'), 0.8, '80% after a second restart');
    await run.t.activate(run.ids[0]);
    await run.t.invoke('nav_zoom', { dir: 0 });
    await run.g.close();
    assert.equal(zoomFile(dir)?.['127.0.0.1'], undefined, 'Ctrl 0 left no entry for the host');
    assert.equal(zoomFile(dir)?.localhost, 80);

    run = await open({ a: same('a'), b: other('b') });
    await near(run.g, same('a'), 1, 'Ctrl 0 then restart = 100%');
    await near(run.g, other('b'), 0.8, 'the other host is still 80%');
    await run.g.close();
  } finally {
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const t_title = async (t, id) => (await t.tab(id))?.loading ? null : (await t.tab(id))?.title;

test('closing the last window right after a zoom keeps the level', { timeout: 240000 }, async () => {
  const srv = await serve();
  const port = srv.address().port;
  const site = `http://127.0.0.1:${port}/a`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-zoom-'));
  let g = await launchApp({ language: 'en', userDataDir: dir });
  try {
    const t = api(g);
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const id = await t.create(site);
    await until(async () => (await t.tab(id))?.title === 'Page a' && !(await t.tab(id)).loading, 'page a');
    await t.invoke('nav_zoom', { dir: 1 });
    await t.invoke('nav_zoom', { dir: 1 });
    await t.invoke('test_window', { action: 'close', window: 'main' }).catch(() => {});
    await until(() => !alive(g.pid), 'the application quits with its last window', 20000);
    assert.equal(zoomFile(dir)?.['127.0.0.1'], 120, 'level flushed on window close');
    await g.close();

    g = await launchApp({ language: 'en', userDataDir: dir });
    const t2 = api(g);
    await until(async () => (await t2.list()).length >= 1, 'initial tab');
    const again = await t2.create(site);
    await until(async () => (await t2.tab(again))?.title === 'Page a' && !(await t2.tab(again)).loading, 'page a again');
    const other = await t2.create(`http://localhost:${port}/b`);
    await until(async () => (await t2.tab(other))?.title === 'Page b' && !(await t2.tab(other)).loading, 'page b');
    const base = await ratioOf(await g.page(`localhost:${port}/b`));
    await until(async () => Math.abs((await ratioOf(await g.page(site))) / base - 1.2) < 0.01, 'level back at 120%');
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a damaged zoom.json never stops the application: garbage, array, out-of-bounds values', { timeout: 420000 }, async () => {
  const srv = await serve();
  const port = srv.address().port;
  const same = `http://127.0.0.1:${port}/a`;
  const other = `http://localhost:${port}/b`;
  const cases = [
    ['not json {{{', { a: 1, b: 1 }],
    ['[1,2,3]', { a: 1, b: 1 }],
    ['{"127.0.0.1": 99999, "localhost": 1, "bad host!": 150, "example.org": "big"}', { a: 5, b: 0.3 }],
  ];
  for (const [content, want] of cases) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-zoom-'));
    fs.writeFileSync(path.join(dir, 'zoom.json'), content);
    const g = await launchApp({ language: 'en', userDataDir: dir });
    const t = api(g);
    try {
      await until(async () => (await t.list()).length >= 1, 'initial tab');
      const a = await t.create(same);
      const b = await t.create(other);
      await until(async () => (await t.tab(a))?.title === 'Page a' && !(await t.tab(a)).loading, 'page a');
      await until(async () => (await t.tab(b))?.title === 'Page b' && !(await t.tab(b)).loading, 'page b');
      const [ra, rb] = [await ratioOf(await g.page(same)), await ratioOf(await g.page(other))];
      const base = want.b === 1 ? rb : rb / want.b;
      assert.ok(Math.abs(ra / base - want.a) < 0.02, `${content}: 127.0.0.1 at ${want.a}`);
      assert.ok(Math.abs(rb / base - want.b) < 0.02, `${content}: localhost at ${want.b}`);
      await t.activate(a);
      assert.equal(typeof (await t.invoke('nav_zoom', { dir: 0 })), 'number', 'zoom still answers');
    } finally {
      await g.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  srv.close();
});

test('sixty fast steps in both directions raise no console error and leave a coherent level', { timeout: 240000 }, async () => {
  const srv = await serve();
  const port = srv.address().port;
  const site = `http://127.0.0.1:${port}/a`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-zoom-'));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const t = api(g);
  const errors = [];
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const id = await t.create(site);
    await until(async () => (await t.tab(id))?.title === 'Page a' && !(await t.tab(id)).loading, 'page a');
    const page = await g.page(site);
    const base = await ratioOf(page);
    for (const p of [g.ui, page]) {
      p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      p.on('pageerror', (e) => errors.push(String(e)));
    }
    await Promise.all(Array.from({ length: 60 }, (_, n) => t.invoke('nav_zoom', { dir: n % 3 === 2 ? -1 : 1 })));
    const level = await t.invoke('nav_zoom', { dir: 1 });
    assert.ok(level >= 0.3 && level <= 5, 'level within bounds');
    await until(async () => Math.abs((await ratioOf(page)) / base - level) < 0.02, 'the page shows the final level');
    await until(() => zoomFile(dir)?.['127.0.0.1'] === Math.round(level * 100), 'the file holds the final level');
    assert.deepEqual(errors, [], 'no console error');
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
