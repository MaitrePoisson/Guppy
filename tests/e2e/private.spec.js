// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { launchApp } = require('../helpers/launch');
const { launchRaw, attach } = require('../helpers/raw-cdp');
const { startSlowServer } = require('../helpers/slow-server');

const sha = (file) => require('crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');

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

function serve() {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>Page ${request.url.slice(1)}</title><h1>${request.url}</h1>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.closeAllConnections() || server.close() })));
}

const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });

test('a private window has its own interface and tabs in a profile apart from the normal one', { timeout: 120000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  try {
    const state = (window) => invokeIn(g.ui, 'test_state', window ? { window } : {});
    const tab = async (page) => (await page.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
    const loaded = (page, url) => until(async () => { const t = await tab(page).catch(() => null); return t && t.url === url && !t.loading; }, `${url} loaded`);
    await until(async () => { const t = await tab(g.ui); return t && !t.loading; }, 'first tab');
    await invokeIn(g.ui, 'nav_go', { id: (await tab(g.ui)).id, input: `${srv.url}/normal` });
    await loaded(g.ui, `${srv.url}/normal`);
    const normalPage = await until(() => g.pages().find((p) => p.url() === `${srv.url}/normal`), 'normal page');
    await normalPage.evaluate(() => localStorage.setItem('mark', 'from-normal'));
    assert.equal((await state()).private, false);

    assert.equal(await invokeIn(g.ui, 'test_private_window'), 2);
    const ui = await until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn(page, 'window_id').catch(() => null)) === 2) return page;
      }
      return null;
    }, 'private window interface');
    assert.equal((await state('win-2')).private, true);
    assert.equal((await state()).private, false);
    await until(async () => { const t = await tab(ui).catch(() => null); return t && !t.loading; }, 'private first tab');

    await invokeIn(ui, 'nav_go', { id: (await tab(ui)).id, input: `${srv.url}/private` });
    await loaded(ui, `${srv.url}/private`);
    const privatePage = await until(() => g.pages().find((p) => p.url() === `${srv.url}/private`), 'private page');
    assert.equal(await privatePage.evaluate(() => localStorage.getItem('mark')), null, 'a private tab does not see the normal storage');
    await privatePage.evaluate(() => localStorage.setItem('mark', 'from-private'));
    assert.equal(await normalPage.evaluate(() => localStorage.getItem('mark')), 'from-normal', 'a private tab does not write the normal storage');
  } finally {
    await g.close();
    srv.close();
  }
});

const profilesRoot = (dir) => path.join(dir, 'webview2', 'EBWebView');
const names = (dir) => { try { return fs.readdirSync(profilesRoot(dir)); } catch { return []; } };
const leftovers = (dir) => names(dir).filter((n) => /^(WV2Profile_67705076|Removed|TauriRemovedProfile_)/i.test(n));

test('private profiles left by a crash are swept at start and none stays after closing and quitting', { timeout: 180000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-private-'));
  const root = profilesRoot(dir);
  const normal = 'WV2Profile_00112233445566778899aabbccddeeff';
  for (const name of ['WV2Profile_67705076deadbeef0011223344556677', 'Removed4242', normal]) {
    fs.mkdirSync(path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, 'Cookies'), 'x');
  }
  const srv = await serve();
  const g = await launchApp({ language: 'en', userDataDir: dir });
  try {
    assert.deepEqual(leftovers(dir), [], 'the leftovers of a crash are gone before the first window');
    assert.ok(fs.existsSync(path.join(root, normal, 'Cookies')), 'a normal profile is never swept');
    assert.equal(await invokeIn(g.ui, 'test_private_window'), 2);
    const ui = await until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn(page, 'window_id').catch(() => null)) === 2) return page;
      }
      return null;
    }, 'private window interface');
    const first = await until(async () => (await ui.evaluate(() => window.guppy.tabs.list()).catch(() => []))[0], 'private tab');
    await invokeIn(ui, 'nav_go', { id: first.id, input: `${srv.url}/secret-page` });
    await until(() => g.pages().find((p) => p.url() === `${srv.url}/secret-page`), 'private page');
    assert.ok(leftovers(dir).length >= 1, 'an open private window has a profile');
    await invokeIn(g.ui, 'test_window', { action: 'close', window: 'win-2' });
    await until(async () => (await invokeIn(g.ui, 'test_state')).webviews.every((w) => !w.label.endsWith('-2')) , 'private window closed');
  } finally {
    await g.close();
    srv.close();
  }
  await until(() => leftovers(dir).length === 0, 'no private profile left after the application quit', 15000);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a private visit never reaches the history and the session is written from the normal window', { timeout: 180000 }, async () => {
  const srv = await serve();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-private-hist-'));
  const saved = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8')).urls || []; } catch { return []; } };
  const g = await launchApp({ language: 'en', userDataDir: dir, env: { GUPPY_SESSION_MS: '300' } });
  try {
    const active = async (page) => (await page.evaluate(() => window.guppy.tabs.list()).catch(() => [])).find((t) => t.active);
    const go = async (page, url) => {
      const tab = await until(async () => { const t = await active(page); return t && !t.loading && t; }, 'tab ready');
      await invokeIn(page, 'nav_go', { id: tab.id, input: url });
      await until(async () => { const t = await active(page); return t && t.url === url && !t.loading; }, `${url} loaded`);
    };
    await go(g.ui, `${srv.url}/normal-visit`);
    assert.equal(await invokeIn(g.ui, 'test_private_window'), 2);
    const ui = await until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn(page, 'window_id').catch(() => null)) === 2) return page;
      }
      return null;
    }, 'private window interface');
    await go(ui, `${srv.url}/private-visit`);
    await until(() => saved().includes(`${srv.url}/normal-visit`), 'the session comes from the normal window');
    await sleep(1000);
    assert.ok(!saved().some((u) => u.includes('private-visit')), 'no private tab in the session');
    const urls = (await invokeIn(g.ui, 'history_list', {})).map((e) => e.url);
    assert.ok(urls.includes(`${srv.url}/normal-visit`), 'positive control: the normal visit is in the history');
    assert.ok(!urls.some((u) => u.includes('private-visit')), 'the private visit is not in the history');
    assert.ok(!fs.readFileSync(path.join(dir, 'history.json'), 'utf8').includes('private-visit'), 'nor on disk');
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const rawInvoke = (page, command, args = {}) => page.evaluate(`window.__TAURI__.core.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`);

async function privateWindow(g) {
  assert.equal(await g.invoke('test_private_window'), 2);
  return until(async () => {
    const targets = (await (await fetch(`http://127.0.0.1:${g.port}/json`)).json()).filter((t) => t.type === 'page' && t.url.includes('tauri.localhost'));
    for (const target of targets) {
      const page = await attach(target);
      if ((await rawInvoke(page, 'window_id').catch(() => null)) === 2) return page;
      page.socket.close();
    }
    return null;
  }, 'private window interface');
}

async function goIn(page, url) {
  const tab = await until(async () => { const t = (await page.evaluate('window.guppy.tabs.list()').catch(() => [])).find((x) => x.active); return t && !t.loading && t; }, 'tab ready');
  await rawInvoke(page, 'nav_go', { id: tab.id, input: url });
}

const call = async (page, api, name, ...args) => {
  await until(() => page.evaluate(`typeof window.guppyInternal === 'object' && typeof window.guppyInternal.${api} === 'object'`).catch(() => false), 'page bridge');
  let result;
  await until(async () => { try { result = await page.evaluate(`window.guppyInternal.${api}.${name}(...${JSON.stringify(args)})`); return true; } catch (e) { return !/guppyInternal|undefined/.test(String(e)) && Promise.reject(e); } }, 'page call');
  return result;
};

test('a private download lands in the downloads folder under a unique name with no trace in the lists, and the pages stay empty and read only', { timeout: 240000 }, async () => {
  const srv = await startSlowServer({ size: 256 * 1024, chunks: 4, interval: 100 });
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-private-dl-'));
  fs.writeFileSync(path.join(folder, 'slow.bin'), 'already here');
  const g = await launchRaw({ language: 'en', env: { GUPPY_DOWNLOADS_DIR: folder } });
  try {
    await goIn(g, `${srv.url}/fast.txt`);
    const kept = await until(async () => (await g.invoke('test_downloads')).find((e) => e.name === 'fast.txt' && e.state === 'completed'), 'positive control: a normal download is listed');
    const ui = await privateWindow(g);
    await goIn(ui, `${srv.url}/slow.bin`);
    const file = path.join(folder, 'slow (1).bin');
    await until(() => fs.existsSync(file) && fs.statSync(file).size === srv.size, 'the private download is complete on disk');
    assert.equal(sha(file), srv.hash);
    assert.equal(fs.readFileSync(path.join(folder, 'slow.bin'), 'utf8'), 'already here', 'an existing file is never overwritten');
    await sleep(500);
    assert.deepEqual((await g.invoke('test_downloads')).map((e) => e.name), ['fast.txt'], 'the private download is not in the list');
    assert.ok(!fs.readFileSync(path.join(g.dir, 'downloads.json'), 'utf8').includes('slow'), 'nor on disk');

    await goIn(ui, 'guppy://downloads');
    const page = await g.page('guppy.localhost/downloads');
    assert.deepEqual(await call(page, 'downloads', 'list'), [], 'the private downloads page is empty');
    assert.equal(await call(page, 'downloads', 'remove', kept.id), false);
    assert.equal(await call(page, 'downloads', 'clearFinished'), 0);
    for (const action of ['pause', 'resume', 'cancel']) assert.equal(await call(page, 'downloads', action, kept.id), false);
    assert.deepEqual((await g.invoke('test_downloads')).map((e) => e.name), ['fast.txt'], 'a private page changes nothing in the normal downloads');
    assert.equal((await g.invoke('downloads_list')).length, 1);
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('the history page of a private tab is empty and read only, and closing the window cancels a private download and removes its partial file', { timeout: 240000 }, async () => {
  const srv = await startSlowServer({ size: 1024 * 1024, chunks: 20, interval: 250 });
  const site = await serve();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-private-cancel-'));
  const g = await launchRaw({ language: 'en', env: { GUPPY_DOWNLOADS_DIR: folder } });
  try {
    await goIn(g, `${site.url}/seen`);
    await until(async () => (await g.invoke('history_list', {})).some((e) => e.url === `${site.url}/seen`), 'positive control: a normal visit is in the history');
    const ui = await privateWindow(g);
    await goIn(ui, 'guppy://history');
    const page = await g.page('guppy.localhost/history');
    assert.deepEqual(await call(page, 'history', 'list'), [], 'the private history page is empty');
    const [entry] = await g.invoke('history_list', {});
    assert.equal(await call(page, 'history', 'remove', entry.id), false);
    await call(page, 'history', 'clear');
    assert.ok((await g.invoke('history_list', {})).some((e) => e.url === `${site.url}/seen`), 'a private page changes nothing in the normal history');

    await goIn(ui, `${srv.url}/other.bin`);
    const file = path.join(folder, 'other.bin');
    await until(() => fs.existsSync(file) && fs.statSync(file).size > 0, 'the private download started');
    await g.invoke('test_window', { action: 'close', window: 'win-2' });
    await until(() => !fs.existsSync(file), 'the partial file is removed', 20000);
    await sleep(1500);
    assert.ok(!fs.existsSync(file), 'it does not come back');
    assert.deepEqual(fs.readdirSync(folder), [], 'nothing is left in the downloads folder');
    assert.deepEqual(await g.invoke('test_downloads'), []);
  } finally {
    await g.close();
    srv.close();
    site.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('a tab never crosses between private and normal windows and moves to a new private window with a fresh profile', { timeout: 180000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  try {
    const tabsOf = (page) => page.evaluate(() => window.guppy.tabs.list());
    const uiOf = (id) => until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn(page, 'window_id').catch(() => null)) === id) return page;
      }
      return null;
    }, `window ${id} interface`);
    const ready = (page) => until(async () => { const t = await tabsOf(page).catch(() => []); return t.length && t.every((x) => !x.loading) && t; }, 'tabs loaded');
    const normalTab = (await ready(g.ui))[0];
    assert.equal(await invokeIn(g.ui, 'test_private_window'), 2);
    const secret = await uiOf(2);
    const first = (await ready(secret))[0];
    await invokeIn(secret, 'tabs_create', { url: `${srv.url}/moved` });
    const moved = await until(async () => (await tabsOf(secret)).find((t) => t.url === `${srv.url}/moved` && !t.loading), 'second private tab');
    const page = await until(() => g.pages().find((p) => p.url() === `${srv.url}/moved`), 'private page');
    await page.evaluate(() => localStorage.setItem('mark', 'from-private'));

    await assert.rejects(invokeIn(secret, 'tabs_adopt', { sourceWindowId: 1, id: normalTab.id }), /unknown source tab/);
    await assert.rejects(invokeIn(g.ui, 'tabs_adopt', { sourceWindowId: 2, id: moved.id }), /unknown source tab/);
    assert.equal((await tabsOf(g.ui)).length, 1);
    assert.equal((await tabsOf(secret)).length, 2);

    await invokeIn(secret, 'tabs_detach', { id: moved.id, x: 300, y: 200 });
    const third = await uiOf(3);
    assert.equal((await invokeIn(g.ui, 'test_state', { window: 'win-3' })).private, true);
    const arrived = await until(async () => (await tabsOf(third)).find((t) => t.url === `${srv.url}/moved` && !t.loading), 'tab rebuilt in the new private window');
    assert.ok(arrived);
    assert.deepEqual((await tabsOf(secret)).map((t) => t.id), [first.id], 'the old private window keeps its other tab');
    assert.equal((await tabsOf(g.ui)).length, 1);
    const again = await until(() => g.pages().filter((p) => p.url() === `${srv.url}/moved`).pop(), 'reloaded page');
    assert.equal(await again.evaluate(() => localStorage.getItem('mark')), null, 'the new private window starts with a fresh profile');
  } finally {
    await g.close();
    srv.close();
  }
});

test('only a private window shows the Private label, the violet tab bar and the Private browsing title, with the same heights', { timeout: 120000 }, async () => {
  const g = await launchApp({ language: 'en' });
  try {
    const state = (window) => invokeIn(g.ui, 'test_state', window ? { window } : {});
    const look = (page) => page.evaluate(() => {
      const badge = document.getElementById('private-badge');
      const height = (id) => Math.round(document.getElementById(id).getBoundingClientRect().height);
      return {
        flag: document.documentElement.dataset.private,
        shown: !badge.hidden && getComputedStyle(badge).display !== 'none',
        text: badge.textContent,
        bar: getComputedStyle(document.getElementById('tabbar')).backgroundColor,
        heights: [height('tabbar'), height('toolbar')],
      };
    });
    await until(async () => (await g.ui.evaluate(() => document.documentElement.dataset.private)) === 'false', 'normal window state read');
    const normal = await look(g.ui);
    assert.equal(normal.shown, false);
    assert.ok(!(await state()).title.includes('Private browsing'));

    assert.equal(await invokeIn(g.ui, 'test_private_window'), 2);
    const ui = await until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn(page, 'window_id').catch(() => null)) === 2) return page;
      }
      return null;
    }, 'private window interface');
    await until(async () => (await ui.evaluate(() => document.documentElement.dataset.private)) === 'true', 'private window state read');
    const priv = await look(ui);
    assert.deepEqual([priv.shown, priv.text], [true, 'Private']);
    assert.notEqual(priv.bar, normal.bar);
    assert.deepEqual(priv.heights, normal.heights, 'same heights');
    assert.deepEqual(normal.heights, [36, 44]);
    await until(async () => ((await state('win-2')).title || '').endsWith('Private browsing'), 'private window title');
    assert.equal((await look(g.ui)).shown, false, 'the normal window is unchanged');
    await g.screenshot('m214-private-window', ui);
    await g.screenshot('m214-normal-window');
  } finally {
    await g.close();
  }
});

test('the first and every new tab of a private window open guppy://private, with its text visible, even when a home page is set', { timeout: 120000 }, async () => {
  const g = await launchApp({ language: 'en' });
  try {
    await g.ui.evaluate(() => window.guppy.settings.set({ homepage: 'https://example.com/' }));
    assert.equal(await invokeIn(g.ui, 'test_private_window'), 2);
    const ui = await until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn(page, 'window_id').catch(() => null)) === 2) return page;
      }
      return null;
    }, 'private window interface');
    const urls = () => ui.evaluate(() => window.guppy.tabs.list()).then((list) => list.map((t) => t.url));
    await until(async () => (await urls()).join() === 'guppy://private', 'first tab');
    await invokeIn(ui, 'tabs_create', {});
    await until(async () => (await urls()).join() === 'guppy://private,guppy://private', 'new tab');
    const page = await until(() => g.pages().filter((p) => p.url().includes('guppy.localhost/private')).pop(), 'private page');
    await until(async () => (await page.evaluate(() => document.querySelector('h1')?.textContent)) === 'Private browsing', 'title');
    const seen = await page.evaluate(() => ({
      notes: [...document.querySelectorAll('.notes li')].map((li) => li.textContent.split(':')[0]),
      inside: [...document.querySelectorAll('.notes li, #q')].every((e) => e.getBoundingClientRect().bottom <= innerHeight),
      focus: document.activeElement.id,
    }));
    assert.deepEqual(seen.notes, ['Not saved', 'Still saved', 'Not hidden']);
    assert.equal(seen.inside, true, 'the information is visible without scrolling');
    await g.ui.evaluate(() => window.guppy.settings.set({ homepage: 'guppy://home' }));
  } finally {
    await g.close();
  }
});

test('Ctrl+Shift+N opens private windows whose cookies and storage never meet the normal ones or each other', { timeout: 180000 }, async () => {
  const { twoHosts } = require('../helpers/two-hosts');
  const hosts = await twoHosts(() => '<title>Root</title>');
  const token = () => require('crypto').randomBytes(5).toString('hex');
  const [a, b, c] = [token(), token(), token()];
  const g = await launchApp({ language: 'en' });
  try {
    const tabsOf = (page) => page.evaluate(() => window.guppy.tabs.list());
    const uiOf = (id) => until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn(page, 'window_id').catch(() => null)) === id) return page;
      }
      return null;
    }, `window ${id} interface`);
    const press = async (chord, window) => assert.equal(await invokeIn(g.ui, 'test_shortcut', { chord, window }), true, `${chord} is bound`);
    const isPrivate = async (id) => (await invokeIn(g.ui, 'test_state', { window: `win-${id}` })).private;
    const visit = async (ui, path) => {
      const url = `${hosts.page}${path}`;
      await until(async () => (await tabsOf(ui).catch(() => [])).find((t) => t.active && !t.loading), 'tab ready');
      await invokeIn(ui, 'nav_go', { id: (await tabsOf(ui)).find((t) => t.active).id, input: url });
      return until(() => g.pages().find((p) => p.url() === url), `page ${path}`);
    };
    const seen = (page) => page.evaluate(() => ({ cookie: document.cookie, storage: Object.keys(localStorage).sort() }));

    await visit(g.ui, `/p-${a}`);
    assert.equal(await isPrivate(1), false);

    await press('ctrl+shift+n', 1);
    const second = await uiOf(2);
    assert.equal(await isPrivate(2), true, 'Ctrl+Shift+N opens a private window');
    await press('ctrl+n', 2);
    const third = await uiOf(3);
    assert.equal(await isPrivate(3), true, 'Ctrl+N from a private window opens another private window');
    await press('ctrl+n', 1);
    const fourth = await uiOf(4);
    assert.equal(await isPrivate(4), false, 'Ctrl+N from a normal window stays normal');

    assert.deepEqual(await seen(await visit(second, `/p-${b}`)), { cookie: `n${b}=v${b}`, storage: [`n${b}`] }, 'the first private window sees nothing of the normal one');
    assert.deepEqual(await seen(await visit(third, `/p-${c}`)), { cookie: `n${c}=v${c}`, storage: [`n${c}`] }, 'the second private window sees nothing of the first');
    assert.deepEqual(await seen(await visit(g.ui, '/q-normal')), { cookie: `n${a}=v${a}`, storage: [`n${a}`] }, 'the normal window sees nothing of the private ones');
    assert.deepEqual(await seen(await visit(fourth, '/q-fourth')), { cookie: `n${a}=v${a}`, storage: [`n${a}`] }, 'a second normal window shares the normal session');
    assert.deepEqual(await seen(await visit(second, '/q-again')), { cookie: `n${b}=v${b}`, storage: [`n${b}`] }, 'a private window keeps its own session');

    const privateTab = (await tabsOf(second)).find((t) => t.active);
    const normalTab = (await tabsOf(g.ui)).find((t) => t.active);
    await assert.rejects(invokeIn(third, 'tabs_adopt', { sourceWindowId: 2, id: privateTab.id }), /unknown source tab/);
    await assert.rejects(invokeIn(fourth, 'tabs_adopt', { sourceWindowId: 2, id: privateTab.id }), /unknown source tab/);
    await assert.rejects(invokeIn(second, 'tabs_adopt', { sourceWindowId: 1, id: normalTab.id }), /unknown source tab/);
    assert.equal((await tabsOf(second)).length, 1);
    assert.equal((await tabsOf(g.ui)).length, 1);
  } finally {
    await g.close();
    hosts.close();
  }
});

test('browsing and downloading in a private window leaves the history and the downloads, in memory and on disk, exactly as they were', { timeout: 240000 }, async () => {
  const srv = await startSlowServer({ size: 64 * 1024, chunks: 2, interval: 50 });
  const site = await serve();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-private-same-'));
  const g = await launchRaw({ language: 'en', env: { GUPPY_DOWNLOADS_DIR: folder } });
  const onDisk = (name) => { try { return fs.readFileSync(path.join(g.dir, name), 'utf8'); } catch { return null; } };
  const snapshot = async () => JSON.stringify([await g.invoke('history_list', {}), await g.invoke('test_downloads'), onDisk('history.json'), onDisk('downloads.json')]);
  try {
    assert.ok(!path.resolve(folder).startsWith(path.resolve(g.dir)), 'the downloads folder is outside the data folder');
    await goIn(g, `${site.url}/seen`);
    await until(async () => (await g.invoke('history_list', {})).some((e) => e.url === `${site.url}/seen` && e.title), 'positive control: the normal visit is in the history');
    await goIn(g, `${srv.url}/fast.txt`);
    await until(async () => (await g.invoke('test_downloads')).some((e) => e.name === 'fast.txt' && e.state === 'completed'), 'positive control: the normal download is listed');
    await sleep(1500);
    const before = await snapshot();

    const ui = await privateWindow(g);
    const tab = async () => (await ui.evaluate('window.guppy.tabs.list()')).find((t) => t.active);
    for (const page of ['a', 'b']) {
      await goIn(ui, `${site.url}/${page}`);
      await until(async () => { const t = await tab(); return t && t.url === `${site.url}/${page}` && !t.loading; }, `private page ${page}`);
    }
    await goIn(ui, `${srv.url}/other.bin`);
    const file = path.join(folder, 'other.bin');
    await until(() => fs.existsSync(file) && fs.statSync(file).size === srv.size, 'the private file is on disk');
    assert.equal(sha(file), srv.hash);
    await goIn(ui, 'guppy://history');
    await goIn(ui, 'guppy://downloads');
    await sleep(1500);
    assert.equal(await snapshot(), before, 'history and downloads are as before, in memory and on disk');
    await g.invoke('test_window', { action: 'close', window: 'win-2' });
    await sleep(1000);
    assert.equal(await snapshot(), before, 'and after the private window is closed');
    assert.ok(fs.existsSync(file), 'a finished private download stays on disk');
  } finally {
    await g.close();
    srv.close();
    site.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('an HTTP login made in a private window is served only inside it, and never reaches the disk', { timeout: 240000 }, async () => {
  const { startAuthServer } = require('../helpers/auth-server');
  const server = await startAuthServer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-private-auth-'));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  try {
    const dialogs = () => g.pages().filter((p) => p.url().includes('auth.html'));
    const dialog = () => until(async () => {
      const [only, ...extra] = dialogs();
      return only && !extra.length && (await only.evaluate(() => document.activeElement.id === 'user' && document.getElementById('prompt').textContent !== '')) ? only : null;
    }, 'one dialog ready');
    const noDialog = () => until(async () => dialogs().length === 0, 'no dialog');
    const uiOf = (id) => until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn(page, 'window_id').catch(() => null)) === id) return page;
      }
      return null;
    }, `window ${id} interface`);
    const active = (page) => page.evaluate(() => window.guppy.tabs.list()).then((l) => l.find((t) => t.active));
    const title = (page, expected) => until(async () => (await active(page).catch(() => null))?.title === expected, `title ${expected}`);
    const go = async (page, url) => { const t = await until(async () => { const x = await active(page).catch(() => null); return x && !x.loading && x; }, 'tab ready'); await invokeIn(page, 'nav_go', { id: t.id, input: url }); };
    const signIn = async (remember) => {
      const d = await dialog();
      await d.evaluate(([u, p, r]) => { document.getElementById('user').value = u; document.getElementById('pass').value = p; document.getElementById('remember').checked = r; document.getElementById('signin').click(); }, [server.user, server.pass, remember]);
    };
    await title(g.ui, 'Home');

    await go(g.ui, `${server.url}/`);
    await signIn(true);
    await title(g.ui, 'Secret');
    assert.ok(server.log.authorized >= 1);

    assert.equal(await invokeIn(g.ui, 'test_private_window'), 2);
    const first = await uiOf(2);
    await go(first, `${server.url}/`);
    await signIn(true);
    await title(first, 'Secret');
    const served = server.log.authorized;
    await go(first, `${server.url}/`);
    await until(() => server.log.authorized > served, 'served again inside the private window');
    await noDialog();

    assert.equal(await invokeIn(g.ui, 'test_private_window'), 3);
    const second = await uiOf(3);
    await go(second, `${server.url}/`);
    const asked = await dialog();
    assert.ok(await asked.evaluate(() => document.getElementById('prompt').textContent.includes('127.0.0.1')), 'another private window is asked again');
    await asked.evaluate(() => document.getElementById('cancel').click());
    await noDialog();
    assert.notEqual((await active(second)).title, 'Secret');

    const count = server.log.authorized;
    await go(g.ui, `${server.url}/`);
    await until(() => server.log.authorized > count, 'the normal window keeps its own login');
    await noDialog();

    await invokeIn(g.ui, 'test_window', { action: 'close', window: 'win-2' });
    await until(async () => (await invokeIn(g.ui, 'test_state')).webviews.every((w) => !w.label.endsWith('-2')), 'private window closed');
    await g.close();
    const needles = [server.pass, Buffer.from(`${server.user}:${server.pass}`).toString('base64'), Buffer.from(server.pass).toString('base64')].map((s) => Buffer.from(s));
    const hits = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else { let b; try { b = fs.readFileSync(p); } catch { continue; } if (needles.some((n) => b.includes(n))) hits.push(p); }
      }
    };
    walk(dir);
    assert.deepEqual(hits, [], 'no credential on disk');
  } finally {
    await g.close().catch(() => {});
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('closing the last normal window with a private one open saves a session without any private tab', { timeout: 180000 }, async () => {
  const srv = await serve();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-private-session-'));
  const saved = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8')).urls || []; } catch { return []; } };
  const g = await launchApp({ language: 'en', userDataDir: dir, env: { GUPPY_SESSION_MS: '300' } });
  try {
    const active = async (page) => (await page.evaluate(() => window.guppy.tabs.list()).catch(() => [])).find((t) => t.active);
    const go = async (page, url) => {
      const tab = await until(async () => { const t = await active(page); return t && !t.loading && t; }, 'tab ready');
      await invokeIn(page, 'nav_go', { id: tab.id, input: url });
      await until(async () => { const t = await active(page); return t && t.url === url && !t.loading; }, `${url} loaded`);
    };
    await go(g.ui, `${srv.url}/normal-visit`);
    assert.equal(await invokeIn(g.ui, 'test_private_window'), 2);
    const ui = await until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn(page, 'window_id').catch(() => null)) === 2) return page;
      }
      return null;
    }, 'private window interface');
    await go(ui, `${srv.url}/private-visit`);
    await invokeIn(ui, 'tabs_create', { url: `${srv.url}/private-second` });
    await until(async () => (await ui.evaluate(() => window.guppy.tabs.list())).length === 2, 'second private tab');
    await invokeIn(ui, 'test_window', { action: 'close', window: 'main' });
    await sleep(1500);
    await sleep(1000);
    assert.deepEqual(saved(), [`${srv.url}/normal-visit`], 'the session is the normal window, whole and alone');
    assert.ok(!fs.readFileSync(path.join(dir, 'session.json'), 'utf8').includes('private'), 'no private address on disk');
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a zoom level and a permission decided in a private window stay in memory and never reach zoom.json or permissions.json', { timeout: 240000 }, async () => {
  const site = await serve();
  const host = '127.0.0.1';
  const g = await launchRaw({ language: 'en' });
  const onDisk = (name) => { try { return JSON.parse(fs.readFileSync(path.join(g.dir, name), 'utf8')); } catch { return null; } };
  try {
    const ui = await privateWindow(g);
    const tab = async () => (await ui.evaluate('window.guppy.tabs.list()')).find((t) => t.active);
    await goIn(ui, `${site.url}/z`);
    await until(async () => { const t = await tab(); return t && t.url === `${site.url}/z` && !t.loading; }, 'private page');
    const page = await g.page(`${site.url}/z`);

    assert.equal(await rawInvoke(ui, 'nav_zoom', { dir: 1 }), 1.1, 'the private zoom works');
    const prompt = page.evaluate('Notification.requestPermission()');
    const asked = await until(async () => (await g.invoke('test_permission_list')).find((p) => p.kind === 'notifications'), 'private permission prompt');
    assert.equal(asked.window, 2);
    await g.invoke('test_permission_answer', { id: asked.id, answer: 'allow' });
    assert.equal(await prompt, 'granted');
    await rawInvoke(ui, 'permissions_set', { host: 'private.test', kind: 'camera', setting: 'block' });
    assert.deepEqual((await rawInvoke(ui, 'permissions_list')).map((e) => [e.host, e.notifications, e.camera]).sort(), [[host, 'allow', 'ask'], ['private.test', 'ask', 'block']], 'decided and read back in the private window');
    assert.deepEqual(await g.invoke('permissions_list'), [], 'the normal window knows nothing of them');
    await sleep(1500);
    assert.equal(onDisk('zoom.json')?.[host], undefined, 'zoom.json has no private level');
    assert.equal(onDisk('permissions.json'), null, 'permissions.json is not even written');

    await goIn(g, `${site.url}/n`);
    const normal = async () => (await g.evaluate('window.guppy.tabs.list()')).find((t) => t.active);
    await until(async () => { const t = await normal(); return t && t.url === `${site.url}/n` && !t.loading; }, 'normal page');
    assert.equal(await g.invoke('nav_zoom', { dir: 1 }), 1.1, 'the normal zoom starts at 100% for the same host');
    await g.invoke('permissions_set', { host: 'normal.test', kind: 'microphone', setting: 'allow' });
    await until(() => onDisk('zoom.json')?.[host] === 110, 'positive control: a normal zoom is written');
    await until(() => onDisk('permissions.json'), 'positive control: a normal permission is written');
    assert.deepEqual(Object.keys(onDisk('permissions.json')), ['normal.test'], 'only the normal decision is on disk');
    assert.ok(!JSON.stringify(onDisk('zoom.json')).includes('private'), 'nothing private in zoom.json');
  } finally {
    await g.close();
    site.close();
  }
});
