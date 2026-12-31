// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const escape = (page) => page.keyboard.press('Escape').catch(() => {});

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn().catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

async function start({ settings = {}, history, bookmarks, env } = {}) {
  const hits = [];
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    if (request.url.startsWith('/asset-')) {
      hits.push(request.url);
      response.setHeader('content-type', 'text/plain');
      response.setHeader('cache-control', 'max-age=3600');
      return response.end('asset');
    }
    const title = request.url.startsWith('/zebra-') ? `Zebra ${request.url.slice(7)}` : 'Palette';
    response.end(`<!doctype html><title>${title}</title><body style="margin:0"><p>page</p><input id=f>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-palette-'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ language: 'en', ...settings }));
  if (history) fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify(typeof history === 'function' ? history(url) : history));
  if (bookmarks) fs.writeFileSync(path.join(dir, 'bookmarks.json'), JSON.stringify(typeof bookmarks === 'function' ? bookmarks(url) : bookmarks));
  const g = await launchApp({ language: null, userDataDir: dir, env });
  const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
  const act = async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
  await until(async () => ['Home', 'Accueil'].includes((await act())?.title), 'home');
  const id = (await act()).id;
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, url]);
  await until(async () => { const t = await act(); return t.title === 'Palette' && !t.loading; }, 'page loaded');
  const overlays = () => g.pages().filter((p) => p.url().includes('palette.html'));
  const ready = (count = 1) => until(async () => {
    const pages = overlays();
    if (pages.length !== count) return null;
    const ok = await Promise.all(pages.map((p) => p.evaluate(() => document.activeElement.id === 'q' && document.getElementById('q').placeholder !== '' && !document.documentElement.classList.contains('i18n-pending'))));
    return ok.every(Boolean) ? pages[pages.length - 1] : null;
  }, 'palette open with a focused field');
  const webview = async (label) => (await invoke('test_state')).webviews.find((w) => w.label === label);
  const gone = (label) => until(async () => !(await webview(label)), `${label} closed`);
  const focused = (label) => until(() => invoke('test_has_focus', { label }), `${label} focused`);
  const stop = async () => { await g.close().catch(() => {}); server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { g, id, url, dir, hits, invoke, act, overlays, ready, webview, gone, focused, stop, tab: () => g.pages().find((p) => p.url().startsWith(url)) };
}

test('Ctrl+K opens a centred card with the field focused, Escape and Ctrl+K close it and give the focus back to the page', { timeout: 240000 }, async () => {
  const t = await start({ settings: { theme: 'dark', themeChosen: true } });
  try {
    assert.equal(t.overlays().length, 0);
    assert.equal(await t.invoke('test_shortcut', { chord: 'ctrl+k' }), true);
    const page = await t.ready();
    assert.equal(await page.evaluate(() => document.querySelector('[role=dialog]').getAttribute('aria-label')), 'Command palette');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    assert.equal(await page.evaluate(() => document.getElementById('q').value), '');
    const state = await t.invoke('test_state');
    const { scale, mainSize } = state;
    const card = state.webviews.find((w) => w.label === 'palette-1');
    assert.ok(card.width / scale <= 560.5 && card.width / scale > 400, 'at most 560 wide');
    assert.ok(Math.abs(card.x + card.width / 2 - mainSize.width / 2) <= 2, 'centred');
    assert.equal(await t.invoke('test_hit', { x: (card.x + card.width / 2) / scale, y: (card.y + 20) / scale }), 'palette-1', 'drawn above the page');
    await t.g.screenshot('palette-dark', page);

    await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    await sleep(500);
    assert.equal(t.overlays().length, 0, 'a second Ctrl+K closes it');
    await t.gone('palette-1');
    await t.focused('tab-' + t.id);

    await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    const again = await t.ready();
    await sleep(300);
    assert.equal(t.overlays().length, 1, 'one overlay per window');
    await escape(again);
    await t.gone('palette-1');
    await t.focused('tab-' + t.id);
    assert.equal(await t.tab().evaluate(() => document.title), 'Palette');
  } finally {
    await t.stop();
  }
});

test('Ctrl+K typed in the field closes the palette; Ctrl+K from the address bar returns the focus to it', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    await t.ready();
    const typed = await t.invoke('test_foreground', { label: 'main' }).catch(() => false);
    await t.invoke('test_focus', { label: 'palette-1' });
    const physical = typed && await t.invoke('test_keys', { chord: 'ctrl+k' }).then(() => true, () => false);
    if (!physical) await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    await t.gone('palette-1');
    await t.focused('tab-' + t.id);

    await t.invoke('test_shortcut', { chord: 'ctrl+l' });
    await until(() => t.g.ui.evaluate(() => document.activeElement.id === 'omnibox'), 'address bar focused');
    await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    const page = await t.ready();
    await escape(page);
    await t.gone('palette-1');
    await t.focused('ui-1');
    assert.equal(await t.g.ui.evaluate(() => document.activeElement.id), 'omnibox', 'the address bar keeps its focus');
  } finally {
    await t.stop();
  }
});

test('the card follows the window size and never leaves a 600 by 400 window', { timeout: 240000 }, async () => {
  const t = await start({ history: SEED_HISTORY, bookmarks: SEED_BOOKMARKS });
  try {
    await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    const page = await t.ready();
    const fits = async (width, height) => {
      const { scale } = await t.invoke('test_state');
      const size = (await t.invoke('test_state')).mainSize;
      const card = await t.webview('palette-1');
      return card.x >= 0 && card.y >= 0 && card.width > 0 && card.height > 0 && card.x + card.width <= size.width + 1 && card.y + card.height <= size.height + 1 && Math.abs(size.width / scale - width) <= 2 && Math.abs(size.height / scale - height) <= 2;
    };
    await t.invoke('test_window', { action: 'size', width: 600, height: 400 });
    await until(() => fits(600, 400), 'inside a 600 by 400 window');
    await t.g.screenshot('palette-narrow', page);
    const layout = await page.evaluate(() => { const d = document.documentElement; const l = document.getElementById('list'); const c = document.querySelector('.card'); return { x: d.scrollWidth - d.clientWidth, y: d.scrollHeight - d.clientHeight, cardY: c.scrollHeight - c.clientHeight, scrolls: l.scrollHeight > l.clientHeight, listX: l.scrollWidth - l.clientWidth }; });
    assert.deepEqual(layout, { x: 0, y: 0, cardY: 0, scrolls: true, listX: 0 }, 'nothing overflows, the list scrolls inside the card');
    const narrow = await t.webview('palette-1');
    await t.invoke('test_window', { action: 'size', width: 1100, height: 700 });
    await until(async () => (await t.webview('palette-1')).x > narrow.x && (await t.webview('palette-1')).height > narrow.height && (await fits(1100, 700)), 'follows the growth');
  } finally {
    await t.stop();
  }
});

test('the palette opens in the light theme, each window has its own, and leaving a window closes its palette', { timeout: 240000 }, async () => {
  const t = await start({ settings: { theme: 'light' } });
  try {
    await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    const page = await t.ready();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    await t.g.screenshot('palette-light', page);
    await escape(page);
    await t.gone('palette-1');

    await t.invoke('test_shortcut', { chord: 'ctrl+n' });
    await until(async () => (await t.invoke('test_state')).windows.includes('win-2'), 'second window');
    await until(async () => (await t.webview('ui-2')) && (await t.webview('tab-2')), 'second window views');
    await t.invoke('test_shortcut', { chord: 'ctrl+k', window: 1 });
    await t.ready(1);
    await t.invoke('test_shortcut', { chord: 'ctrl+k', window: 2 });
    await t.gone('palette-1');
    await t.ready(1);
    assert.ok(await t.webview('palette-2'), 'the palette of the window that has the focus stays, the other one closed as the focus left it');
    await t.invoke('test_shortcut', { chord: 'ctrl+k', window: 2 });
    await t.gone('palette-2');
    await t.invoke('test_shortcut', { chord: 'ctrl+k', window: 2 });
    await t.ready(1);
    await t.invoke('test_window', { action: 'close', window: 'win-2' });
    await t.gone('palette-2');
  } finally {
    await t.stop();
  }
});

async function openPalette(t) {
  await t.invoke('test_shortcut', { chord: 'ctrl+k' });
  return t.ready();
}

async function clickOutside(t, where) {
  const { scale } = await t.invoke('test_state');
  const tab = await t.webview('tab-' + t.id);
  const box = (selector) => t.g.ui.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, selector);
  const [x, y] = where === 'page' ? [4, (tab.y + tab.height) / scale - 20] : await box(where === 'tab bar' ? '.tab' : '#omnibox');
  const label = where === 'address bar' ? 'ui-1' : 'tab-' + t.id;
  const clicked = await t.invoke('test_click', { x, y }).then(() => true, () => false);
  if (!clicked) await t.invoke('test_focus', { label });
  return { label, clicked };
}

test('a click outside the card (page, tab bar, address bar) closes the palette, three times in a row, and the focus is not lost', { timeout: 300000 }, async () => {
  const t = await start();
  try {
    for (const where of ['page', 'tab bar', 'address bar', 'page', 'address bar', 'tab bar']) {
      await openPalette(t);
      const { label, clicked } = await clickOutside(t, where);
      await t.gone('palette-1');
      await t.focused(label);
      console.log(`click outside on the ${where}: ${clicked ? 'real mouse click' : 'focus moved by the host'}`);
      assert.equal(t.overlays().length, 0, `closed by a click on the ${where}${clicked ? '' : ' (focus moved, SendInput blocked)'}`);
    }
    const page = await openPalette(t);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'q', 'it opens again normally after the clicks');
    await t.g.screenshot('palette-after-click-outside', page);
    await escape(page);
    await t.gone('palette-1');
  } finally {
    await t.stop();
  }
});

test('opening the find bar closes the palette and the palette closes the find bar', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await openPalette(t);
    await t.invoke('test_shortcut', { chord: 'ctrl+f' });
    await t.gone('palette-1');
    await until(() => t.webview('find-1'), 'find bar open');
    assert.equal(t.overlays().length, 0);
    await t.invoke('test_shortcut', { chord: 'ctrl+k' });
    await t.ready();
    await t.gone('find-1');
    assert.ok(await t.webview('palette-1'), 'the palette stays');
    await t.invoke('test_shortcut', { chord: 'ctrl+f' });
    await until(() => t.webview('find-1'), 'find bar again');
    await t.gone('palette-1');
  } finally {
    await t.stop();
  }
});

test('switching or closing a tab closes the palette without a crash', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await openPalette(t);
    await t.g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    await t.gone('palette-1');
    await openPalette(t);
    await t.g.ui.evaluate((id) => window.guppy.tabs.activate(id), t.id);
    await t.gone('palette-1');
    await t.focused('tab-' + t.id);
    await openPalette(t);
    const other = (await t.g.ui.evaluate(() => window.guppy.tabs.list())).find((x) => x.id !== t.id);
    await t.g.ui.evaluate((id) => window.guppy.tabs.close(id), other.id);
    await t.gone('palette-1');
    await openPalette(t);
    await escape(await t.ready());
    await t.gone('palette-1');
  } finally {
    await t.stop();
  }
});

test('the palette closes when the page goes fullscreen, and the app keeps running', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await openPalette(t);
    await t.invoke('test_window', { action: 'page-fullscreen' });
    await t.gone('palette-1');
    await until(async () => (await t.invoke('test_state')).fullscreen, 'the page is fullscreen');
    await t.invoke('test_window', { action: 'page-windowed' });
    await until(async () => !(await t.invoke('test_state')).fullscreen, 'back to a window');
    await openPalette(t);
    await escape(await t.ready());
    await t.gone('palette-1');
  } finally {
    await t.stop();
  }
});

const SEED_HISTORY = [
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ id: `fish${n}`, title: `Poisson ${n}`, url: `https://fish.example/${n}`, visitedAt: 100 - n })),
  { id: 'cafe', title: 'Caf\u00e9 de la gare', url: 'https://gare.example/menu', visitedAt: 50 },
  { id: 'xss', title: '<img src=x onerror=window.__xss=1>', url: 'https://xss.example/', visitedAt: 40 },
];
const SEED_BOOKMARKS = [
  { id: 'dir', type: 'folder', title: 'Cafe folder', addedAt: 1 },
  { id: 'b1', title: 'Cafe favoris', url: 'https://cafe-fav.example/', addedAt: 2 },
  { id: 'b2', title: 'Guppy site', url: 'https://guppy.example/', addedAt: 3 },
];

const type = (page, text) => page.evaluate((v) => { const q = document.getElementById('q'); q.value = v; q.dispatchEvent(new Event('input', { bubbles: true })); }, text);
const press = (page, key) => page.evaluate((k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })), key);
const view = (page) => page.evaluate(() => {
  const q = document.getElementById('q');
  const options = [...document.querySelectorAll('[role=option]')];
  return {
    role: q.getAttribute('role'),
    expanded: q.getAttribute('aria-expanded'),
    controls: q.getAttribute('aria-controls'),
    active: q.getAttribute('aria-activedescendant'),
    listRole: document.getElementById('list').getAttribute('role'),
    emptyRole: document.getElementById('empty').getAttribute('role'),
    confirm: { shown: !document.getElementById('confirm').hidden, role: document.getElementById('confirm').getAttribute('role'), text: document.getElementById('confirm-text').textContent, button: document.getElementById('confirm-button').textContent },
    listShown: !document.getElementById('list').hidden,
    empty: document.getElementById('empty').textContent,
    selected: options.findIndex((o) => o.getAttribute('aria-selected') === 'true'),
    selectedCount: options.filter((o) => o.getAttribute('aria-selected') === 'true').length,
    optionIds: options.map((o) => o.id),
    groups: [...document.querySelectorAll('[role=group]')].map((g) => ({
      label: document.getElementById(g.getAttribute('aria-labelledby'))?.textContent,
      items: [...g.querySelectorAll('[role=option]')].map((o) => [o.querySelector('.title').textContent, o.querySelector('.sub').textContent]),
    })),
  };
});
const showing = (page, ok, label) => until(async () => { const v = await view(page); return ok(v) ? v : null; }, label);
const titles = (v, label) => (v.groups.find((g) => g.label === label)?.items || []).map((i) => i[0]);

test('the palette lists tabs, bookmarks, history and actions in groups, filters on every keystroke and ignores accents and case', { timeout: 300000 }, async () => {
  const t = await start({ history: SEED_HISTORY, bookmarks: SEED_BOOKMARKS });
  try {
    const page = await openPalette(t);
    const all = await showing(page, (v) => v.groups.length === 4, 'four groups for an empty query');
    assert.deepEqual(all.groups.map((g) => g.label), ['Tabs', 'Bookmarks', 'History', 'Actions']);
    assert.deepEqual(all.groups[0].items, [['Palette', t.url]]);
    assert.deepEqual(titles(all, 'Bookmarks').sort(), ['Cafe favoris', 'Guppy site'], 'folders are not listed');
    assert.equal(titles(all, 'History').length, 6, 'six at most');
    assert.deepEqual(all.groups[3].items.map((i) => i[0]), ['New private window', 'Put background tabs to sleep', 'Switch to dark theme', 'Clear the cache', 'Reader view', 'Show pinned clips', 'Inspect with Guppy', 'Show the page QR code', 'About Guppy and its shortcuts']);
    assert.deepEqual([all.role, all.expanded, all.controls, all.listRole, all.emptyRole, all.empty], ['combobox', 'true', 'list', 'listbox', 'status', '']);
    assert.equal(all.selected, 0, 'the first result is selected');
    assert.equal(all.selectedCount, 1);
    assert.equal(all.active, all.optionIds[0]);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('[role=option]')].every((o) => o.closest('[role=group]'))), true);
    await t.g.screenshot('palette-results', page);

    for (const text of ['cafe', 'CAF\u00c9', 'Cafe']) {
      await type(page, text);
      const found = await showing(page, (v) => titles(v, 'History').includes('Caf\u00e9 de la gare'), `results for ${text}`);
      assert.deepEqual(titles(found, 'Bookmarks'), ['Cafe favoris'], 'the folder named Cafe is not a result');
      assert.deepEqual(titles(found, 'History'), ['Caf\u00e9 de la gare']);
      assert.deepEqual(titles(found, 'Tabs'), []);
    }

    await type(page, 'poisson');
    const fish = await showing(page, (v) => titles(v, 'History').length === 6, 'six fish at most');
    assert.deepEqual(titles(fish, 'History'), [1, 2, 3, 4, 5, 6].map((n) => `Poisson ${n}`));
    assert.equal(fish.selected, 0);

    const n = fish.optionIds.length;
    for (const [key, want] of [['ArrowDown', 1], ['ArrowUp', 0], ['ArrowUp', n - 1], ['ArrowUp', n - 2], ['ArrowDown', n - 1], ['ArrowDown', 0]]) {
      await press(page, key);
      const v = await view(page);
      assert.equal(v.selected, want, `${key} selects ${want} of ${n}`);
      assert.equal(v.selectedCount, 1);
      assert.equal(v.active, v.optionIds[want]);
    }
    await type(page, 'poisson');
    await showing(page, (v) => v.selected === 0, 'a new filter selects the first result again');
    for (let tries = 0; tries < 5 && (await view(page)).selected !== 1; tries++) {
      await page.keyboard.press('ArrowDown').catch(() => {});
      await sleep(300);
    }
    assert.equal((await view(page)).selected, 1, 'a real ArrowDown moves the selection');

    await page.locator('[role=option]').nth(3).hover();
    await showing(page, (v) => v.selected === 3, 'hover selects the row');

    await type(page, 'img');
    const hostile = await showing(page, (v) => titles(v, 'History').length === 1, 'the hostile title is listed');
    assert.deepEqual(titles(hostile, 'History'), ['<img src=x onerror=window.__xss=1>'], 'shown as text');
    assert.equal(await page.evaluate(() => document.querySelectorAll('img').length + (window.__xss === undefined ? 0 : 1)), 0);

    await type(page, 'zzzzqqqq');
    const none = await showing(page, (v) => v.optionIds.length === 0 && v.empty === 'No results', 'nothing found');
    assert.deepEqual([none.expanded, none.emptyRole, none.groups.length, none.active], ['false', 'status', 0, '']);
    await t.g.screenshot('palette-empty', page);
    await type(page, '');
    await showing(page, (v) => v.groups.length === 4 && v.empty === '', 'everything again');

    await page.evaluate(() => {
      const original = window.guppyPalette.query;
      window.guppyPalette.query = (text, seq) => original(text, seq).then((answer) => (text === 'poisson' ? new Promise((resolve) => setTimeout(() => resolve(answer), 700)) : answer));
    });
    await type(page, 'poisson');
    await type(page, 'guppy');
    await sleep(1200);
    const fresh = await view(page);
    assert.deepEqual(titles(fresh, 'Bookmarks'), ['Guppy site']);
    assert.deepEqual(titles(fresh, 'History'), [], 'the late answer for poisson was dropped');
  } finally {
    await t.stop();
  }
});

test('the palette speaks French: group titles, actions found by their French words, and the empty message', { timeout: 300000 }, async () => {
  const t = await start({ settings: { language: 'fr' }, history: SEED_HISTORY, bookmarks: SEED_BOOKMARKS });
  try {
    const page = await openPalette(t);
    const all = await showing(page, (v) => v.groups.length === 4, 'four groups');
    assert.deepEqual(all.groups.map((g) => g.label), ['Onglets', 'Favoris', 'Historique', 'Actions']);
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'fr');
    assert.deepEqual(all.groups[3].items.map((i) => i[0]), ['Nouvelle fen\u00eatre priv\u00e9e', 'Mettre l\u0065s onglets en arri\u00e8re-plan en veille', 'Passer au th\u00e8me sombre', 'Vider le cache', 'Mode lecture', 'Afficher l\u0065s extraits \u00e9pingl\u00e9s', 'Inspecter av\u0065c Guppy', 'Afficher le QR code de la page', '\u00c0 propos de Guppy et s\u0065s raccourcis']);
    for (const text of ['fenetre privee', 'incognito', 'NAVIGATION PRIV\u00c9E']) {
      await type(page, text);
      const found = await showing(page, (v) => titles(v, 'Actions').length > 0, `action for ${text}`);
      assert.equal(titles(found, 'Actions')[0], 'Nouvelle fen\u00eatre priv\u00e9e', 'the best match comes first');
    }
    for (const text of ['mode lecture', 'VUE DE LECTURE']) {
      await type(page, text);
      await showing(page, (v) => titles(v, 'Actions')[0] === 'Mode lecture', `action for ${text}`);
    }
    await type(page, 'zzzzqqqq');
    const none = await showing(page, (v) => v.empty === 'Aucun r\u00e9sultat', 'message in French');
    assert.equal(none.emptyRole, 'status');
    await t.g.screenshot('palette-fr', page);
  } finally {
    await t.stop();
  }
});

test('"inspect" finds Inspect with Guppy in both languages: Enter opens the inspector, the same action closes it', { timeout: 300000 }, async () => {
  for (const [language, label] of [['en', 'Inspect with Guppy'], ['fr', 'Inspecter av\u0065c Guppy']]) {
    const t = await start({ settings: { language } });
    try {
      const inspector = async () => (await t.invoke('test_state')).webviews.some((w) => w.label === 'devtools-1');
      for (const expected of [true, false]) {
        const page = await openPalette(t);
        await type(page, 'inspect');
        await showing(page, (v) => titles(v, 'Actions')[0] === label && v.selected === 0, `${label} first`);
        await press(page, 'Enter');
        await until(async () => (await inspector()) === expected, `the inspector is ${expected ? 'open' : 'closed'} after Enter`);
        await until(async () => t.overlays().length === 0, 'the palette closes', 5000);
      }
    } finally {
      await t.stop();
    }
  }
});

async function windowUi(t, n) {
  return until(async () => {
    for (const page of t.g.pages().filter((p) => p.url().includes('tauri.localhost') && !p.url().includes('palette.html'))) {
      if ((await page.evaluate(() => window.__TAURI__.core.invoke('window_id')).catch(() => null)) === n) return page;
    }
    return null;
  }, `interface of window ${n}`);
}

async function visit(t, ui, address, title) {
  const active = async () => (await ui.evaluate(() => window.guppy.tabs.list())).find((x) => x.active);
  await until(async () => (await active())?.id, 'a tab');
  await ui.evaluate(({ id, input }) => window.__TAURI__.core.invoke('nav_go', { id, input }), { id: (await active()).id, input: address });
  await until(async () => { const x = await active(); return x.title === title && !x.loading; }, `${title} loaded`);
}

const filesOf = (dir) => Object.fromEntries(fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => [e.name, require('crypto').createHash('sha256').update(fs.readFileSync(path.join(dir, e.name))).digest('hex')]));

test('the palette only reads the tabs of its own window, nothing of a private window shows in a normal one, and a private window writes nothing', { timeout: 420000 }, async () => {
  const t = await start({ history: SEED_HISTORY, bookmarks: SEED_BOOKMARKS });
  try {
    await t.invoke('test_shortcut', { chord: 'ctrl+n' });
    await until(async () => (await t.invoke('test_state')).windows.includes('win-2'), 'second window');
    await until(async () => (await t.webview('ui-2')) && (await t.webview('tab-2')), 'second window views');
    await visit(t, await windowUi(t, 2), `${t.url}zebra-other`, 'Zebra other');
    assert.equal(await t.invoke('test_private_window'), 3);
    await until(async () => (await t.webview('ui-3')) && (await t.webview('tab-3')), 'private window views');
    const privateUi = await windowUi(t, 3);
    await visit(t, privateUi, `${t.url}zebra-private`, 'Zebra private');

    const ask = async (window, text) => {
      await t.invoke('test_shortcut', { chord: 'ctrl+k', window });
      const page = await t.ready();
      await type(page, text);
      const found = await showing(page, () => true, 'a first answer');
      if (window === 3) await t.g.screenshot('palette-private', page);
      await sleep(400);
      const settled = await view(page);
      await t.invoke('test_shortcut', { chord: 'ctrl+k', window });
      await t.gone(`palette-${window}`);
      return { found, settled };
    };
    assert.deepEqual(titles((await ask(1, 'zebra')).settled, 'Tabs'), [], 'a normal window sees no tab of another window');
    assert.deepEqual(titles((await ask(1, '')).settled, 'Tabs'), ['Palette']);
    assert.deepEqual(titles((await ask(2, 'zebra')).settled, 'Tabs'), ['Zebra other'], 'a window finds its own tab only');
    assert.deepEqual(titles((await ask(2, 'palette')).settled, 'Tabs'), [], 'not the tab of the first window');

    await sleep(1500);
    const before = filesOf(t.dir);
    const secret = 'quelquechosedunique';
    const inPrivate = await ask(3, 'zebra');
    assert.deepEqual(titles(inPrivate.settled, 'Tabs'), ['Zebra private'], 'a private window finds its own tab');
    const empty = (await ask(3, '')).settled;
    assert.deepEqual(empty.groups.map((g) => g.label), ['Tabs', 'Bookmarks', 'Actions'], 'no history is offered in a private window');
    await ask(3, secret);
    await sleep(500);
    const after = filesOf(t.dir);
    assert.deepEqual(after, before, 'no file of the profile changed while the palette ran in a private window');
    for (const name of Object.keys(after)) assert.equal(fs.readFileSync(path.join(t.dir, name)).includes(secret), false, `${name} does not remember the query`);
  } finally {
    await t.stop();
  }
});

const pressWith = (page, key, init) => page.evaluate(([k, i]) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...i })), [key, init]);
const clickRow = (page, prefix, init) => page.evaluate(([p, i]) => document.querySelector(`[role=option][id^="${p}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...i })), [prefix, init]);

test('Enter on a result activates the tab or opens the address in the active tab, Ctrl+Enter and Ctrl+click open a new tab, and refused or foreign results do nothing', { timeout: 420000 }, async () => {
  const t = await start({
    env: { GUPPY_DISCARD_MS: '1500' },
    history: (url) => [
      { id: 'h1', title: 'Zebra hist', url: `${url}zebra-hist`, visitedAt: 60 },
    ],
    bookmarks: (url) => [
      { id: 'b1', title: 'Zebra fav', url: `${url}zebra-fav`, addedAt: 2 },
    ],
  });
  try {
    const tabs = () => t.g.ui.evaluate(() => window.guppy.tabs.list());
    const active = async () => (await tabs()).find((x) => x.active);
    const ask = async (text, group) => {
      const page = await openPalette(t);
      await type(page, text);
      await showing(page, (v) => !titles(v, 'Actions').length && titles(v, group).length > 0 && titles(v, group).every((x) => x.toLowerCase().includes(text.split(' ').pop())), `${group} for ${text}`);
      return page;
    };
    const closed = async () => { await until(async () => t.overlays().length === 0, 'palette closed'); await sleep(400); };
    await t.g.ui.evaluate((u) => window.guppy.tabs.create(u), `${t.url}zebra-two`);
    await until(async () => (await tabs()).some((x) => x.title === 'Zebra two' && !x.loading), 'tab two');
    await t.g.ui.evaluate((u) => window.guppy.tabs.create(u), `${t.url}zebra-three`);
    await until(async () => (await active())?.title === 'Zebra three', 'tab three');
    const two = (await tabs()).find((x) => x.title === 'Zebra two').id;
    const three = (await active()).id;
    await until(async () => (await tabs()).find((x) => x.id === two)?.discarded, 'tab two asleep');
    const count = (await tabs()).length;

    let page = await ask('zebra two', 'Tabs');
    await pressWith(page, 'Enter', {});
    await closed();
    await until(async () => { const a = await active(); return a.id === two && !a.discarded && a.title === 'Zebra two'; }, 'the sleeping tab woke up and is active');
    await t.focused(`tab-${two}`);
    assert.equal((await tabs()).length, count);

    page = await ask('zebra three', 'Tabs');
    await pressWith(page, 'Enter', { ctrlKey: true });
    await sleep(700);
    assert.equal(t.overlays().length, 1, 'Ctrl+Enter on a tab does nothing');
    assert.equal((await active()).id, two);
    await pressWith(page, 'Enter', {});
    await closed();
    await until(async () => (await active())?.id === three, 'tab three active');
    assert.equal((await tabs()).length, count);

    page = await ask('zebra fav', 'Bookmarks');
    await pressWith(page, 'Enter', {});
    await closed();
    await until(async () => { const a = await active(); return a.id === three && a.url === `${t.url}zebra-fav` && a.title === 'Zebra fav'; }, 'bookmark opened in the active tab');
    await t.focused(`tab-${three}`);
    assert.equal((await tabs()).length, count);

    page = await ask('zebra hist', 'History');
    await pressWith(page, 'Enter', { ctrlKey: true });
    await closed();
    await until(async () => { const a = await active(); return a.id !== three && a.url === `${t.url}zebra-hist`; }, 'history entry opened in a new tab');
    assert.equal((await tabs()).length, count + 1);
    assert.equal((await tabs()).find((x) => x.id === three).url, `${t.url}zebra-fav`, 'the previous tab keeps its page');

    page = await ask('zebra fav', 'Bookmarks');
    await clickRow(page, 'o-bookmark-', { ctrlKey: true });
    await closed();
    await until(async () => (await tabs()).length === count + 2 && (await active()).url === `${t.url}zebra-fav`, 'Ctrl+click opened a new tab');

    page = await ask('zebra hist', 'History');
    await clickRow(page, 'o-history-', {});
    await closed();
    await until(async () => (await active()).url === `${t.url}zebra-hist`, 'a plain click navigates the active tab');
    assert.equal((await tabs()).length, count + 2);

    await t.invoke('test_shortcut', { chord: 'ctrl+n' });
    await until(async () => (await t.invoke('test_state')).windows.includes('win-2'), 'second window');
    const ui2 = await windowUi(t, 2);
    const foreign = await until(async () => (await ui2.evaluate(() => window.guppy.tabs.list()))[0]?.id, 'tab of window 2');
    await t.invoke('test_shortcut', { chord: 'ctrl+k', window: 1 });
    page = await t.ready();
    await type(page, 'zebra');
    await showing(page, (v) => titles(v, 'Tabs').length > 0 && !titles(v, 'Actions').length, 'tabs of window 1');
    const run = (kind, id) => page.evaluate(([k, i]) => window.guppyPalette.run(k, i, false).then(() => 'ok', (e) => String(e)), [kind, id]);
    assert.notEqual(await run('tab', String(foreign)), 'ok', 'a tab of another window is refused');
    assert.notEqual(await run('tab', '99999'), 'ok', 'a vanished tab is refused');
    assert.notEqual(await run('history', 'gone'), 'ok');
    assert.notEqual(await run('bookmark', 'gone'), 'ok');
    assert.notEqual(await run('action', 'format-disk'), 'ok');
    assert.equal(t.overlays().length, 1);
    assert.equal((await active()).url, `${t.url}zebra-hist`);
    assert.equal((await tabs()).length, count + 2);
    await t.g.screenshot('palette-validated', page);
  } finally {
    await t.stop();
  }
});

test('"Put background tabs to sleep" sleeps only the inactive tabs of its own window and says how many, and "New private window" opens a private window', { timeout: 420000 }, async () => {
  const t = await start();
  try {
    const tabs = () => t.g.ui.evaluate(() => window.guppy.tabs.list());
    for (const name of ['a', 'b', 'c']) {
      await t.g.ui.evaluate((u) => window.guppy.tabs.create(u), `${t.url}zebra-${name}`);
      await until(async () => (await tabs()).some((x) => x.title === `Zebra ${name}` && x.active && !x.loading), `tab ${name}`);
    }
    const before = await tabs();
    assert.equal(before.length, 4);
    const active = before.find((x) => x.active);
    await t.invoke('test_shortcut', { chord: 'ctrl+n' });
    await until(async () => (await t.invoke('test_state')).windows.includes('win-2'), 'second window');
    const ui2 = await windowUi(t, 2);
    await visit(t, ui2, `${t.url}zebra-w2`, 'Zebra w2');
    await ui2.evaluate((u) => window.guppy.tabs.create(u), `${t.url}zebra-w2b`);
    await until(async () => (await ui2.evaluate(() => window.guppy.tabs.list())).every((x) => !x.loading) && (await ui2.evaluate(() => window.guppy.tabs.list())).length === 2, 'two tabs in window 2');

    const sleepFrom = async (window, text) => {
      await t.invoke('test_shortcut', { chord: 'ctrl+k', window });
      const page = await t.ready();
      await type(page, 'sleep');
      await showing(page, (v) => titles(v, 'Actions')[0] === 'Put background tabs to sleep' && v.selected === 0, 'the sleep action first');
      await press(page, 'Enter');
      const v = await showing(page, (x) => x.empty !== '', 'a status line');
      assert.equal(v.emptyRole, 'status');
      assert.equal(v.empty, text);
      assert.equal(v.groups.length, 0, 'the results give way to the status line');
      return page;
    };

    const page = await sleepFrom(1, '3 tabs put to sleep');
    await t.g.screenshot('palette-slept', page);
    await until(async () => (await tabs()).filter((x) => x.discarded).length === 3, 'three tabs asleep');
    const after = await tabs();
    assert.equal(after.find((x) => x.id === active.id).discarded, false, 'the active tab stays awake');
    assert.deepEqual((await ui2.evaluate(() => window.guppy.tabs.list())).map((x) => x.discarded), [false, false], 'the other window keeps its tabs awake');
    await until(async () => t.overlays().length === 0, 'the palette closes by itself', 5000);
    await t.focused(`tab-${active.id}`);

    await sleepFrom(1, 'No inactive tabs to sleep');
    await press(t.overlays()[0], 'a').catch(() => {});
    await until(async () => t.overlays().length === 0, 'the first key closes the status line', 1000);

    await sleepFrom(2, '1 tab put to sleep');
    await until(async () => (await ui2.evaluate(() => window.guppy.tabs.list())).filter((x) => x.discarded).length === 1, 'one tab asleep in window 2');
    await until(async () => t.overlays().length === 0, 'the palette of window 2 closes', 5000);

    await t.invoke('test_shortcut', { chord: 'ctrl+k', window: 1 });
    const open = await t.ready();
    await type(open, 'private');
    await showing(open, (v) => titles(v, 'Actions')[0] === 'New private window' && v.selected === 0, 'the private window action first');
    await press(open, 'Enter');
    await until(async () => (await t.invoke('test_state')).windows.includes('win-3'), 'third window');
    assert.equal((await t.invoke('test_state', { window: 'win-3' })).private, true);
    assert.equal((await t.invoke('test_state', { window: 'win-2' })).private, false);
    assert.equal(t.overlays().length, 0, 'the palette closes');
  } finally {
    await t.stop();
  }
});

test('the theme action switches dark and light everywhere at once, names the theme it leads to, is saved and survives a restart', { timeout: 420000 }, async () => {
  const t = await start({ settings: { theme: 'dark', themeChosen: true } });
  let again;
  try {
    await t.invoke('test_shortcut', { chord: 'ctrl+n' });
    await until(async () => (await t.invoke('test_state')).windows.includes('win-2'), 'second window');
    const ui2 = await windowUi(t, 2);
    await t.g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const settings = await until(async () => t.g.pages().find((p) => p.url().includes('guppy.localhost/settings')), 'settings page');
    const themeOf = (p) => p.evaluate(() => document.documentElement.dataset.theme);
    const everywhere = (theme, label) => until(async () => (await Promise.all([t.g.ui, ui2, settings].map(themeOf))).every((x) => x === theme), label);
    await everywhere('dark', 'dark everywhere');

    const toggleFrom = async (window, label) => {
      await t.invoke('test_shortcut', { chord: 'ctrl+k', window });
      const page = await t.ready();
      await type(page, 'theme');
      await showing(page, (v) => titles(v, 'Actions')[0] === label && v.selected === 0, `the action reads "${label}"`);
      return page;
    };

    const page = await toggleFrom(1, 'Switch to light theme');
    await press(page, 'Enter');
    const v = await showing(page, (x) => x.empty !== '', 'a status line');
    assert.equal(v.empty, 'Theme: Light');
    await until(async () => (await themeOf(page)) === 'light', 'the palette itself turns light', 1000);
    await everywhere('light', 'light everywhere');
    await until(async () => (await settings.evaluate('document.querySelector("input[name=theme]:checked").value')) === 'light', 'the settings page follows', 3000);
    assert.equal(JSON.parse(fs.readFileSync(path.join(t.dir, 'settings.json'), 'utf8')).theme, 'light');
    await until(async () => t.overlays().length === 0, 'the palette closes by itself', 5000);

    const back = await toggleFrom(2, 'Switch to dark theme');
    await press(back, 'Escape');
    await until(async () => t.overlays().length === 0, 'the palette closes');
    assert.equal(JSON.parse(fs.readFileSync(path.join(t.dir, 'settings.json'), 'utf8')).theme, 'light', 'closing without validating changes nothing');

    await t.g.close();
    again = await launchApp({ language: null, userDataDir: t.dir });
    await until(async () => (await themeOf(again.ui)) === 'light', 'the choice survives a restart');
  } finally {
    await again?.close().catch(() => {});
    await t.stop();
  }
});

test('clearing the cache asks to confirm, Escape cancels without closing, and only the cache of the window\'s own profile goes: cookies and local storage stay', { timeout: 480000 }, async () => {
  const t = await start();
  try {
    await t.invoke('test_shortcut', { chord: 'ctrl+n' });
    await until(async () => (await t.invoke('test_state')).windows.includes('win-2'), 'second window');
    await until(async () => (await t.webview('ui-2')) && (await t.webview('tab-2')), 'second window views');
    assert.equal(await t.invoke('test_private_window'), 3);
    await until(async () => (await t.webview('ui-3')) && (await t.webview('tab-3')), 'private window views');
    const uis = { 1: t.g.ui, 2: await windowUi(t, 2), 3: await windowUi(t, 3) };
    const pages = {};
    for (const n of [1, 2, 3]) {
      await visit(t, uis[n], `${t.url}w${n}`, 'Palette');
      pages[n] = await until(async () => t.g.pages().find((p) => p.url() === `${t.url}w${n}`), `page of window ${n}`);
    }
    const seed = (n) => pages[n].evaluate(async (n) => {
      await fetch(`/asset-${n}`);
      await (await caches.open('guppy-test')).put(`/stored-${n}`, new Response('stored'));
      document.cookie = 'keep=yes; max-age=3600; path=/';
      localStorage.setItem('keep', 'yes');
    }, n);
    const probe = (n) => pages[n].evaluate(async () => {
      const cached = (u) => fetch(u, { cache: 'only-if-cached', mode: 'same-origin' }).then((r) => r.ok, () => false);
      const stored = (await caches.has('guppy-test')) ? (await (await caches.open('guppy-test')).keys()).map((k) => new URL(k.url).pathname) : [];
      return { http: [await cached('/asset-1'), await cached('/asset-3')], stored, cookie: document.cookie, local: localStorage.getItem('keep') };
    });
    const present = (n, asset) => ({ http: [asset === 1, asset === 3], stored: [`/stored-${asset}`], cookie: 'keep=yes', local: 'yes' });
    const wiped = (n) => ({ http: [false, false], stored: [], cookie: 'keep=yes', local: 'yes' });

    await seed(1);
    await seed(3);
    assert.deepEqual(await probe(1), present(1, 1), 'the seeded cache is there before');
    assert.deepEqual(await probe(2), present(2, 1), 'normal windows share one profile');
    assert.deepEqual(await probe(3), present(3, 3), 'the private window has its own');
    const served = t.hits.length;

    const open = async (window) => {
      await t.invoke('test_shortcut', { chord: 'ctrl+k', window });
      const page = await t.ready();
      await type(page, 'cache');
      await showing(page, (v) => titles(v, 'Actions')[0] === 'Clear the cache' && v.selected === 0, 'the cache action first');
      return page;
    };

    const page = await open(1);
    const refused = await page.evaluate(() => Promise.all([window.guppyPalette.run('action', 'clear-cache', false), window.guppyPalette.run('action', 'clear-cache', false, false)].map((p) => p.then(() => 'ran', (e) => String(e)))));
    assert.deepEqual(refused, ['Error: confirmation required', 'Error: confirmation required'], 'Rust refuses without confirmed: true');
    assert.deepEqual(await probe(1), present(1, 1), 'a refused call clears nothing');

    await press(page, 'Enter');
    const asking = await showing(page, (v) => v.confirm.shown, 'the confirmation');
    assert.deepEqual([asking.confirm.role, asking.confirm.text, asking.confirm.button, asking.listShown, asking.groups.length], ['alert', 'Press Enter again to clear the cache \u2014 Esc to cancel', 'Clear cache', false, 0]);
    assert.deepEqual(await probe(1), present(1, 1), 'asking clears nothing');
    await t.g.screenshot('palette-confirm', page);

    await press(page, 'Escape');
    const back = await showing(page, (v) => !v.confirm.shown && v.listShown && titles(v, 'Actions')[0] === 'Clear the cache', 'the list is back');
    assert.equal(back.confirm.text, '');
    assert.equal(t.overlays().length, 1, 'Escape cancels without closing the palette');
    assert.deepEqual(await probe(1), present(1, 1), 'cancelling clears nothing');

    await press(page, 'Enter');
    await showing(page, (v) => v.confirm.shown, 'the confirmation again');
    await press(page, 'Enter');
    const done = await showing(page, (v) => v.empty !== '', 'the status line');
    assert.deepEqual([done.empty, done.emptyRole, done.confirm.shown], ['Cache cleared', 'status', false]);
    assert.deepEqual(await probe(1), wiped(1), 'cache gone, cookie and local storage kept');
    assert.deepEqual(await probe(2), wiped(2), 'the other normal window shares the cleared profile');
    assert.deepEqual(await probe(3), present(3, 3), 'the private profile is untouched');
    await until(async () => t.overlays().length === 0, 'the palette closes by itself', 5000);

    await seed(1);
    assert.deepEqual(await probe(1), present(1, 1));
    const privatePage = await open(3);
    await press(privatePage, 'Enter');
    await showing(privatePage, (v) => v.confirm.shown, 'the confirmation in the private window');
    await privatePage.evaluate(() => document.getElementById('confirm-button').click());
    const clicked = await showing(privatePage, (v) => v.empty !== '', 'the status line after the button');
    assert.equal(clicked.empty, 'Cache cleared');
    assert.deepEqual(await probe(3), wiped(3), 'the private cache is gone, its cookie and storage kept');
    assert.deepEqual(await probe(1), present(1, 1), 'the normal profile is untouched');
    assert.equal(t.hits.length, served + 1, 'only the seed fetch reached the server, never a probe');
  } finally {
    await t.stop();
  }
});

test('a tab change while the palette is still opening never leaves a palette that cannot be closed', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await t.g.ui.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await t.g.ui.evaluate(() => window.guppy.tabs.list())).length === 2, 'second tab');
    const ids = (await t.g.ui.evaluate(() => window.guppy.tabs.list())).map((tab) => tab.id);
    for (let n = 0; n < 12; n++) {
      await t.g.ui.evaluate(async ([id, delay]) => {
        const opening = window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+k' });
        await new Promise((done) => setTimeout(done, delay));
        await window.guppy.tabs.activate(id);
        await opening;
      }, [ids[n % 2], n * 3]);
      await sleep(600);
      await t.g.ui.evaluate((id) => window.guppy.tabs.activate(id), ids[(n + 1) % 2]);
      await until(async () => t.overlays().length === 0, `no palette left after round ${n}`, 5000);
    }
  } finally {
    await t.stop();
  }
});
