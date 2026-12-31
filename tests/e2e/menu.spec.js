// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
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

const serve = () => new Promise((resolve) => {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>Page ${request.url.slice(1)}</title><body>${request.url}</body>`);
  });
  server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.closeAllConnections() || server.close() }));
});

const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
const api = (g) => {
  const list = () => g.ui.evaluate(() => window.guppy.tabs.list());
  return {
    list,
    active: async () => (await list()).find((t) => t.active),
    invoke: (command, args = {}) => invokeIn(g.ui, command, args),
  };
};

const uiPage = async (g, id) => {
  for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
    if ((await invokeIn(page, 'window_id').catch(() => null)) === id) return page;
  }
  return null;
};

const parse = (c) => c.match(/[\d.]+/g).map(Number);
const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((u, v) => v - u); return (x + 0.05) / (y + 0.05); };
const over = (top, base) => { const [r, g, b, a = 1] = top; return [r * a + base[0] * (1 - a), g * a + base[1] * (1 - a), b * a + base[2] * (1 - a)]; };

const ORDER = ['newTab', 'newWindow', 'newPrivateWindow', 'splitView', 'reader', 'clips', 'bookmarksBar', 'zoom', 'fullscreen', 'bookmarks', 'history', 'downloads', 'inspector', 'devtools', 'about', 'settings'];

const open = async (g, ui, windowId) => {
  await sleep(500);
  await ui.evaluate(() => document.getElementById('menu').click());
  const page = await until(async () => (await invokeIn(ui, 'test_menu_is_open', { window: windowId })) && g.pages().find((p) => p.url().includes('menu.html')), 'menu overlay open');
  await until(() => page.evaluate(() => document.querySelectorAll('[role^=menuitem]').length >= 16), 'entries drawn');
  return page;
};
const isOpen = (ui, windowId) => invokeIn(ui, 'test_menu_is_open', { window: windowId });
const closed = (g, ui, windowId, label) => until(async () => !(await isOpen(ui, windowId)) && !g.pages().some((p) => p.url().includes('menu.html')), label);

const MEASURE = () => {
  const css = (el, prop) => getComputedStyle(el)[prop];
  const rows = [...document.querySelectorAll('.item:not(:disabled)')];
  const first = document.querySelector('[data-id=newTab]');
  return {
    bg: css(document.body, 'backgroundColor'),
    card: css(document.getElementById('menu'), 'backgroundColor'),
    text: css(first.querySelector('.label'), 'color'),
    accel: css(first.querySelector('.accel'), 'color'),
    zoomText: css(document.querySelector('.zoom .label'), 'color'),
    hover: css(document.documentElement, '--gp-hover'),
    selected: css(document.documentElement, '--gp-selected'),
    clipped: rows.filter((n) => n.querySelector('.label') && n.querySelector('.label').scrollWidth > n.querySelector('.label').clientWidth).map((n) => n.dataset.id),
    texts: [...document.querySelectorAll('.label, .accel')].map((n) => n.textContent).concat([...document.querySelectorAll('.zoom [aria-label]')].map((n) => n.getAttribute('aria-label'))),
  };
};

const settingsDir = (settings) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-menu-'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ themeChosen: true, ...settings }));
  return dir;
};

test('three-dot menu: order and groups, one action per group, Zoom row, bookmarks bar label, keyboard, Escape, outside click, second click', { timeout: 240000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ userDataDir: settingsDir({ theme: 'dark', language: 'en', bookmarksBar: false }), language: 'en' });
  const t = api(g);
  try {
    await until(async () => { const tab = (await t.list())[0]; return tab && tab.title === 'Home' && !tab.loading; }, 'initial tab');
    await t.invoke('nav_go', { id: (await t.active()).id, input: `${srv.url}/a` });
    await until(async () => { const tab = await t.active(); return tab.title === 'Page a' && !tab.loading; }, 'page a');
    const pageA = await g.page(`${srv.url}/a`);
    const base = await pageA.evaluate(() => Math.round(window.devicePixelRatio * 1000) / 1000);

    let menu = await open(g, g.ui, 1);
    const shape = await menu.evaluate(() => [...document.querySelectorAll('#menu > .group')].map((group) => [...group.children].map((n) => n.dataset.id || (n.classList.contains('zoom') ? 'zoom' : '?'))));
    assert.equal(shape.length, 4, 'four groups');
    assert.deepEqual(shape.flat(), ORDER, 'the Zoom row sits between the bookmarks bar and the full screen entries');
    assert.ok(shape.every((s) => s.length > 0), 'no empty group');
    assert.ok(shape[0].includes('newTab') && shape[shape.length - 1].at(-1) === 'settings', 'Settings closes the menu');
    assert.match(await menu.evaluate(() => document.querySelector('[data-id=bookmarksBar] .label').textContent), /^Show Bookmarks Bar$/);
    assert.equal(await menu.evaluate(() => document.querySelectorAll('.zoom [role=menuitem]').length), 3);

    await menu.evaluate(() => document.querySelector('[data-id=newTab]').click());
    await closed(g, g.ui, 1, 'an entry closes the menu');
    await until(async () => (await t.list()).length === 2, 'the new tab entry created a tab');
    menu = await open(g, g.ui, 1);
    await menu.evaluate(() => document.querySelector('[data-id=history]').click());
    await until(async () => (await t.active()).url === 'guppy://history', 'the history entry opened the page');
    menu = await open(g, g.ui, 1);
    await menu.evaluate(() => document.querySelector('[data-id=fullscreen]').click());
    await until(async () => (await t.invoke('test_state')).fullscreen, 'the full screen entry');
    await t.invoke('test_menu_pick', { id: 'fullscreen' });
    await until(async () => !(await t.invoke('test_state')).fullscreen, 'full screen left');
    menu = await open(g, g.ui, 1);
    await menu.evaluate(() => document.querySelector('[data-id=settings]').click());
    await until(async () => (await t.active()).url === 'guppy://settings', 'the settings entry opened the page');

    menu = await open(g, g.ui, 1);
    await menu.evaluate(() => document.querySelector('[data-id=bookmarksBar]').click());
    await until(async () => (await t.invoke('settings_get')).bookmarksBar === true, 'the bar is shown');
    menu = await open(g, g.ui, 1);
    assert.equal(await menu.evaluate(() => document.querySelector('[data-id=bookmarksBar] .label').textContent), 'Hide Bookmarks Bar');
    await menu.evaluate(() => document.querySelector('[data-id=bookmarksBar]').click());
    await until(async () => (await t.invoke('settings_get')).bookmarksBar === false, 'the bar is hidden');
    menu = await open(g, g.ui, 1);
    assert.equal(await menu.evaluate(() => document.querySelector('[data-id=bookmarksBar] .label').textContent), 'Show Bookmarks Bar');
    await t.invoke('test_menu_close');
    await closed(g, g.ui, 1, 'closed by the host');

    await t.invoke('nav_go', { id: (await t.active()).id, input: `${srv.url}/a` });
    await until(async () => { const tab = await t.active(); return tab.title === 'Page a' && !tab.loading; }, 'back on page a');
    const zoomed = await g.page(`${srv.url}/a`);
    const level = () => zoomed.evaluate(() => Math.round(window.devicePixelRatio * 1000) / 1000);
    for (const [id, factor] of [['zoomIn', 1.1], ['zoomIn', 1.2], ['zoomOut', 1.1], ['zoomReset', 1]]) {
      menu = await open(g, g.ui, 1);
      await menu.evaluate((i) => document.querySelector(`[data-id=${i}]`).click(), id);
      await closed(g, g.ui, 1, `${id} closes the menu`);
      await until(async () => Math.abs((await level()) / base - factor) < 0.02, `zoom ${factor} after ${id}`);
    }

    const tabs = (await t.list()).length;
    menu = await open(g, g.ui, 1);
    await until(() => menu.evaluate(() => document.activeElement.id === 'menu'), 'the list holds the focus');
    const focused = () => menu.evaluate(() => document.activeElement.dataset.id || document.activeElement.id);
    await menu.keyboard.press('ArrowDown');
    assert.equal(await focused(), 'newTab');
    await menu.keyboard.press('End');
    assert.equal(await focused(), 'settings');
    await menu.keyboard.press('ArrowDown');
    assert.equal(await focused(), 'newTab', 'the focus wraps around');
    await menu.keyboard.press('Enter');
    await closed(g, g.ui, 1, 'Enter runs the focused entry');
    const before = tabs;
    await until(async () => (await t.list()).length === before + 1, `Enter ran New Tab (${(await t.list()).length} tabs, was ${before})`);

    menu = await open(g, g.ui, 1);
    await menu.keyboard.press('Escape');
    await closed(g, g.ui, 1, 'Escape closes it');
    await until(() => g.ui.evaluate(() => document.activeElement.id === 'menu'), 'the focus is back on the button');

    menu = await open(g, g.ui, 1);
    await t.invoke('test_focus', { label: `tab-${(await t.active()).id}` });
    await closed(g, g.ui, 1, 'a focus taken elsewhere closes it');
    await sleep(500);

    await open(g, g.ui, 1);
    await g.ui.evaluate(() => document.getElementById('menu').click());
    await closed(g, g.ui, 1, 'a second click on the button closes it');
  } finally {
    await g.close();
    srv.close();
  }
});

test('three-dot menu: language switch redraws every text, no key leaks, nothing is clipped', { timeout: 180000 }, async () => {
  const g = await launchApp({ userDataDir: settingsDir({ theme: 'dark' }), language: 'en' });
  const t = api(g);
  try {
    await until(async () => (await t.list()).length === 1, 'initial tab');
    const en = await (async () => { const m = await open(g, g.ui, 1); const r = await m.evaluate(MEASURE); await t.invoke('test_menu_close'); return r; })();
    await closed(g, g.ui, 1, 'closed');
    await t.invoke('settings_set', { patch: { language: 'fr' } });
    await until(async () => (await invokeIn(g.ui, 'test_menu')).some((e) => e.label === 'Nouvel onglet'), 'model in French');
    const menu = await open(g, g.ui, 1);
    const fr = await menu.evaluate(MEASURE);
    const model = await invokeIn(g.ui, 'test_menu');
    const labels = (entries) => entries.flatMap((e) => (e.type === 'item' ? [e.label] : e.type === 'submenu' ? [e.label, ...labels(e.items)] : []));
    for (const text of labels(model)) assert.ok(fr.texts.includes(text), `"${text}" is drawn`);
    for (const text of fr.texts) assert.ok(!/^[a-z]+(\.[a-zA-Z]+)+$/.test(text), `"${text}" looks like a message key`);
    assert.ok(fr.texts.includes('Nouvel onglet') && fr.texts.includes('Plein \u00e9cran') && fr.texts.includes('Param\u00e8tres'));
    assert.ok(!fr.texts.some((x) => /^(New Tab|History|Downloads|Settings|Full Screen|Zoom out)$/.test(x)), 'no English label left');
    assert.notDeepEqual(fr.texts, en.texts);
    assert.deepEqual(fr.clipped, [], 'no label is clipped in French');
    assert.equal(await menu.evaluate(() => document.querySelector('[role=menu]').getAttribute('aria-label')), "Menu de l'application");
    await t.invoke('settings_set', { patch: { language: 'en' } });
    await until(() => menu.evaluate(() => document.querySelector('[data-id=newTab] .label').textContent === 'New Tab'), 'redrawn live in English');
  } finally {
    await g.close();
  }
});

for (const scenario of [
  { name: 'dark', settings: { theme: 'dark' }, language: 'en', shot: 'menu-dark' },
  { name: 'light', settings: { theme: 'light' }, language: 'en', shot: 'menu-light' },
  { name: 'light in French', settings: { theme: 'light' }, language: 'fr', shot: 'menu-light-fr' },
  { name: 'private window', settings: { theme: 'dark' }, language: 'en', shot: 'menu-private', private: true },
]) {
  test(`three-dot menu: ${scenario.name} theme reads its colours from the tokens with a readable contrast`, { timeout: 180000 }, async () => {
    const g = await launchApp({ userDataDir: settingsDir({ ...scenario.settings, language: scenario.language }), language: scenario.language });
    try {
      let ui = g.ui;
      let windowId = 1;
      if (scenario.private) {
        windowId = await invokeIn(g.ui, 'test_private_window');
        ui = await until(() => uiPage(g, windowId), 'private window interface');
        await until(() => ui.evaluate(() => !document.getElementById('private-badge').hidden), 'the private label shows');
      }
      const menu = await open(g, ui, windowId);
      const m = await menu.evaluate(MEASURE);
      const bg = over(parse(m.card), parse(m.bg).slice(0, 3));
      const wantLight = scenario.settings.theme === 'light';
      assert.equal(lum(bg) > 0.4, wantLight, `${scenario.name}: card background ${m.card}`);
      assert.ok(ratio(parse(m.text), bg) >= 4.5, `label contrast ${ratio(parse(m.text), bg)}`);
      assert.ok(ratio(parse(m.zoomText), bg) >= 4.5, `Zoom label contrast ${ratio(parse(m.zoomText), bg)}`);
      assert.ok(ratio(over(parse(m.accel), bg), bg) >= 4.5, `shortcut contrast ${ratio(over(parse(m.accel), bg), bg)}`);
      assert.deepEqual(m.clipped, [], 'nothing clipped');
      await menu.evaluate(() => document.querySelector('[data-id=history]').focus());
      const focus = await menu.evaluate(() => { const row = document.querySelector('[data-id=history]'); return { bg: getComputedStyle(row).backgroundColor, text: getComputedStyle(row.querySelector('.label')).color, accel: getComputedStyle(row.querySelector('.accel')).color }; });
      const sel = over(parse(focus.bg), bg);
      assert.ok(ratio(parse(focus.text), sel) >= 4.5, `focused label contrast ${ratio(parse(focus.text), sel)}`);
      assert.ok(ratio(over(parse(focus.accel), sel), sel) >= 3, `focused shortcut contrast ${ratio(over(parse(focus.accel), sel), sel)}`);
      assert.ok(ratio(sel, bg) >= 1.1, 'the focused row stands out');
      await g.screenshot(scenario.shot, menu);
    } finally {
      await g.close();
    }
  });
}
