// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'harpon');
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

const ps = (command) => execFileSync('powershell', ['-NoProfile', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ' + command], { encoding: 'utf8' });
const clipboard = () => ps('Get-Clipboard -Raw').replace(/\r\n/g, '\n').replace(/\n$/, '');
const setClipboard = (text) => ps(`Set-Clipboard -Value '${text}'`);

const OTHER = '<!doctype html><title>Other pane</title><body><article><h1>Other pane</h1><p id="o">OTHER-PANE-TEXT ' + 'The lighthouse keeper logged every passing ship and every change of the weather. '.repeat(6) + '</p><p>' + 'Each evening the lamp was trimmed, the lens was polished and the log was signed. '.repeat(6) + '</p><p>' + 'Storms came in the autumn and the keeper stayed on the rock until they passed. '.repeat(6) + '</p></article></body>';
const BLANK = '<!doctype html><title>Blank</title><body><div id="v" style="height:300px"></div></body>';

let server, base, dir, g, requests;
const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
const site = (route) => g.pages().filter((p) => p.url() === base + route).at(-1);
const toast = () => g.pages().find((p) => p.url().includes('toast.html'));
const toastText = async () => (await toast()?.evaluate(() => document.getElementById('toast').textContent)) || '';

async function open(route, title) {
  const active = (await tabs()).find((t) => t.active);
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [active.id, base + route]);
  await until(async () => (await tabs()).find((t) => t.active && t.title === title && !t.loading), 'page ' + route);
  return until(async () => { const p = site(route); return p && (await p.evaluate(() => document.readyState === 'complete')) ? p : null; }, 'document ' + route);
}

async function menuAt(page, selector) {
  await invoke('test_context_menu');
  const asked = () => invoke('test_context_menu').then((m) => (m && m.entries ? m : null));
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.locator(selector).click({ button: 'right' });
    const menu = await until(asked, 'a menu was requested', 4000).catch(() => null);
    if (menu) return menu;
  }
  throw new Error(`timed out: a menu was requested on ${page.url()}`);
}
const harpon = (menu) => menu.entries.find((e) => e.type === 'submenu')?.items.map((i) => i.id);
const toastWith = (re, label) => until(async () => re.test(await toastText()), label, 15000);

before(async () => {
  requests = [];
  server = http.createServer((request, response) => {
    requests.push(request.url);
    response.setHeader('content-type', 'text/html; charset=utf-8');
    if (request.url === '/other') return response.end(OTHER);
    if (request.url === '/blank') return response.end(BLANK);
    response.end(fs.readFileSync(path.join(FIXTURES, 'page.html')));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-harpon-'));
  g = await launchApp({ language: 'en', userDataDir: dir });
  await until(async () => (await tabs()).find((t) => t.active)?.url === 'guppy://home', 'home');
});

after(async () => {
  await g?.close().catch(() => {});
  server?.closeAllConnections();
  server?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test('the menu offers the Harpon entries on a page and on a selection, none on guppy://home', { timeout: 300000 }, async () => {
  const home = await until(async () => g.pages().find((p) => p.url().includes('guppy.localhost/home')), 'home page');
  const none = await menuAt(home, 'body');
  assert.ok(!JSON.stringify(none.entries).includes('clip.'), 'no Harpon entry on guppy://home');

  const page = await open('/', 'Harbour notes');
  const plain = await menuAt(page, '#tail');
  assert.deepEqual(harpon(plain), ['clip.copyPage', 'clip.pinPage']);

  await page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('intro')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  const selected = await menuAt(page, '#intro');
  assert.deepEqual(harpon(selected), ['clip.copySelection', 'clip.copyPage', 'clip.pinSelection', 'clip.pinPage']);
});

test('Copy page as Markdown keeps the article, the table, the code, the list and the link, and leaves the noise out', { timeout: 300000 }, async () => {
  const page = await open('/', 'Harbour notes');
  const before = requests.length;
  const resources = await page.evaluate(() => performance.getEntriesByType('resource').length);
  setClipboard('before');
  await menuAt(page, '#tail');
  assert.equal(await invoke('test_context_pick', { id: 'clip.copyPage' }), true);
  await until(async () => clipboard() !== 'before', 'the Markdown reached the clipboard');
  const md = clipboard();
  assert.match(md, /BODY-ONE/);
  assert.match(md, /BODY-TWO/);
  assert.doesNotMatch(md, /NOISE-/, 'no menu, ad, cookie banner, sidebar or footer');
  assert.match(md, /\| Plant \| Count \|\n\| --- \| --- \|\n\| Thrift \| 41 \|\n\| Samphire \| 17 \|/, 'the table');
  assert.match(md, /```[a-z]*\nconst total = 41 \+ 17;\nconsole\.log\(total\);\n```/, 'the code block');
  assert.match(md, /^[-*] first tide gauge\n[-*] second tide gauge$/m, 'the list');
  assert.match(md, /\[Read the full survey\]\(http:\/\/127\.0\.0\.1:\d+\/more\)/, 'the link, made absolute');
  await toastWith(/Copied as Markdown/, 'the copied toast');
  assert.equal(requests.length, before, 'the capture asked the server for nothing');
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').length), resources, 'nor did the page load anything');
  assert.equal(await page.evaluate(() => typeof globalThis.__harpon), 'undefined');
});

test('Copy selection as Markdown holds the selection only', { timeout: 300000 }, async () => {
  const page = await open('/', 'Harbour notes');
  await page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('tail')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  setClipboard('before');
  await menuAt(page, '#tail');
  assert.equal(await invoke('test_context_pick', { id: 'clip.copySelection' }), true);
  await until(async () => clipboard() !== 'before', 'the selection reached the clipboard');
  const md = clipboard();
  assert.match(md, /BODY-TWO/);
  assert.match(md, /\[Read the full survey\]\(/, 'its link survives');
  assert.doesNotMatch(md, /BODY-ONE|NOISE-|Thrift|total|tide gauge/, 'nothing outside the selection');
});

test('an empty page or guppy:// shows a failure toast, keeps the clipboard and the tab', { timeout: 300000 }, async () => {
  const blank = await open('/blank', 'Blank');
  setClipboard('kept');
  await menuAt(blank, '#v');
  await invoke('test_context_pick', { id: 'clip.copyPage' });
  await toastWith(/Nothing to copy here|Capture failed/, 'a toast for the empty page');
  assert.equal(clipboard(), 'kept');

  await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
  const settings = await until(async () => g.pages().find((p) => p.url().includes('guppy.localhost/settings')), 'settings page');
  await menuAt(settings, 'body');
  await invoke('test_context_pick', { id: 'clip.copyPage' });
  await toastWith(/Capture failed/, 'a failure toast on guppy://');
  assert.equal(clipboard(), 'kept');
  assert.ok((await tabs()).length >= 2, 'the app is still there with its tabs');
  assert.ok(site('/blank'), 'the blank page did not navigate');
});

test('in split view the entry acts on the pane under the cursor, not on the active tab', { timeout: 300000 }, async () => {
  const left = await open('/', 'Harbour notes');
  const first = (await tabs()).find((t) => t.active).id;
  const second = await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/other');
  await until(async () => (await tabs()).find((t) => t.id === second && t.title === 'Other pane' && !t.loading), 'other page');
  await invoke('tabs_activate', { id: first });
  await invoke('split_open', { tab: second });
  await until(async () => (await invoke('split_state'))?.shown, 'split view');
  await invoke('tabs_activate', { id: first });
  const right = await until(async () => site('/other'), 'right pane page');
  setClipboard('before');
  const menu = await menuAt(right, '#o');
  assert.equal(menu.tab, second, 'the menu belongs to the pane that was clicked');
  assert.equal(await invoke('test_context_pick', { id: 'clip.copyPage' }), true);
  await until(async () => clipboard() !== 'before', 'the clipboard changed').catch(async (e) => { throw new Error(`${e.message}: toast '${await toastText()}'`); });
  const md = clipboard();
  assert.match(md, /OTHER-PANE-TEXT/);
  assert.doesNotMatch(md, /BODY-ONE|BODY-TWO/, 'the other pane was not captured');
  assert.ok(left, 'the left pane is still there');
  await invoke('split_close');
});
