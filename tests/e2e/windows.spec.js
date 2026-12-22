// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');
const { launchApp } = require('../helpers/launch');
const { launchRaw, attach } = require('../helpers/raw-cdp');
const { startSlowServer } = require('../helpers/slow-server');
const { startAuthServer } = require('../helpers/auth-server');
const FR = require('../../src/i18n/locales/fr.json');
const sha = (file) => require('crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');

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
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>Page ${request.url.slice(1)}</title><h1>${request.url}</h1>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.closeAllConnections() || server.close() })));
}

const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });

function tools(g) {
  const state = (window) => invokeIn(g.ui, 'test_state', window ? { window } : {});
  const labels = async () => (await state()).webviews.map((w) => w.label);
  const uiPage = async (id) => {
    for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
      if ((await invokeIn(page, 'window_id').catch(() => null)) === id) return page;
    }
    return null;
  };
  const tabs = (page) => page.evaluate(() => window.guppy.tabs.list());
  const active = async (page) => (await tabs(page)).find((t) => t.active);
  const go = async (page, url, title) => {
    await invokeIn(page, 'nav_go', { id: (await active(page)).id, input: url });
    await until(async () => { const t = await active(page); return t.url === url && t.title === title && !t.loading; }, `navigation to ${url}`);
  };
  const press = async (chord, window) => assert.equal(await invokeIn(g.ui, 'test_shortcut', { chord, window }), true, `${chord} is bound`);
  const ready = async (page) => until(async () => { const t = await active(page).catch(() => null); return t && t.title && !t.loading; }, 'tab loaded');
  const open = async (from, id) => {
    await press('ctrl+n', from);
    const page = await until(() => uiPage(id), `window ${id} interface`);
    await ready(page);
    return page;
  };
  const close = (label) => invokeIn(g.ui, 'test_window', { action: 'close', window: label });
  return { state, labels, uiPage, tabs, active, go, press, ready, open, close };
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('two independent windows: tabs, navigation, find, shortcuts, closing', { timeout: 240000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = tools(g);
  try {
    await t.ready(g.ui);
    await t.go(g.ui, `${srv.url}/a`, 'Page a');
    const before = (await t.labels()).length;

    const b = await t.open(1, 2);
    assert.equal((await t.active(b)).url, 'guppy://home');
    assert.equal((await t.tabs(b)).length, 1);
    assert.equal((await t.active(g.ui)).url, `${srv.url}/a`);
    await t.go(b, `${srv.url}/b`, 'Page b');
    assert.equal((await t.active(g.ui)).url, `${srv.url}/a`);
    const frame = (await t.state('win-2')).mainSize;
    assert.ok(frame.width > 600 && frame.height > 400, 'the second window has a usable size');

    await t.press('ctrl+t', 2);
    await until(async () => (await t.tabs(b)).length === 2, 'Ctrl+T in the second window');
    assert.equal((await t.tabs(g.ui)).length, 1);
    await t.press('ctrl+w', 2);
    await until(async () => (await t.tabs(b)).length === 1, 'Ctrl+W in the second window');
    assert.equal((await t.active(g.ui)).url, `${srv.url}/a`);

    await t.press('ctrl+f', 2);
    await until(async () => (await t.labels()).includes('find-2'), 'find bar of window 2');
    assert.ok(!(await t.labels()).includes('find-1'));
    await t.press('ctrl+f', 1);
    await until(async () => (await t.labels()).includes('find-1'), 'find bar of window 1');
    assert.ok((await t.labels()).includes('find-2'));

    await t.open(1, 3);
    assert.ok((await t.labels()).includes('ui-3'));
    await t.close('win-3');
    await until(async () => !(await t.labels()).some((l) => l.endsWith('-3')) && !(await t.state()).windows.includes('win-3'), 'window 3 released');

    const tabLabels = async () => (await t.labels()).filter((l) => l.startsWith('tab-'));
    const bTab = (await t.active(b)).id;
    assert.ok((await tabLabels()).includes(`tab-${bTab}`));
    await t.close('win-2');
    await until(async () => {
      const labels = await t.labels();
      return !labels.includes('ui-2') && !labels.includes('find-2') && !labels.includes(`tab-${bTab}`);
    }, 'window 2 views released');
    assert.equal((await t.labels()).length, before + 1);
    assert.ok((await t.labels()).includes('find-1'));
    assert.equal((await t.active(g.ui)).url, `${srv.url}/a`);
    await t.go(g.ui, `${srv.url}/a2`, 'Page a2');

    await t.close('main');
    await until(() => !alive(g.pid), 'the application quits with its last window', 20000);
  } finally {
    await g.close();
    srv.close();
  }
});

test('language, bookmarks and the bookmarks bar follow in every window without reloading', { timeout: 240000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = tools(g);
  try {
    await t.ready(g.ui);
    await t.go(g.ui, `${srv.url}/a`, 'Page a');
    const b = await t.open(1, 2);
    await b.evaluate(() => { window.__bm = 0; window.__keep = 1; window.guppy.bookmarks.onChange(() => window.__bm++); });
    const reload = (page) => page.evaluate(() => document.getElementById('reload').getAttribute('aria-label'));
    const bar = (page) => page.evaluate(() => !document.getElementById('bookmarks-bar').hidden);
    const pageTop = async (page) => {
      const label = 'tab-' + (await t.active(page)).id;
      return (await t.state()).webviews.find((w) => w.label === label).y;
    };
    const both = (fn) => Promise.all([g.ui, b].map(fn));
    assert.deepEqual(await both(reload), ['Reload', 'Reload']);
    const top = await both(pageTop);
    assert.equal(top[0], top[1], 'both pages start at the same height');

    await invokeIn(g.ui, 'settings_set', { patch: { language: 'fr' } });
    await until(async () => (await both(reload)).every((l) => l === 'Actualiser'), 'French in both windows');
    assert.equal(await b.evaluate(() => window.__keep), 1, 'the second window was not reloaded');
    const menu = JSON.stringify(await invokeIn(g.ui, 'test_menu'));
    assert.ok(menu.includes('Nouvel onglet') && !menu.includes('New Tab'), 'the native menu follows the language');

    assert.equal(await g.ui.evaluate(() => window.guppy.bookmarks.toggle()), true);
    await until(() => b.evaluate(() => window.__bm > 0), 'bookmarks:changed in the second window');
    assert.ok((await b.evaluate(() => window.guppy.bookmarks.list())).some((x) => x.url === `${srv.url}/a`));

    await invokeIn(b, 'settings_set', { patch: { bookmarksBar: true } });
    await until(async () => (await both(bar)).every(Boolean), 'bookmarks bar in both windows');
    const scale = await g.ui.evaluate(() => window.devicePixelRatio);
    await until(async () => (await both(pageTop)).every((y, i) => y === top[i] + Math.round(32 * scale)), 'both page areas lowered by the bar');
    await until(() => b.evaluate(() => document.querySelectorAll('#bookmarks-bar a, #bookmarks-bar button').length > 0), 'the bookmark shown in the second bar');

    await invokeIn(g.ui, 'settings_set', { patch: { bookmarksBar: false } });
    await until(async () => (await both(bar)).every((on) => !on), 'bookmarks bar hidden in both windows');
    await until(async () => (await both(pageTop)).every((y, i) => y === top[i]), 'both page areas back to the original height');
  } finally {
    await g.close();
    srv.close();
  }
});

test('the welcome screen belongs to the first window and settings are shared', { timeout: 240000 }, async () => {
  const g = await launchApp({ language: null });
  const t = tools(g);
  try {
    await until(async () => (await t.active(g.ui))?.url === 'guppy://welcome', 'welcome in the first window');
    const b = await t.open(1, 2);
    assert.equal((await t.active(b)).url, 'guppy://home');
    assert.equal((await t.tabs(g.ui)).filter((x) => x.url === 'guppy://welcome').length, 1);
    assert.equal((await t.tabs(b)).filter((x) => x.url === 'guppy://welcome').length, 0);
    await invokeIn(g.ui, 'settings_set', { patch: { restoreTabs: false } });
    assert.equal((await invokeIn(b, 'settings_get')).restoreTabs, false);
  } finally {
    await g.close();
  }
});

test('the session is written while running and app exit keeps the focused window', { timeout: 300000 }, async () => {
  const srv = await serve();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-session-'));
  const saved = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8')).urls || []; } catch { return []; } };
  let g = await launchApp({ userDataDir: dir, language: 'en', env: { GUPPY_SESSION_MS: '300' } });
  try {
    const t = tools(g);
    await t.ready(g.ui);
    await t.go(g.ui, `${srv.url}/a`, 'Page a');
    await until(() => saved().includes(`${srv.url}/a`), 'the session is written while the app runs');
    execSync(`taskkill /PID ${g.pid} /T /F`, { stdio: 'ignore' });
  } finally {
    await g.close();
  }

  g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const t = tools(g);
    await until(async () => (await t.tabs(g.ui)).some((x) => x.url === `${srv.url}/a`), 'a hard kill keeps the last written session');
    const b = await t.open(1, 2);
    await t.go(b, `${srv.url}/b`, 'Page b');
  } finally {
    await g.close();
  }

  g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const t = tools(g);
    await until(async () => (await t.tabs(g.ui)).some((x) => x.url === `${srv.url}/b`), 'the focused window tab is restored');
    assert.ok(!(await t.tabs(g.ui)).some((x) => x.url === `${srv.url}/a`), 'the other window is not part of the session');
    assert.equal((await t.state()).windows.filter((w) => w === 'main' || w.startsWith('win-')).length, 1);
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a tab moves between windows without reloading: page state, observers and closing follow', { timeout: 300000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = tools(g);
  try {
    await t.ready(g.ui);
    await t.go(g.ui, `${srv.url}/page`, 'Page page');
    const X = (await t.active(g.ui)).id;
    const page = await g.page(`${srv.url}/page`);
    const origin = await page.evaluate(() => { window.__marker = 42; return performance.timeOrigin; });
    await g.ui.evaluate(() => window.guppy.tabs.create());
    const b = await t.open(1, 2);
    const own = (await t.active(b)).id;

    await b.evaluate(([from, id]) => window.guppy.tabs.adopt(from, id), [1, X]);
    await until(async () => (await t.active(b)).id === X, 'the tab is active in the second window');
    assert.ok(!(await t.tabs(g.ui)).some((x) => x.id === X), 'gone from the first window');
    assert.equal((await t.active(g.ui)).url, 'guppy://home');
    assert.deepEqual((await t.tabs(b)).map((x) => x.id), [own, X]);
    const views = (await t.state()).webviews;
    assert.equal(views.find((w) => w.label === `tab-${X}`).visible, true);
    assert.equal(views.find((w) => w.label === `tab-${own}`).visible, false);
    assert.equal(await page.evaluate(() => window.__marker), 42, 'the page keeps its JavaScript state');
    assert.equal(await page.evaluate(() => performance.timeOrigin), origin, 'the page was not reloaded');

    await page.evaluate(() => { document.title = 'Moved title'; });
    await until(async () => (await t.active(b)).title === 'Moved title', 'title changes reach the new window');
    assert.ok(!(await t.tabs(g.ui)).some((x) => x.title === 'Moved title'));

    await t.press('ctrl+f', 2);
    await until(async () => (await t.labels()).includes('find-2'), 'Ctrl+F opens the find bar of the new window');
    assert.ok(!(await t.labels()).includes('find-1'));
    await t.press('escape', 2).catch(() => {});

    await invokeIn(g.ui, 'test_foreground', { label: 'win-2' }).catch(() => false);
    await invokeIn(g.ui, 'test_focus', { label: `tab-${X}` });
    const physical = await invokeIn(g.ui, 'test_keys', { chord: 'ctrl+t' }).then(() => true, () => false);
    if (physical) await until(async () => (await t.tabs(b)).length === 3, 'the shortcut observer follows the moved view');
    else console.log('SendInput blocked (locked desktop): physical arrival of the shortcut is not verified');

    const active = (await t.active(b)).id;
    await t.press('ctrl+w', 2);
    await until(async () => !(await t.tabs(b)).some((x) => x.id === active), 'Ctrl+W closes the active tab of the new window');
    if (active === X) await until(async () => !(await t.labels()).includes(`tab-${X}`), 'the closed tab view is destroyed');
    assert.ok((await t.tabs(g.ui)).length >= 1);
    assert.equal(await invokeIn(b, 'window_id'), 2);

    await assert.rejects(invokeIn(b, 'tabs_adopt', { sourceWindowId: 1, id: 99999 }), /unknown source tab/);
    await assert.rejects(invokeIn(b, 'tabs_adopt', { sourceWindowId: 2, id: own }), /unknown source tab/);
    await assert.rejects(invokeIn(b, 'tabs_adopt', { sourceWindowId: 101, id: 1 }), /unknown source tab/);
    await assert.rejects(invokeIn(b, 'tabs_detach', { id: 99999, x: 10, y: 10 }), /Unknown tab/);
  } finally {
    await g.close();
    srv.close();
  }
});

test('detaching opens a window at the pointer clamped to the work area; moving the only tab closes its window', { timeout: 300000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = tools(g);
  try {
    await t.ready(g.ui);
    await t.go(g.ui, `${srv.url}/a`, 'Page a');
    const X = (await t.active(g.ui)).id;
    const page = await g.page(`${srv.url}/a`);
    await page.evaluate(() => { window.__marker = 7; });
    await g.ui.evaluate(() => window.guppy.tabs.create());
    const { work, scale } = await t.state().then((s) => ({ work: s.work, scale: s.scale }));
    const slack = 16;
    const inside = (outer) => outer.x >= work.x - slack && outer.y >= work.y - slack && outer.x + outer.width <= work.x + work.width + slack && outer.y + outer.height <= work.y + work.height + slack;

    await g.ui.evaluate(([id, x, y]) => window.guppy.tabs.detach(id, x, y), [X, 120, 90]);
    const c = await until(() => t.uiPage(2), 'the new window interface');
    await until(async () => (await t.active(c))?.id === X && (await t.active(c)).title === 'Page a', 'the tab is shown in the new window');
    assert.equal((await t.tabs(c)).length, 1, 'no extra home tab');
    assert.ok(!(await t.tabs(g.ui)).some((x) => x.id === X));
    assert.equal(await page.evaluate(() => window.__marker), 7, 'the page was not reloaded');
    const outer = (await t.state('win-2')).outer;
    const wanted = (point, from, size, space) => Math.min(Math.max(point * scale, from), from + space - size);
    assert.ok(Math.abs(outer.x - wanted(120, work.x, outer.width, work.width)) <= slack, JSON.stringify([outer, work, scale]));
    assert.ok(Math.abs(outer.y - wanted(90, work.y, outer.height, work.height)) <= slack, JSON.stringify([outer, work, scale]));
    assert.ok(inside(outer));

    await c.evaluate(([id, x, y]) => window.guppy.tabs.detach(id, x, y), [X, 19000, 19000]).catch(() => {});
    await until(async () => (await t.state()).windows.includes('win-3') && !(await t.state()).windows.includes('win-2'), 'window 2 closed, window 3 open');
    const d = await until(() => t.uiPage(3), 'the third window interface');
    await until(async () => (await t.active(d))?.id === X, 'the tab is in the third window');
    const far = (await t.state('win-3')).outer;
    assert.ok(inside(far), JSON.stringify([far, work]));
    assert.ok(far.x > work.x + work.width / 4 || work.width < far.width * 1.5, 'the window sits near the far corner');
    assert.equal(await page.evaluate(() => window.__marker), 7);
    await until(async () => !(await t.labels()).some((l) => ['ui-2', 'find-2'].includes(l)), 'the closed window views are released');

    await assert.rejects(invokeIn(d, 'tabs_detach', { id: X, x: 1e9, y: 0 }), /invalid/);
    await assert.rejects(invokeIn(d, 'tabs_detach', { id: X, x: 1.5, y: 0 }), /invalid/);
  } finally {
    await g.close();
    srv.close();
  }
});

test('a download started after the move is saved while the tab lives in the arrival window', { timeout: 240000 }, async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-move-'));
  const web = http.createServer((request, response) => {
    if (request.url === '/dl') {
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="moved.txt"' });
      return response.end('after the move');
    }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end('<!doctype html><title>Page dl</title><h1>dl</h1>');
  });
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  const origin = `127.0.0.1:${web.address().port}`;
  const g = await launchRaw({ language: 'en', env: { GUPPY_DOWNLOADS_DIR: folder } });
  try {
    const list = () => g.evaluate('window.guppy.tabs.list()');
    await until(async () => (await list()).find((x) => x.active)?.title === 'Home', 'home');
    const [first] = await list();
    await g.invoke('nav_go', { id: first.id, input: `http://${origin}/` });
    await until(async () => (await list())[0].title === 'Page dl', 'page loaded');
    await g.invoke('tabs_create', {});
    assert.equal(await g.invoke('test_shortcut', { chord: 'ctrl+n', window: 1 }), true);
    const second = await until(async () => {
      for (const target of (await (await fetch(`http://127.0.0.1:${g.port}/json`)).json()).filter((x) => x.type === 'page' && x.url.includes('tauri.localhost'))) {
        const page = await attach(target);
        if (await page.evaluate('window.__TAURI__.core.invoke("window_id")').catch(() => 0) === 2) return page;
        page.socket.close();
      }
      return null;
    }, 'second window interface');
    await second.evaluate(`window.guppy.tabs.adopt(1, ${first.id})`);
    await until(async () => (await second.evaluate('window.guppy.tabs.list()')).some((x) => x.id === first.id && x.active), 'the tab moved');
    const page = await g.page(`${origin}/`);
    await page.evaluate("location.href = '/dl'");
    assert.equal(await until(() => fs.existsSync(path.join(folder, 'moved.txt')) && fs.readFileSync(path.join(folder, 'moved.txt'), 'utf8'), 'the download is saved'), 'after the move');
    second.socket.close();
  } finally {
    await g.close();
    web.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('tab menu: move to a new window or to another window, French labels, keyboard move inside the bar', { timeout: 300000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'fr' });
  const t = tools(g);
  try {
    await t.ready(g.ui);
    await t.go(g.ui, `${srv.url}/a`, 'Page a');
    const X = (await t.active(g.ui)).id;
    await g.ui.evaluate(() => window.guppy.tabs.create());
    const menu = async (page, id) => {
      await invokeIn(g.ui, 'test_context_menu');
      await page.evaluate(([tab, x, y]) => window.guppy.tabs.menu(tab, x, y), [id, 40, 20]);
      return until(async () => (await invokeIn(g.ui, 'test_context_menu'))?.entries, 'tab menu');
    };

    let entries = await menu(g.ui, X);
    assert.deepEqual(entries.at(-1), { type: 'item', id: 'tab.moveToNewWindow', label: FR['tabs.moveToNewWindow'], accel: null, checked: null, enabled: true });
    assert.ok(!entries.some((e) => e.type === 'submenu'), 'no "move to window" with a single window');

    const b = await t.open(1, 2);
    await t.go(b, `${srv.url}/b`, 'Page b');
    entries = await menu(g.ui, X);
    const sub = entries.at(-1);
    assert.equal(sub.type, 'submenu');
    assert.equal(sub.label, FR['tabs.moveToWindow']);
    assert.deepEqual(sub.items.map((i) => [i.id, i.label]), [['tab.moveToWindow:2', 'Page b']]);
    await invokeIn(g.ui, 'test_context_pick', { id: 'tab.moveToWindow:2' });
    await until(async () => (await t.active(b))?.id === X, 'the tab moved to window 2');

    const order = async () => (await t.tabs(b)).map((x) => x.id);
    const [own] = await order();
    assert.deepEqual(await order(), [own, X]);
    await t.press('ctrl+shift+pagedown', 2);
    await sleep(300);
    assert.deepEqual(await order(), [own, X], 'already last');
    await t.press('ctrl+shift+pageup', 2);
    await until(async () => (await order())[0] === X, 'moved left');
    assert.equal((await t.active(b)).id, X, 'the moved tab stays active');
    await t.press('ctrl+shift+pagedown', 2);
    await until(async () => (await order())[1] === X, 'moved right');

    entries = await menu(b, X);
    assert.deepEqual(entries.at(-1).items.map((x) => x.id), ['tab.moveToWindow:1']);
    await invokeIn(g.ui, 'test_context_pick', { id: 'tab.moveToNewWindow' });
    const c = await until(() => t.uiPage(3), 'third window interface');
    await until(async () => (await t.active(c))?.id === X, 'the tab arrived in the new window');
    assert.equal((await t.tabs(b)).length, 1);
    assert.equal((await t.tabs(g.ui)).length, 1);
  } finally {
    await g.close();
    srv.close();
  }
});

test('a download in progress and an open login dialog do not stop a tab from moving', { timeout: 300000 }, async () => {
  const srv = await startSlowServer({ size: 1024 * 1024, chunks: 20, interval: 200 });
  const auth = await startAuthServer();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-move-dl-'));
  const g = await launchRaw({ language: 'en', env: { GUPPY_DOWNLOADS_DIR: folder } });
  const sockets = [];
  try {
    const list = (page = g) => page.evaluate('window.guppy.tabs.list()');
    const downloads = () => g.invoke('test_downloads');
    const dialogs = async () => (await (await fetch(`http://127.0.0.1:${g.port}/json`)).json()).filter((x) => x.url.includes('auth.html')).length;
    await until(async () => (await list()).find((x) => x.active)?.title === 'Home', 'home');
    const [X] = await list();
    await g.invoke('tabs_create', {});
    await g.invoke('nav_go', { id: X.id, input: `${srv.url}/slow.bin` });
    const first = await until(async () => (await downloads()).find((e) => e.name === 'slow.bin' && e.receivedBytes > 0), 'download started');

    assert.equal(await g.invoke('test_shortcut', { chord: 'ctrl+n', window: 1 }), true);
    const second = await until(async () => {
      for (const target of (await (await fetch(`http://127.0.0.1:${g.port}/json`)).json()).filter((x) => x.type === 'page' && x.url.includes('tauri.localhost'))) {
        const page = await attach(target);
        if (await page.evaluate('window.__TAURI__.core.invoke("window_id")').catch(() => 0) === 2) return page;
        page.socket.close();
      }
      return null;
    }, 'second window interface');
    sockets.push(second.socket);
    await second.evaluate(`window.guppy.tabs.adopt(1, ${X.id})`);
    await until(async () => (await list(second)).some((x) => x.id === X.id && x.active), 'the download tab moved');
    const later = await until(async () => { const e = (await downloads()).find((x) => x.name === 'slow.bin'); return e.receivedBytes > first.receivedBytes && e; }, 'progress continues after the move');
    assert.equal(later.state, 'progressing');
    await until(async () => (await downloads()).find((x) => x.name === 'slow.bin').state === 'completed', 'the download completes', 40000);
    assert.equal(sha(path.join(folder, 'slow.bin')), srv.hash);

    const Y = await g.invoke('tabs_create', { url: `${auth.url}/` });
    await until(async () => (await dialogs()) === 1, 'login dialog');
    await second.evaluate(`window.guppy.tabs.adopt(1, ${Y})`);
    await until(async () => (await list(second)).some((x) => x.id === Y && x.active), 'the auth tab moved');
    await until(async () => (await dialogs()) === 0, 'dialog closed');
    await until(async () => { const tab = (await list(second)).find((x) => x.id === Y); return tab && !tab.loading; }, 'tab settled after cancel');
  } finally {
    for (const socket of sockets) try { socket.close(); } catch {}
    await g.close();
    await srv.close();
    await auth.close?.();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

const MIME = 'application/x-guppy-tab';
const dragEv = (page, type, o = {}) => page.evaluate(([type, o, MIME]) => {
  if (o.payload !== undefined || type === 'dragstart') {
    const dt = new DataTransfer(); let eff = 'none';
    Object.defineProperty(dt, 'dropEffect', { get: () => eff, set: (v) => { eff = v; } });
    if (o.payload !== undefined) dt.setData(MIME, o.payload);
    window.__dt = dt;
  }
  if (o.effect) window.__dt.dropEffect = o.effect;
  const tabs = document.querySelectorAll('#tabs .tab');
  const target = o.tab !== undefined ? tabs[o.tab] : document.getElementById('tabbar');
  const r = tabs[o.at ?? o.tab ?? 0].getBoundingClientRect();
  target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: window.__dt, clientX: r.left + r.width * (o.side ? 0.75 : 0.25), clientY: o.y ?? r.top + 5, screenX: o.sx ?? 0, screenY: o.sy ?? 0 }));
  return { effect: window.__dt.dropEffect, payload: window.__dt.getData(MIME), marks: [...document.querySelectorAll('#tabs .tab')].map((t) => (t.classList.contains('drop-before') ? 'B' : t.classList.contains('drop-after') ? 'A' : '-')).join('') };
}, [type, o, MIME]);

test('mouse drag between windows: detach, attach at an index, cancel, lone tab', { timeout: 300000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = tools(g);
  const count = async () => (await t.state()).windows.length;
  try {
    const a = g.ui;
    await t.ready(a);
    await t.go(a, `${srv.url}/a`, 'Page a');
    const X = (await t.active(a)).id;
    const page = await g.page(`${srv.url}/a`);
    await page.evaluate(() => { window.__kept = 11; });
    await a.evaluate(() => window.guppy.tabs.create());
    await a.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await t.tabs(a)).length === 3, 'A has 3 tabs');
    const { work, scale } = await t.state().then((s) => ({ work: s.work, scale: s.scale }));
    const slack = 16;
    const OUT = 300;

    const start = await dragEv(a, 'dragstart', { tab: 0 });
    assert.deepEqual(JSON.parse(start.payload), { windowId: 1, tabId: X }, 'the payload names the window and the tab');

    await a.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await dragEv(a, 'dragend', { tab: 0, y: OUT, sx: 50, sy: 50 });
    await sleep(500);
    assert.equal(await count(), 1, 'cancelled drag: no new window');
    assert.equal((await t.tabs(a)).length, 3);

    await dragEv(a, 'dragstart', { tab: 0 });
    assert.equal((await dragEv(a, 'dragover', { at: 2, side: 1 })).effect, 'move');
    await dragEv(a, 'drop', {});
    await dragEv(a, 'dragend', { tab: 0, y: OUT, effect: 'move' });
    await until(async () => (await t.tabs(a)).at(-1).id === X, 'dropped on the origin bar: reordered');
    await dragEv(a, 'dragstart', { tab: 0 });
    await dragEv(a, 'dragend', { tab: 0, y: 10 });
    await sleep(500);
    assert.equal(await count(), 1, 'released inside the bar: no new window');
    assert.equal((await t.tabs(a)).at(-1).id, X);

    await dragEv(a, 'dragstart', { tab: 2 });
    await dragEv(a, 'dragend', { tab: 2, y: OUT, sx: 160, sy: 110 });
    const c = await until(() => t.uiPage(2), 'the new window interface');
    await until(async () => (await t.active(c))?.id === X && (await t.active(c)).title === 'Page a', 'the tab is shown in the new window');
    const outer = (await t.state('win-2')).outer;
    const wanted = (point, from, size, space) => Math.min(Math.max(point * scale, from), from + space - size);
    assert.ok(Math.abs(outer.x - wanted(160, work.x, outer.width, work.width)) <= slack, JSON.stringify([outer, work, scale]));
    assert.ok(Math.abs(outer.y - wanted(110, work.y, outer.height, work.height)) <= slack, JSON.stringify([outer, work, scale]));
    assert.equal((await t.tabs(c)).length, 1);
    assert.equal((await t.tabs(a)).length, 2);
    assert.equal(await page.evaluate(() => window.__kept), 11, 'page not reloaded');

    await dragEv(c, 'dragstart', { tab: 0 });
    await dragEv(c, 'dragend', { tab: 0, y: OUT, sx: 300, sy: 200 });
    await sleep(600);
    assert.equal(await count(), 2, 'a lone tab stays: no twin window');
    assert.equal((await t.active(c)).id, X);

    await c.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await t.tabs(c)).length === 2, 'C has 2 tabs');
    const cTabs = (await t.tabs(c)).map((x) => x.id);
    const Y = (await t.tabs(a))[0].id;
    const payload = (await dragEv(a, 'dragstart', { tab: 0 })).payload;
    assert.equal(JSON.parse(payload).tabId, Y);
    const hover = await dragEv(c, 'dragover', { payload, at: 1, side: 0 });
    assert.equal(hover.effect, 'move');
    assert.equal(hover.marks, '-B', 'insertion bar before the 2nd tab');
    await g.screenshot('tauri-m120-hover-a', a);
    await g.screenshot('tauri-m120-hover-c', c);
    assert.equal((await dragEv(c, 'dragleave', {})).marks, '--', 'insertion bar cleared when the pointer leaves');
    await dragEv(c, 'dragover', { at: 1, side: 0 });
    await dragEv(c, 'drop', {});
    await until(async () => (await t.tabs(c)).map((x) => x.id).join() === [cTabs[0], Y, cTabs[1]].join(), 'tab inserted at index 1');
    assert.equal((await t.active(c)).id, Y);
    await dragEv(a, 'dragend', { tab: 0, y: OUT, effect: 'move' });
    await until(async () => (await t.tabs(a)).length === 1, 'tab left A');
    assert.equal(await count(), 2);

    await dragEv(c, 'dragover', { payload: 'not json', at: 0 });
    await dragEv(c, 'drop', {});
    await dragEv(c, 'dragover', { payload: JSON.stringify({ windowId: 2, tabId: X }), at: 0 });
    await dragEv(c, 'drop', {});
    await dragEv(c, 'dragover', { payload: JSON.stringify({ windowId: 1, tabId: 99999 }), at: 0 });
    await dragEv(c, 'drop', {});
    await sleep(500);
    assert.equal((await t.tabs(c)).length, 3, 'unusable drops are ignored');
    assert.equal(await count(), 2);

    const last = (await t.tabs(a))[0].id;
    const p2 = (await dragEv(a, 'dragstart', { tab: 0 })).payload;
    await dragEv(c, 'dragover', { payload: p2, at: 2, side: 1 });
    await dragEv(c, 'drop', {});
    await until(async () => (await t.tabs(c)).at(-1).id === last, 'tab appended at the end');
    await dragEv(a, 'dragend', { tab: 0, y: OUT, effect: 'move' }).catch(() => {});
    await until(async () => (await invokeIn(c, 'test_state')).windows.length === 1, 'A closed with its last tab');
    assert.equal(await page.evaluate(() => window.__kept), 11, 'page still not reloaded');
  } finally {
    await g.close();
    srv.close();
  }
});

test('a sleeping tab wakes when it is moved to another window, by adoption or by detaching', { timeout: 300000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en', env: { GUPPY_DISCARD_MS: '1500' } });
  const t = tools(g);
  try {
    await t.ready(g.ui);
    const b = await t.open(1, 2);
    const ids = [];
    for (const n of [1, 2, 3]) ids.push(await invokeIn(b, 'tabs_create', { url: `${srv.url}/sleeper${n}` }));
    await until(async () => (await t.tabs(b)).filter((x) => x.discarded).length >= 2, 'two tabs sleep', 25000);
    const sleepers = (await t.tabs(b)).filter((x) => x.discarded && !x.active).map((x) => x.id);
    const woken = async (id, label) => {
      const tab = await until(async () => { const x = (await t.tabs(label === 'adopt' ? g.ui : await t.uiPage(3))).find((y) => y.id === id); return x?.active && !x.discarded && x; }, `${label}: the moved tab is awake`);
      await until(async () => (await t.labels()).includes(`tab-${id}`), `${label}: the moved tab has its view`);
      return tab;
    };
    await invokeIn(g.ui, 'tabs_adopt', { sourceWindowId: 2, id: sleepers[0], index: 0 });
    await woken(sleepers[0], 'adopt');
    await invokeIn(b, 'tabs_detach', { id: sleepers[1], x: 300, y: 300 });
    await until(() => t.uiPage(3), 'the detached window');
    await woken(sleepers[1], 'detach');
  } finally {
    await g.close();
    srv.close();
  }
});

test('closing a window drops its running download and the half-written file', { timeout: 240000 }, async () => {
  const slow = await startSlowServer({ size: 4 * 1024 * 1024, chunks: 40, interval: 250 });
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-closedl-'));
  const g = await launchRaw({ language: 'en', env: { GUPPY_DOWNLOADS_DIR: folder } });
  try {
    const downloads = () => g.invoke('test_downloads');
    await until(async () => (await g.evaluate('window.guppy.tabs.list()')).find((x) => x.active)?.title === 'Home', 'home');
    assert.equal(await g.invoke('test_shortcut', { chord: 'ctrl+n', window: 1 }), true);
    const second = await until(async () => {
      for (const target of (await (await fetch(`http://127.0.0.1:${g.port}/json`)).json()).filter((x) => x.type === 'page' && x.url.includes('tauri.localhost'))) {
        const page = await attach(target);
        if (await page.evaluate('window.__TAURI__.core.invoke("window_id")').catch(() => 0) === 2) return page;
        page.socket.close();
      }
      return null;
    }, 'second window interface');
    const { id } = (await until(async () => (await second.evaluate('window.guppy.tabs.list()'))[0]?.title === 'Home' && (await second.evaluate('window.guppy.tabs.list()')), 'second home'))[0];
    await second.evaluate(`window.__TAURI__.core.invoke('nav_go', { id: ${id}, input: '${slow.url}/slow.bin' })`);
    await until(async () => (await downloads()).find((e) => e.name === 'slow.bin' && e.receivedBytes > 0), 'the download progresses');
    assert.ok(fs.existsSync(path.join(folder, 'slow.bin')));
    await g.invoke('test_window', { action: 'close', window: 'win-2' });
    const entry = await until(async () => (await downloads()).find((e) => e.name === 'slow.bin' && e.state === 'interrupted'), 'the entry is interrupted');
    assert.ok(entry.endedAt);
    await until(async () => !fs.existsSync(path.join(folder, 'slow.bin')), 'the partial file is deleted', 20000);
    second.socket.close();
  } finally {
    await g.close();
    slow.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
