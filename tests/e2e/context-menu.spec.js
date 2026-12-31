// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { launchApp } = require('../helpers/launch');
const fr = require('../../src/i18n/locales/fr.json');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn().catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PAGE = `<!doctype html><title>Menu</title><body style="margin:0;font:16px sans-serif">
<a id=l href="/second" style="position:absolute;left:20px;top:20px">a link</a>
<img id=i src="/i.png" width=80 height=80 style="position:absolute;left:20px;top:80px">
<p id=t style="position:absolute;left:20px;top:200px;margin:0">some selectable text</p>
<input id=f value="hello" style="position:absolute;left:20px;top:260px;width:200px">
<a id=li href="/second" style="position:absolute;left:150px;top:80px;display:block;width:80px;height:80px"><img src="/i.png" width=80 height=80></a>
<p id=plain style="position:absolute;left:20px;top:340px;margin:0">plain</p></body>`;

const clipboard = () => execFileSync('powershell', ['-NoProfile', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw'], { encoding: 'utf8' }).replace(/\r?\n$/, '');
const ids = (entries) => entries.map((e) => (e.type === 'separator' ? '-' : e.type === 'submenu' ? `${e.label}[${ids(e.items)}]` : e.id + (e.enabled ? '' : '!')));
const labels = (entries) => entries.filter((e) => e.type === 'item').map((e) => e.label);

async function start(language = 'en') {
  const server = http.createServer((request, response) => {
    if (request.url === '/i.png') { response.setHeader('content-type', 'image/png'); return response.end(PNG); }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(request.url === '/second' ? '<!doctype html><title>Second</title>second' : PAGE);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-ctx-'));
  const g = await launchApp({ language, userDataDir: dir });
  const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const act = async () => (await tabs()).find((t) => t.active);
  await until(async () => (await act())?.url === 'guppy://home', 'home');
  const id = (await act()).id;
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, base + '/']);
  await until(async () => { const t = await act(); return t.title === 'Menu' && !t.loading; }, 'page loaded');
  const tab = () => g.pages().filter((p) => p.url() === base + '/').at(-1);
  await invoke('test_context_menu');
  const menu = () => until(async () => { const m = await invoke('test_context_menu'); return m && m.entries ? m : null; }, 'a menu was requested');
  const rightClick = async (page, selector) => { await page.locator(selector).click({ button: 'right' }); return menu(); };
  const stop = async () => { await g.close().catch(() => {}); server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { g, id, base, invoke, tabs, act, tab, menu, rightClick, stop };
}

test('right click in a page: back/forward/reload with their states, link, image, selection, input field and inspect', { timeout: 300000 }, async () => {
  const t = await start();
  try {
    const nav = ['act.reload', '-', 'ctx.inspect'];
    const harpon = 'Harpon[clip.copyPage,clip.pinPage]';
    let m = await t.rightClick(t.tab(), '#plain');
    assert.deepEqual(ids(m.entries), [harpon, '-', 'act.back', 'act.forward!', ...nav], 'back is possible after the navigation, forward is not');
    assert.deepEqual(labels(m.entries), ['Back', 'Forward', 'Reload', 'Inspect']);
    assert.equal(m.tab, t.id);

    m = await t.rightClick(t.tab(), '#l');
    assert.deepEqual(ids(m.entries).slice(0, 3), ['ctx.openLink', 'ctx.copyLink', '-']);
    assert.equal(m.link, t.base + '/second');
    assert.equal(await t.invoke('test_context_pick', { id: 'ctx.copyLink' }), true);
    await until(async () => clipboard() === t.base + '/second', 'link address on the clipboard');
    await t.invoke('test_context_pick', { id: 'ctx.openLink' });
    await until(async () => (await t.tabs()).length === 2 && (await t.tabs()).some((x) => x.url === t.base + '/second'), 'link opened in a new tab');
    await t.g.ui.evaluate((id) => window.guppy.tabs.activate(id), t.id);
    await until(async () => (await t.act()).id === t.id, 'first tab back');

    m = await t.rightClick(t.tab(), '#i');
    assert.deepEqual(ids(m.entries).slice(0, 2), ['ctx.copyImage', '-']);
    assert.equal(m.image, t.base + '/i.png');
    await t.invoke('test_context_pick', { id: 'ctx.copyImage' });
    await until(async () => clipboard() === t.base + '/i.png', 'image address on the clipboard');

    m = await t.rightClick(t.tab(), '#li');
    assert.deepEqual(ids(m.entries).slice(0, 4), ['ctx.openLink', 'ctx.copyLink', '-', 'ctx.copyImage'], 'an image inside a link offers both');

    await t.tab().evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('t')); getSelection().removeAllRanges(); getSelection().addRange(r); });
    m = await t.rightClick(t.tab(), '#t');
    assert.deepEqual(ids(m.entries).slice(0, 5), ['act.copy', 'ctx.search', '-', 'Harpon[clip.copySelection,clip.copyPage,clip.pinSelection,clip.pinPage]', '-'], 'a selection offers copy and the Harpon sub-menu');
    assert.equal(m.selection, true);
    await t.invoke('test_context_pick', { id: 'act.copy' });
    await until(async () => clipboard() === 'some selectable text', 'selection copied by the page command');

    m = await t.rightClick(t.tab(), '#t');
    assert.equal(m.entries.find((e) => e.id === 'ctx.search').label, 'Search with DuckDuckGo');
    const before = (await t.tabs()).length;
    await t.invoke('test_context_pick', { id: 'ctx.search' });
    await until(async () => { const l = await t.tabs(); return l.length === before + 1 && l.at(-1).active && l.at(-1).url.startsWith('https://duckduckgo.com/?q=some%20selectable%20text'); }, 'the selection is searched in a new tab');
    await t.g.ui.evaluate((id) => window.guppy.tabs.close(id), (await t.tabs()).at(-1).id);
    await until(async () => (await t.tabs()).length === before, 'back to the page');
    await t.g.ui.evaluate((id) => window.guppy.tabs.activate(id), t.id);
    await until(async () => (await t.act()).id === t.id, 'the page is in front again');

    await t.tab().evaluate(() => { getSelection().removeAllRanges(); document.getElementById('f').focus(); document.getElementById('f').select(); });
    m = await t.rightClick(t.tab(), '#f');
    assert.deepEqual(ids(m.entries).slice(0, 4), ['act.cut', 'act.copy', 'act.paste', 'act.selectAll']);
    assert.ok(!ids(m.entries).some((x) => x.startsWith('Harpon')), 'no Harpon sub-menu in a field');
    assert.equal(m.editable, true);
    await t.invoke('test_context_pick', { id: 'act.cut' });
    await until(async () => (await t.tab().evaluate(() => document.getElementById('f').value)) === '' && clipboard() === 'hello', 'cut empties the field and fills the clipboard');
    m = await t.rightClick(t.tab(), '#f');
    assert.deepEqual(ids(m.entries).slice(0, 2), ['act.cut!', 'act.copy!'], 'nothing selected: cut and copy are disabled');
    await t.invoke('test_context_pick', { id: 'act.paste' });
    await until(async () => (await t.tab().evaluate(() => document.getElementById('f').value)) === 'hello', 'paste fills the field');
    await t.invoke('test_context_pick', { id: 'act.selectAll' });
    await until(async () => (await t.tab().evaluate(() => { const f = document.getElementById('f'); return f.selectionEnd - f.selectionStart; })) === 5, 'select all');

    m = await t.rightClick(t.tab(), '#plain');
    await t.invoke('test_context_pick', { id: 'act.back' });
    await until(async () => (await t.act()).url === 'guppy://home', 'back went to the previous page');
    const home = t.g.pages().filter((p) => p.url().includes('guppy.localhost/home')).at(-1);
    m = await t.rightClick(home, 'body');
    assert.deepEqual(ids(m.entries).slice(0, 2), ['act.back!', 'act.forward'], 'the internal page has its own states');
    await t.invoke('test_context_pick', { id: 'act.forward' });
    await until(async () => (await t.act()).title === 'Menu', 'forward');
    await t.invoke('test_context_pick', { id: 'act.reload' });
    await sleep(500);
    await until(async () => !(await t.act()).loading, 'reloaded');
    assert.equal(await t.invoke('test_context_pick', { id: 'ctx.nope' }), false);
  } finally {
    await t.stop();
  }
});

test('right click in the window: editing only, nothing elsewhere; the tab menu follows its states', { timeout: 300000 }, async () => {
  const t = await start();
  try {
    await t.g.ui.locator('#omnibox').click();
    await t.g.ui.keyboard.type('abc');
    await t.g.ui.keyboard.press('Control+A');
    let m = await t.rightClick(t.g.ui, '#omnibox');
    assert.deepEqual(ids(m.entries), ['act.cut', 'act.copy', 'act.paste', 'act.selectAll'], 'the address bar has the editing entries only');
    assert.equal(m.tab, null);
    await t.invoke('test_context_pick', { id: 'act.cut' });
    await until(async () => (await t.g.ui.evaluate(() => document.getElementById('omnibox').value)) === '' && clipboard() === 'abc', 'cut in the address bar');
    await t.invoke('test_context_pick', { id: 'act.paste' });
    await until(async () => (await t.g.ui.evaluate(() => document.getElementById('omnibox').value)) === 'abc', 'paste in the address bar');

    await t.g.ui.locator('#menu').click({ button: 'right' });
    await sleep(500);
    assert.ok(!(await t.invoke('test_context_menu'))?.entries, 'no menu on a button');

    m = await t.rightClick(t.g.ui, '.tab');
    assert.deepEqual(ids(m.entries), ['tab.close', 'tab.closeOthers!', 'tab.reopen!', 'tab.duplicate', 'tab.pin', 'tab.mute', 'tab.keepAwake', 'tab.split', '-', 'tab.moveToNewWindow']);
    assert.deepEqual(labels(m.entries), ['Close Tab', 'Close other tabs', 'Reopen Closed Tab', 'Duplicate tab', 'Pin tab', 'Mute tab', 'Never put this site to sleep', 'Open in split view', 'Move to new window']);
    assert.equal(m.tab, t.id);
    await t.invoke('test_context_pick', { id: 'tab.duplicate' });
    await until(async () => (await t.tabs()).length === 2 && (await t.tabs()).every((x) => x.url === t.base + '/'), 'duplicated');
    const second = (await t.tabs()).find((x) => x.id !== t.id);

    await t.g.ui.evaluate(([id, x, y]) => window.guppy.tabs.menu(id, x, y), [second.id, 40, 20]);
    m = await t.menu();
    assert.deepEqual(ids(m.entries).slice(0, 3), ['tab.close', 'tab.closeOthers', 'tab.reopen!']);
    await t.invoke('test_context_pick', { id: 'tab.close' });
    await until(async () => (await t.tabs()).length === 1, 'closed');
    await t.g.ui.evaluate(([id, x, y]) => window.guppy.tabs.menu(id, x, y), [t.id, 40, 20]);
    m = await t.menu();
    assert.equal(ids(m.entries)[2], 'tab.reopen', 'a closed tab can be reopened');
    await t.invoke('test_context_pick', { id: 'tab.reopen' });
    await until(async () => (await t.tabs()).length === 2, 'reopened');

    await t.g.ui.evaluate(([id, x, y]) => window.guppy.tabs.menu(id, x, y), [t.id, 40, 20]);
    await t.menu();
    await t.invoke('test_context_pick', { id: 'tab.closeOthers' });
    await until(async () => { const l = await t.tabs(); return l.length === 1 && l[0].id === t.id && l[0].active; }, 'other tabs closed, the clicked one active');

    await t.g.ui.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await t.tabs()).length === 2, 'second tab');
    const extra = (await t.tabs()).find((x) => x.id !== t.id);
    await t.g.ui.evaluate(([id, x, y]) => window.guppy.tabs.menu(id, x, y), [extra.id, 40, 20]);
    await t.menu();
    await t.invoke('test_context_pick', { id: 'tab.moveToNewWindow' });
    await until(async () => (await t.invoke('test_state')).webviews.some((w) => w.label === 'ui-2'), 'a new window received the tab');
    await until(async () => (await t.tabs()).length === 1, 'the tab left the first window');

    await assert.rejects(t.g.ui.evaluate(() => window.guppy.tabs.menu(9999, 10, 10)), /Unknown tab/);
    await assert.rejects(t.g.ui.evaluate(() => window.guppy.tabs.menu(1, -5, 10)), /invalid coordinates/);
  } finally {
    await t.stop();
  }
});

test('the menus follow the language, and no default menu of the browser is allowed', { timeout: 300000 }, async () => {
  const t = await start('fr');
  try {
    let m = await t.rightClick(t.tab(), '#l');
    assert.deepEqual(labels(m.entries), ['ctx.openLink', 'ctx.copyLink', 'toolbar.back', 'toolbar.forward', 'toolbar.reload', 'ctx.inspect'].map((k) => fr[k]));
    m = await t.rightClick(t.tab(), '#i');
    assert.equal(labels(m.entries)[0], fr['ctx.copyImage']);
    m = await t.rightClick(t.g.ui, '.tab');
    assert.deepEqual(labels(m.entries), ['menu.closeTab', 'tabs.closeOthers', 'menu.reopen', 'tabs.duplicate', 'tabs.pin', 'tabs.mute', 'tabs.keepAwake', 'tabs.splitOpen', 'tabs.moveToNewWindow'].map((k) => fr[k]));
    const state = await t.invoke('test_state');
    for (const w of state.webviews) assert.equal(w.lockDown?.contextMenus, true, `${w.label}: the browser menu is only reachable through the handled event`);
    await t.g.ui.evaluate(() => window.guppy.settings.set({ language: 'en' }));
    await until(async () => (await t.g.ui.evaluate(() => window.guppy.i18n.get())).lang === 'en', 'language switched');
    m = await t.rightClick(t.tab(), '#plain');
    assert.deepEqual(labels(m.entries), ['Back', 'Forward', 'Reload', 'Inspect']);
  } finally {
    await t.stop();
  }
});
