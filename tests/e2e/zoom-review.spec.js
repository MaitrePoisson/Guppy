// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, execSync } = require('child_process');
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

const serve = (handler) => new Promise((resolve) => {
  const server = http.createServer((request, response) => {
    if (handler && handler(request, response, server)) return;
    response.setHeader('content-type', 'text/html');
    response.end(`<title>Page ${request.url.slice(1)}</title><body style="height:5000px">${request.url}</body>`);
  });
  server.on('error', () => server.listen(0, '127.0.0.1', () => resolve(server)));
  server.listen(0, '::', () => resolve(server));
});

const api = (g) => {
  const list = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const tab = async (id) => (await list()).find((t) => t.id === id);
  return {
    list,
    tab,
    invoke: (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args }),
    create: (url) => g.ui.evaluate((u) => window.guppy.tabs.create(u), url),
    close: (id) => g.ui.evaluate((i) => window.guppy.tabs.close(i), id),
    activate: (id) => g.ui.evaluate((i) => window.guppy.tabs.activate(i), id),
    go: (id, url) => g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, url]),
    open: async (url, name) => {
      const id = await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
      await until(async () => { const t = await tab(id); return t && !t.loading && !t.discarded && t.title === 'Page ' + name; }, 'page ' + name);
      return id;
    },
  };
};

const ratioOf = async (page) => Math.round((await page.evaluate(() => window.devicePixelRatio)) * 1000) / 1000;
const zoomFile = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'zoom.json'), 'utf8')); } catch { return null; } };
const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-zoomrev-'));

const notches = async (page, count, deltaY, at = [100, 100]) => {
  await page.mouse.move(...at);
  await page.keyboard.down('Control');
  for (let n = 0; n < count; n++) await page.mouse.wheel(0, deltaY);
  await page.keyboard.up('Control');
};

test('every spelling of a host shares one level: case, trailing dot, ports, IPv6 forms, IDN and punycode', { timeout: 300000 }, async () => {
  const first = await serve();
  const second = await serve();
  const [p1, p2] = [first.address().port, second.address().port];
  const dir = tmpdir();
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const ids = {};
    for (const [name, url] of Object.entries({
      c: `http://127.0.0.1:${p1}/c`,
      k1: `http://LOCALHOST:${p1}/k1`,
      k2: `http://localhost.:${p2}/k2`,
      k3: `http://localhost:${p2}/k3`,
      v1: `http://[::1]:${p1}/v1`,
      v2: `http://[0:0:0:0:0:0:0:1]:${p2}/v2`,
      i1: `http://b\u00fccher.localhost:${p1}/i1`,
      i2: `http://xn--bcher-kva.localhost:${p2}/i2`,
    })) ids[name] = await t.open(url, name);
    const page = (name) => g.page('/' + name);
    const base = await ratioOf(await page('c'));
    const level = async (name) => Math.round((await ratioOf(await page(name))) / base * 100) / 100;
    const expect = async (want, label) => {
      for (const [name, value] of Object.entries(want)) await until(async () => (await level(name)) === value, `${label}: ${name} at ${value}`);
    };

    await t.activate(ids.k1);
    for (let n = 0; n < 2; n++) await t.invoke('nav_zoom', { dir: 1 });
    await expect({ k1: 1.2, k2: 1.2, k3: 1.2, c: 1, v1: 1, i1: 1 }, 'localhost spellings');
    await t.activate(ids.v1);
    await t.invoke('nav_zoom', { dir: -1 });
    await expect({ v1: 0.9, v2: 0.9, k1: 1.2, c: 1 }, 'IPv6 spellings');
    await t.activate(ids.i1);
    for (let n = 0; n < 4; n++) await t.invoke('nav_zoom', { dir: 1 });
    await expect({ i1: 1.4, i2: 1.4, v1: 0.9, k3: 1.2, c: 1 }, 'IDN and punycode');
    await until(() => Object.keys(zoomFile(dir) || {}).length >= 3, 'entries written');
    assert.deepEqual(zoomFile(dir), { localhost: 120, '[::1]': 90, 'xn--bcher-kva.localhost': 140 });
  } finally {
    await g.close();
    first.close();
    second.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a reopened tab, a tab restored by the session and a woken tab show the level of their host; session pages keep their own level through sleep', { timeout: 420000 }, async () => {
  const srv = await serve();
  const port = srv.address().port;
  const site = (name) => `http://127.0.0.1:${port}/${name}`;
  const other = (name) => `http://localhost:${port}/${name}`;
  const dir = tmpdir();
  const htmlFile = path.join(dir, 'local.html');
  fs.writeFileSync(htmlFile, '<title>Page local</title><body>local</body>');
  const fileUrl = 'file:///' + htmlFile.replace(/\\/g, '/');
  let g = await launchApp({ language: 'en', userDataDir: dir });
  let t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const alpha = await t.open(site('alpha'), 'alpha');
    const beta = await t.open(other('beta'), 'beta');
    const base = await ratioOf(await g.page('/alpha'));
    const level = async (name) => Math.round((await ratioOf(await g.page('/' + name))) / base * 100) / 100;
    const expect = (name, want, label) => until(async () => (await level(name)) === want, `${label}: ${name} at ${want}`);

    await t.activate(alpha);
    for (let n = 0; n < 5; n++) await t.invoke('nav_zoom', { dir: 1 });
    await t.activate(beta);
    for (let n = 0; n < 2; n++) await t.invoke('nav_zoom', { dir: -1 });
    await expect('alpha', 1.5, 'before closing');

    await t.close(alpha);
    await until(async () => !(await t.tab(alpha)), 'alpha closed');
    const gamma = await t.open(site('gamma'), 'gamma');
    for (let n = 0; n < 2; n++) await t.invoke('nav_zoom', { dir: -1 });
    await expect('gamma', 1.3, 'another tab of the host changes the level while alpha is closed');
    assert.ok(await t.invoke('tabs_reopen'), 'a closed tab was reopened');
    await until(async () => (await t.list()).filter((tab) => tab.url === site('alpha')).length === 1, 'alpha reopened');
    await until(async () => { const tab = (await t.list()).find((x) => x.url === site('alpha')); return tab && !tab.loading && tab.title === 'Page alpha'; }, 'alpha loaded');
    await expect('alpha', 1.3, 'reopened tab (Ctrl+Shift+T)');
    await expect('beta', 0.8, 'reopened tab leaves the other host alone');
    assert.ok(gamma);
    await until(() => zoomFile(dir)?.['127.0.0.1'] === 130 && zoomFile(dir)?.localhost === 80, 'levels on disk');
    await g.close();

    g = await launchApp({ language: 'en', userDataDir: dir });
    t = api(g);
    await until(async () => { const tabs = await t.list(); return tabs.length === 3 && tabs.every((x) => !x.loading && x.title?.startsWith('Page ')); }, 'three tabs restored by the session');
    for (const [name, url, want] of [['alpha', site('alpha'), 1.3], ['gamma', site('gamma'), 1.3], ['beta', other('beta'), 0.8]]) {
      await t.activate((await t.list()).find((x) => x.url === url).id);
      await expect(name, want, 'session restore');
    }
    await g.close();
  } finally {
    await g.close().catch(() => {});
  }

  g = await launchApp({ language: 'en', env: { GUPPY_DISCARD_MS: '1500' } });
  t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const local = await t.create(fileUrl);
    await until(async () => { const tab = await t.tab(local); return tab && !tab.loading && tab.title === 'Page local'; }, 'file page');
    const pageFile = await g.page('local.html');
    const base = await ratioOf(pageFile);
    for (let n = 0; n < 2; n++) await t.invoke('nav_zoom', { dir: 1 });
    await until(async () => Math.abs((await ratioOf(pageFile)) / base - 1.2) < 0.01, 'file page zoomed for the session');
    const settings = await t.create('guppy://settings');
    await until(async () => { const tab = await t.tab(settings); return tab && !tab.loading && tab.url === 'guppy://settings'; }, 'settings page');
    const pageSettings = await g.page('guppy.localhost/settings');
    const settingsBase = await ratioOf(pageSettings);
    for (let n = 0; n < 3; n++) await t.invoke('nav_zoom', { dir: 1 });
    await until(async () => Math.abs((await ratioOf(pageSettings)) / settingsBase - 1.3) < 0.01, 'settings page zoomed for the session');
    const filler = await t.open(`http://127.0.0.1:${port}/filler`, 'filler');
    await until(async () => (await t.tab(local))?.discarded === true && (await t.tab(settings))?.discarded === true, 'both session pages asleep');
    await t.activate(local);
    await until(async () => { const tab = await t.tab(local); return tab && !tab.discarded && !tab.loading && tab.title === 'Page local'; }, 'file page awake');
    await until(async () => Math.abs((await ratioOf(await g.page('local.html'))) / base - 1.2) < 0.01, 'woken file page keeps its session level');
    await t.activate(settings);
    await until(async () => { const tab = await t.tab(settings); return tab && !tab.discarded && !tab.loading; }, 'settings page awake');
    await until(async () => Math.abs((await ratioOf(await g.page('guppy.localhost/settings'))) / settingsBase - 1.3) < 0.01, 'woken guppy page keeps its session level');
    assert.deepEqual(zoomFile(g.dir) || {}, {});
    assert.ok(filler);
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a long alternating Ctrl + wheel burst nets to zero', { timeout: 240000 }, async () => {
  const srv = await serve();
  const port = srv.address().port;
  const site = `http://127.0.0.1:${port}/a`;
  const dir = tmpdir();
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const id = await t.open(site, 'a');
    const page = await g.page(site);
    const base = await ratioOf(page);
    for (let round = 0; round < 5; round++) {
      await notches(page, 10, -100);
      await notches(page, 10, 100);
    }
    await sleep(1500);
    await until(async () => Math.abs((await ratioOf(page)) / base - 1) < 0.01, 'five alternating rounds of ten notches end at 100%');
    assert.equal(zoomFile(dir) && '127.0.0.1' in zoomFile(dir), false, 'no entry left');
    assert.ok(id);
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ten wheel events of delta 10 (one touchpad pinch or one high resolution notch) move at most one step', { timeout: 240000 }, async () => {
  const srv = await serve();
  const port = srv.address().port;
  const site = `http://127.0.0.1:${port}/a`;
  const dir = tmpdir();
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    await t.open(site, 'a');
    const page = await g.page(site);
    await notches(page, 10, -10);
    await sleep(1500);
    const stored = zoomFile(dir)?.['127.0.0.1'] ?? 100;
    assert.ok(stored <= 120, `ten tiny wheel deltas gave ${stored}%`);
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('redirects, back navigation and cross-host popups use the level of the host that is finally shown', { timeout: 300000 }, async () => {
  const second = await serve();
  const p2 = second.address().port;
  const first = await serve((request, response) => {
    if (request.url === '/go') return response.writeHead(302, { location: `http://localhost:${p2}/dest` }).end() || true;
    return false;
  });
  const p1 = first.address().port;
  const dir = tmpdir();
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const a = await t.open(`http://127.0.0.1:${p1}/from`, 'from');
    const b = await t.open(`http://localhost:${p2}/other`, 'other');
    const base = await ratioOf(await g.page('/from'));
    const level = async (name) => Math.round((await ratioOf(await g.page('/' + name))) / base * 100) / 100;
    const expect = (name, want, label) => until(async () => (await level(name)) === want, `${label}: ${name} at ${want}`);
    await t.activate(a);
    for (let n = 0; n < 5; n++) await t.invoke('nav_zoom', { dir: 1 });
    await t.activate(b);
    for (let n = 0; n < 2; n++) await t.invoke('nav_zoom', { dir: -1 });
    await t.activate(a);
    await expect('from', 1.5, 'set up');

    await t.go(a, `http://127.0.0.1:${p1}/go`);
    await until(async () => { const tab = await t.tab(a); return tab && !tab.loading && tab.title === 'Page dest'; }, 'redirect landed');
    await expect('dest', 0.8, 'after a cross-host redirect');
    await g.ui.evaluate((id) => window.__TAURI__.core.invoke('nav_action', { id, name: 'back' }), a);
    await until(async () => { const tab = await t.tab(a); return tab && !tab.loading && tab.title === 'Page from'; }, 'back to the first host');
    await expect('from', 1.5, 'after going back');

    await t.go(a, `http://127.0.0.1:${p1}/opener`);
    await until(async () => { const tab = await t.tab(a); return tab && !tab.loading && tab.title === 'Page opener'; }, 'popup opener');
    const before = (await t.list()).map((tab) => tab.id);
    await (await g.page('/opener')).evaluate((u) => { window.open(u); }, `http://localhost:${p2}/popup`);
    const popup = await until(async () => (await t.list()).find((tab) => !before.includes(tab.id))?.id, 'popup tab');
    await until(async () => { const tab = await t.tab(popup); return tab && !tab.loading && tab.title === 'Page popup'; }, 'popup loaded');
    await expect('popup', 0.8, 'cross-host popup');
    await expect('opener', 1.5, 'opener unchanged');
  } finally {
    await g.close();
    first.close();
    second.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a script cannot move the persisted level with synthetic wheel events', { timeout: 300000 }, async () => {
  const top = await serve((request, response, server) => {
    if (request.url === '/self') {
      response.setHeader('content-type', 'text/html');
      return response.end('<title>Page self</title><body>self</body>') || true;
    }
    return false;
  });
  const dir = tmpdir();
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    await t.open(`http://127.0.0.1:${top.address().port}/self`, 'self');
    await (await g.page('/self')).evaluate(() => { for (let n = 0; n < 5; n++) window.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -100, cancelable: true })); });
    await sleep(2500);
    assert.equal(zoomFile(dir)?.['127.0.0.1'], undefined, 'a synthetic wheel event zoomed the site');
  } finally {
    await g.close();
    top.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Ctrl + wheel in a frame nested two hosts deep zooms the top host', { timeout: 300000 }, async () => {
  const innermost = await serve();
  const middle = await serve((request, response) => {
    if (request.url !== '/mid') return false;
    response.setHeader('content-type', 'text/html');
    return response.end(`<title>mid</title><body style="margin:0"><iframe src="http://127.0.0.2:${innermost.address().port}/in" style="width:100%;height:300px;border:0"></iframe>`) || true;
  });
  const top = await serve((request, response) => {
    if (request.url !== '/top') return false;
    response.setHeader('content-type', 'text/html');
    return response.end(`<title>Page top</title><body style="margin:0"><iframe src="http://localhost:${middle.address().port}/mid" style="width:100%;height:400px;border:0"></iframe>`) || true;
  });
  const dir = tmpdir();
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    await t.open(`http://127.0.0.1:${top.address().port}/top`, 'top');
    const page = await g.page('/top');
    await until(async () => page.frames().length >= 3, 'both frames attached');
    await sleep(1000);
    await notches(page, 3, -100, [100, 100]);
    await until(() => zoomFile(dir)?.['127.0.0.1'] === 130, 'three notches in the innermost frame = 130% for the top host');
    assert.deepEqual(Object.keys(zoomFile(dir)), ['127.0.0.1']);
  } finally {
    await g.close();
    top.close();
    middle.close();
    innermost.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a zoom.json that is locked while the level changes is written again when the application quits', { timeout: 300000 }, async () => {
  const srv = await serve();
  const site = `http://127.0.0.1:${srv.address().port}/a`;
  const dir = tmpdir();
  const file = path.join(dir, 'zoom.json');
  fs.writeFileSync(file, '{}');
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const t = api(g);
  let locker;
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    await t.open(site, 'a');
    const script = `$f=[IO.File]::Open('${file}','Open','ReadWrite','None'); Write-Output locked; Start-Sleep 120`;
    locker = spawn('powershell', ['-NoProfile', '-Command', script], { stdio: ['ignore', 'pipe', 'ignore'] });
    await new Promise((resolve) => locker.stdout.once('data', resolve));
    for (let n = 0; n < 3; n++) await t.invoke('nav_zoom', { dir: 1 });
    await sleep(2500);
    assert.equal(fs.existsSync(file + '.tmp'), false, 'no temporary file left behind');
    execSync(`taskkill /PID ${locker.pid} /T /F`, { stdio: 'ignore' });
    await sleep(500);
    assert.deepEqual(zoomFile(dir), {}, 'the lock held: nothing could be written yet');
    await g.close();
    assert.equal(zoomFile(dir)?.['127.0.0.1'], 130, 'the level was lost although the file is writable again at quit');
  } finally {
    if (locker) { try { execSync(`taskkill /PID ${locker.pid} /T /F`, { stdio: 'ignore' }); } catch {} }
    await g.close().catch(() => {});
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
