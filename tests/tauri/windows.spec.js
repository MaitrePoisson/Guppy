const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');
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
