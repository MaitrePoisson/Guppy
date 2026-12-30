// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { launchApp } = require('../helpers/launch');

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
  const hits = {};
  const server = http.createServer((request, response) => {
    hits[request.url] = (hits[request.url] || 0) + 1;
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.setHeader('cache-control', 'no-store');
    response.end(`<!doctype html><title>Page ${request.url.slice(1)}</title><body style="margin:0"><h1>${request.url}</h1><script>addEventListener('keydown',(e)=>{(window.__keys=window.__keys||[]).push(e.key)},true)</script></body>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, hits, close: () => server.closeAllConnections() || server.close() })));
}

const api = (g) => {
  const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
  const list = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const active = async () => (await list()).find((t) => t.active);
  const press = async (chord) => {
    assert.equal(await invoke('test_shortcut', { chord }), true, `${chord} is bound`);
  };
  return { invoke, list, active, press };
};

async function ready(t) {
  await until(async () => { const tab = (await t.list())[0]; return tab && tab.title === 'Home' && !tab.loading; }, 'initial tab');
}

async function go(t, url, title) {
  await t.invoke('nav_go', { id: (await t.active()).id, input: url });
  await until(async () => { const tab = await t.active(); return tab.url === url && tab.title === title && !tab.loading; }, `navigation to ${url}`);
}

test('tab shortcuts: new, close, cycle, n-th, last, reopen', { timeout: 180000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await ready(t);
    await go(t, `${srv.url}/a`, 'Page a');
    await t.press('ctrl+t');
    await until(async () => (await t.list()).length === 2 && (await t.active()).title === 'Home', 'Ctrl+T');
    await go(t, `${srv.url}/b`, 'Page b');
    await t.press('ctrl+t');
    await until(async () => (await t.list()).length === 3 && (await t.active()).title === 'Home', 'third tab');
    const [a, b, c] = (await t.list()).map((x) => x.id);

    await t.press('ctrl+tab');
    await until(async () => (await t.active()).id === a, 'Ctrl+Tab wraps to the first tab');
    await t.press('ctrl+shift+tab');
    await until(async () => (await t.active()).id === c, 'Ctrl+Shift+Tab wraps to the last tab');
    await t.press('ctrl+shift+tab');
    await until(async () => (await t.active()).id === b, 'Ctrl+Shift+Tab');

    await t.press('ctrl+1');
    await until(async () => (await t.active()).id === a, 'Ctrl+1');
    await t.press('ctrl+2');
    await until(async () => (await t.active()).id === b, 'Ctrl+2');
    await t.press('ctrl+9');
    await until(async () => (await t.active()).id === c, 'Ctrl+9 is the last tab');
    await t.press('ctrl+1');
    await until(async () => (await t.active()).id === a, 'back on the first');
    await t.press('ctrl+8');
    await sleep(400);
    assert.equal((await t.active()).id, a, 'Ctrl+8 with 3 tabs keeps the active tab');

    await t.press('ctrl+w');
    await until(async () => (await t.list()).length === 2, 'Ctrl+W');
    await t.press('ctrl+shift+t');
    await until(async () => (await t.list()).length === 3 && (await t.active()).url === `${srv.url}/a`, 'Ctrl+Shift+T reopens the closed page');
    await t.press('ctrl+shift+t');
    await sleep(400);
    assert.equal((await t.list()).length, 3, 'nothing more to reopen');

    for (let i = 0; i < 3; i++) {
      await t.press('ctrl+w');
      await sleep(150);
    }
    await until(async () => (await t.list()).length === 1 && (await t.active()).title === 'Home', 'closing the last tab opens a new home tab');
  } finally {
    await g.close();
    srv.close();
  }
});

test('navigation shortcuts: back, forward, reload, hard reload, F5, omnibox, bookmark', { timeout: 180000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await ready(t);
    await go(t, `${srv.url}/a`, 'Page a');
    await go(t, `${srv.url}/b`, 'Page b');
    await t.press('alt+left');
    await until(async () => (await t.active()).url === `${srv.url}/a`, 'Alt+Left');
    await t.press('alt+right');
    await until(async () => (await t.active()).url === `${srv.url}/b`, 'Alt+Right');

    for (const chord of ['ctrl+r', 'f5', 'ctrl+shift+r', 'ctrl+f5']) {
      const before = srv.hits['/b'];
      await t.press(chord);
      await until(() => srv.hits['/b'] === before + 1, chord);
      await until(async () => !(await t.active()).loading, `${chord} done`);
    }

    await t.press('ctrl+d');
    await until(async () => (await t.active()).bookmarked, 'Ctrl+D adds the bookmark');
    await t.press('ctrl+d');
    await until(async () => !(await t.active()).bookmarked, 'Ctrl+D removes it');

    const focused = () => g.ui.evaluate(() => document.activeElement.id);
    await g.ui.evaluate(() => document.activeElement.blur());
    await t.press('ctrl+l');
    await until(async () => (await focused()) === 'omnibox', 'Ctrl+L focuses the omnibox');
    assert.equal(await g.ui.evaluate(() => document.activeElement.selectionEnd > document.activeElement.selectionStart), true, 'the address is selected');
  } finally {
    await g.close();
    srv.close();
  }
});

test('zoom and full screen shortcuts', { timeout: 180000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await ready(t);
    await go(t, `${srv.url}/z`, 'Page z');
    const page = await g.page(`${srv.url}/z`);
    const ratio = async () => Math.round((await page.evaluate(() => window.devicePixelRatio)) * 100) / 100;
    const base = await ratio();
    await t.press('ctrl+plus');
    await until(async () => (await ratio()) > base, 'Ctrl++ zooms in');
    await t.press('ctrl+shift+plus');
    await until(async () => Math.abs((await ratio()) / base - 1.2) < 0.02, 'Ctrl+Shift+= (azerty) zooms in again');
    await t.press('ctrl+minus');
    await until(async () => Math.abs((await ratio()) / base - 1.1) < 0.02, 'Ctrl+- zooms out');
    for (let i = 0; i < 40; i++) await t.press('ctrl+plus');
    await until(async () => Math.abs((await ratio()) / base - 5) < 0.08, 'zoom is bounded at 500%');
    for (let i = 0; i < 60; i++) await t.press('ctrl+minus');
    await until(async () => Math.abs((await ratio()) / base - 0.3) < 0.02, 'zoom is bounded at 30%');
    await t.press('ctrl+0');
    await until(async () => Math.abs((await ratio()) / base - 1) < 0.02, 'Ctrl+0 resets');

    const fullscreen = async () => (await t.invoke('test_state')).fullscreen;
    assert.equal(await fullscreen(), false);
    await t.press('f11');
    await until(async () => (await fullscreen()) === true, 'F11 enters full screen');
    await t.press('f11');
    await until(async () => (await fullscreen()) === false, 'F11 leaves full screen');
  } finally {
    await g.close();
    srv.close();
  }
});

test('shortcuts reach the app from the interface and the tabs, never from the wrong place', { timeout: 180000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await ready(t);
    for (const chord of ['ctrl+alt+t', 'ctrl+q', 'a', 'shift+tab', 'ctrl+shift+9']) {
      assert.equal(await t.invoke('test_shortcut', { chord }), false, `${chord} is not bound`);
    }
    await go(t, `${srv.url}/k`, 'Page k');
    const page = await g.page(`${srv.url}/k`);
    await t.invoke('test_foreground').catch(() => false);
    await t.invoke('test_focus', { label: `tab-${(await t.active()).id}` });
    const physical = await t.invoke('test_keys', { chord: 'ctrl+t' }).then(() => true, () => false);
    if (!physical) {
      console.log('SendInput blocked (locked desktop): physical arrival of the shortcuts is not verified');
      return;
    }
    await until(async () => (await t.list()).length === 2, 'Ctrl+T typed in a web page opens a tab');
    assert.deepEqual(await page.evaluate(() => (window.__keys || []).filter((key) => key !== 'Control')).catch(() => []), [], 'the page never saw the shortcut');
  } finally {
    await g.close();
    srv.close();
  }
});

test('remaining shortcuts: history, downloads, bookmark manager, bar toggle, inspector, DevTools', { timeout: 180000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await ready(t);
    await go(t, `${srv.url}/a`, 'Page a');
    for (const [chord, url] of [['ctrl+h', 'guppy://history'], ['ctrl+j', 'guppy://downloads'], ['ctrl+shift+o', 'guppy://bookmarks']]) {
      await t.press(chord);
      await until(async () => (await t.active()).url === url, `${chord} opens ${url}`);
      const count = (await t.list()).length;
      await t.press(chord);
      await sleep(400);
      assert.equal((await t.list()).length, count, `${chord} reuses the open tab`);
      assert.equal((await t.active()).url, url);
    }
    const bar = () => t.invoke('settings_get').then((s) => s.bookmarksBar);
    assert.equal(await bar(), false);
    await t.press('ctrl+shift+b');
    await until(bar, 'Ctrl+Shift+B shows the bar');
    await t.press('ctrl+shift+b');
    await until(async () => !(await bar()), 'Ctrl+Shift+B hides the bar');

    await go(t, `${srv.url}/b`, 'Page b');
    const devtools = async () => (await (await fetch(`http://127.0.0.1:${g.port}/json/list`)).json()).some((x) => x.url.startsWith('devtools:'));
    const inspector = async () => (await t.invoke('test_state')).webviews.some((w) => w.label === 'devtools-1');
    await t.press('f12');
    await until(inspector, 'F12 opens the inspector');
    assert.equal(await devtools(), false, 'F12 does not open the native DevTools');
    await t.press('f12');
    await until(async () => !(await inspector()), 'F12 closes the inspector');
    await t.press('ctrl+shift+i');
    await until(devtools, 'Ctrl+Shift+I opens the native DevTools');
    assert.equal(await inspector(), false, 'Ctrl+Shift+I leaves the inspector closed');
  } finally {
    await g.close();
    srv.close();
  }
});

test('three-dot menu: entries in the language, same actions as the shortcuts, coordinates validated', { timeout: 180000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await ready(t);
    const labels = (entries) => entries.flatMap((e) => (e.type === 'item' ? [e.label] : e.type === 'submenu' ? [e.label, ...labels(e.items)] : []));
    const en = labels(await t.invoke('test_menu'));
    for (const l of ['New Tab', 'New Private Window', 'History', 'Downloads', 'Settings', 'Zoom', 'Full Screen', 'Show Bookmarks Bar', 'Reader View']) assert.ok(en.includes(l), `entry ${l} in ${en}`);

    await t.invoke('settings_set', { patch: { language: 'fr' } });
    await until(async () => labels(await t.invoke('test_menu')).includes('Nouvel onglet'), 'menu rebuilt in French');
    const fr = labels(await t.invoke('test_menu'));
    for (const l of ['Nouvelle fen\u00eatre priv\u00e9e', 'Historique', 'T\u00e9l\u00e9chargements', 'Param\u00e8tres', 'Zoom', 'Plein \u00e9cran', 'Mode lecture']) assert.ok(fr.includes(l), `entry ${l} in ${fr}`);
    assert.ok(fr.every((l) => !/^(New Tab|History|Downloads|Settings|Full Screen)$/.test(l)), 'no English label');

    await t.invoke('settings_set', { patch: { language: 'en', bookmarksBar: true } });
    await until(async () => labels(await t.invoke('test_menu')).includes('Hide Bookmarks Bar'), 'entry follows the bar state');

    await assert.rejects(g.ui.evaluate(() => window.guppy.ui.menuToggle(-1, 0)), /invalid coordinates/);
    await assert.rejects(g.ui.evaluate(() => window.guppy.ui.menuToggle(0, 1e9)));

    const overlay = () => g.pages().find((p) => p.url().includes('menu.html'));
    const toggle = () => g.ui.evaluate(() => document.getElementById('menu').click());
    const opened = () => until(async () => (await t.invoke('test_menu_is_open')) && overlay(), 'menu overlay open');
    const closed = (label) => until(async () => !(await t.invoke('test_menu_is_open')) && !overlay(), label);

    await toggle();
    const page = await opened();
    await until(() => page.evaluate(() => document.querySelectorAll('[role=menuitem]').length === 17), 'seventeen entries drawn');
    assert.equal(await page.evaluate(() => document.querySelector('[role=menu]').getAttribute('aria-label')), 'Application menu');
    assert.match(await page.evaluate(() => document.body.innerText), /Hide Bookmarks Bar/);
    await g.screenshot('menu-overlay', page);
    const look = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.group > .item, .zoom')].map((n) => Math.round(n.getBoundingClientRect().height));
      const icons = [...document.querySelectorAll('.item > .ico, .zoom .name > .ico')].map((n) => Math.round(n.getBoundingClientRect().width) + 'x' + Math.round(n.getBoundingClientRect().height));
      const card = document.getElementById('menu');
      return { rows, icons, groups: document.querySelectorAll('.group').length, accel: getComputedStyle(document.querySelector('.accel')).color, text: getComputedStyle(document.body).color, zoom: document.querySelectorAll('.zoom [role=menuitem]').length, overflow: card.scrollHeight > card.clientHeight || card.scrollWidth > card.clientWidth ? [card.scrollHeight, card.clientHeight, card.scrollWidth, card.clientWidth].join() : false };
    });
    assert.equal(new Set(look.rows).size, 1, 'every row has the same height');
    assert.equal(look.icons.length, 17 + 1, 'an icon per entry and one for the Zoom name');
    assert.equal(new Set(look.icons).size, 1, 'icons share one size');
    assert.equal(look.groups, 4);
    assert.equal(look.zoom, 3);
    assert.notEqual(look.accel, look.text, 'shortcuts are greyed');
    assert.equal(look.overflow, false, 'nothing overflows in English');
    const focused = () => page.evaluate(() => document.activeElement.dataset.id || document.activeElement.id);
    for (const [key, id] of [['ArrowDown', 'newTab'], ['ArrowUp', 'settings'], ['Home', 'newTab'], ['End', 'settings'], ['Tab', 'newTab'], ['Shift+Tab', 'settings'], ['d', 'downloads'], ['d', 'devtools'], ['h', 'bookmarksBar'], ['h', 'history']]) {
      await page.keyboard.press(key);
      assert.equal(await focused(), id, `${key} focuses ${id}`);
    }
    await page.evaluate(() => document.querySelector('[data-id=zoomOut]').focus());
    await page.keyboard.press('ArrowRight');
    assert.equal(await focused(), 'zoomReset', 'Right moves inside the Zoom row');
    const state = await t.invoke('test_state');
    const box = state.webviews.find((w) => w.label === 'menu-1');
    const button = await g.ui.evaluate(() => { const r = document.getElementById('menu').getBoundingClientRect(); return { right: r.right, bottom: r.bottom }; });
    assert.ok(Math.abs((box.x + box.width) / state.scale - button.right) <= 1.5, 'right edge on the button');
    assert.ok(box.y / state.scale >= button.bottom && box.y / state.scale - button.bottom <= 8, 'just under the button');
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= state.mainSize.width + 1 && box.y + box.height <= state.mainSize.height + 1, 'inside the window');
    await toggle();
    await closed('a second click closes it');

    await toggle();
    await opened();
    await t.invoke('test_menu_close');
    await closed('closed by the host');

    await toggle();
    const escaped = await opened();
    await until(() => escaped.evaluate(() => document.activeElement.id === 'menu'), 'menu focused');
    await escaped.keyboard.press('Escape');
    await closed('Escape closes it');
    await until(() => g.ui.evaluate(() => document.activeElement.id === 'menu'), 'Escape gives the focus back to the button');

    await toggle();
    await opened();
    await t.invoke('test_focus', { label: `tab-${(await t.active()).id}` });
    await closed('a focus taken by the page closes it');
    await sleep(500);

    for (const [chord, name] of [['ctrl+k', 'palette.html'], ['ctrl+f', 'find.html']]) {
      await toggle();
      await opened();
      await t.press(chord);
      await until(async () => !(await t.invoke('test_menu_is_open')) && g.pages().some((p) => p.url().includes(name)), `${chord} closes the menu and opens its own overlay`);
      await toggle();
      await opened();
      assert.equal(g.pages().some((p) => p.url().includes(name)), false, `the menu closes ${name}`);
      await toggle();
      await closed('closed again');
    }

    await toggle();
    await opened();
    await t.press('ctrl+t');
    await closed('a new tab closes it');
    await until(async () => (await t.list()).length === 2, 'tab created');
    await toggle();
    await opened();
    await t.press('ctrl+1');
    await closed('a tab change closes it');
    await t.press('ctrl+w');
    await until(async () => (await t.list()).length === 1, 'tab closed');

    await toggle();
    await opened();
    await t.invoke('test_window', { action: 'size', width: 700, height: 500 });
    await closed('a resize closes it');
    await toggle();
    const small = await opened();
    const tight = (await t.invoke('test_state')).webviews.find((w) => w.label === 'menu-1');
    const inner = await t.invoke('test_state');
    assert.ok(tight.x >= 0 && tight.x + tight.width <= inner.mainSize.width + 1 && tight.y + tight.height <= inner.mainSize.height + 1, 'inside a small window');
    await small.evaluate(() => document.querySelector('[data-id=newTab]').click());
    await closed('an entry closes it');
    await until(async () => (await t.list()).length === 2, 'the New Tab entry ran its action');

    await t.invoke('test_menu_pick', { id: 'newTab' });
    await until(async () => (await t.list()).length === 3, 'New tab entry');
    for (const [id, url] of [['history', 'guppy://history'], ['downloads', 'guppy://downloads'], ['bookmarks', 'guppy://bookmarks'], ['settings', 'guppy://settings']]) {
      await t.invoke('test_menu_pick', { id });
      await until(async () => (await t.active()).url === url, `${id} entry`);
    }
    await t.invoke('test_menu_pick', { id: 'bookmarksBar' });
    await until(async () => !(await t.invoke('settings_get')).bookmarksBar, 'bar entry toggles the setting');
    await t.invoke('test_menu_pick', { id: 'fullscreen' });
    await until(async () => (await t.invoke('test_state')).fullscreen, 'full screen entry');
    await t.invoke('test_menu_pick', { id: 'fullscreen' });
    await until(async () => !(await t.invoke('test_state')).fullscreen, 'full screen entry again');
    assert.equal(await t.invoke('test_shortcut', { chord: 'ctrl+alt+r' }), true, 'Ctrl+Alt+R is bound');
    assert.equal(await t.invoke('test_menu_pick', { id: 'reader' }), true);
    assert.equal(await t.invoke('test_menu_pick', { id: 'nope' }), false);
  } finally {
    await g.close();
    srv.close();
  }
});

test('private window: Ctrl+Shift+N and the menu entry open one, Ctrl+N keeps the nature of its window', { timeout: 180000 }, async () => {
  const g = await launchApp({ language: 'en' });
  const t = api(g);
  try {
    await ready(t);
    const isPrivate = async (n) => (await t.invoke('test_state', { window: `win-${n}` })).private;
    const opened = async (n) => until(async () => (await t.invoke('test_state')).windows.includes(`win-${n}`), `window ${n} opened`);
    assert.equal(await isPrivate(1), false);
    await t.press('ctrl+shift+n');
    await opened(2);
    assert.equal(await isPrivate(2), true, 'Ctrl+Shift+N opens a private window');
    await t.invoke('test_menu_pick', { id: 'newPrivateWindow' });
    await opened(3);
    assert.equal(await isPrivate(3), true, 'the menu entry opens a private window');
    assert.equal(await t.invoke('test_shortcut', { chord: 'ctrl+n', window: 2 }), true);
    await opened(4);
    assert.equal(await isPrivate(4), true, 'Ctrl+N from a private window opens a private one');
    assert.equal(await t.invoke('test_shortcut', { chord: 'ctrl+n', window: 1 }), true);
    await opened(5);
    assert.equal(await isPrivate(5), false, 'Ctrl+N from a normal window opens a normal one');
    assert.equal(await isPrivate(1), false);
  } finally {
    await g.close();
  }
});
