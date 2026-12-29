// Copyright (c) 2026 Maitre Poisson.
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

const ps = (command) => execFileSync('powershell', ['-NoProfile', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ' + command], { encoding: 'utf8', maxBuffer: 16 << 20 });
const clipboard = () => ps('Get-Clipboard -Raw').replace(/\r\n/g, '\n').replace(/\n$/, '');
const setClipboard = (text) => ps(`Set-Clipboard -Value '${text}'`);

const OTHER = '<!doctype html><title>Other pane</title><body><article><h1>Other pane</h1><p id="o">OTHER-PANE-TEXT ' + 'The lighthouse keeper logged every passing ship and every change of the weather. '.repeat(6) + '</p><p>' + 'Each evening the lamp was trimmed, the lens was polished and the log was signed. '.repeat(6) + '</p><p>' + 'Storms came in the autumn and the keeper stayed on the rock until they passed. '.repeat(6) + '</p></article></body>';
const PARAGRAPH = 'The tide tables for the northern bay list every low water, every spring surge and every calm hour. ';
const HUGE = '<!doctype html><title>Huge page</title><body><article><h1>Huge page</h1><p>HUGE-FIRST ' + PARAGRAPH + '</p>' + ('<p>' + PARAGRAPH.repeat(2) + '</p>').repeat(27000) + '<p>HUGE-LAST ' + PARAGRAPH + '</p></article></body>';
const SHORT = '<!doctype html><title>Short sheet</title><body><table><tr><th>Key</th><th>Action</th></tr><tr><td>j</td><td>down</td></tr><tr><td>k</td><td>up</td></tr></table><ul><li class="comment" id="quote">Rowspan 3. Intro</li></ul></body>';
const PDF = '%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
const BLANK = '<!doctype html><title>Blank</title><body><div id="v" style="height:300px"></div></body>';

let server, base, dir, g, requests, logFile;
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
    if (request.url === '/short') return response.end(SHORT);
    if (request.url === '/other') return response.end(OTHER);
    if (request.url === '/blank') return response.end(BLANK);
    if (request.url === '/huge') return response.end(HUGE);
    if (request.url === '/doc.pdf') { response.setHeader('content-type', 'application/pdf'); return response.end(PDF); }
    if (request.url === '/empty' || request.url === '/iframe') return response.end(fs.readFileSync(path.join(FIXTURES, request.url.slice(1) + '.html')));
    response.end(fs.readFileSync(path.join(FIXTURES, 'page.html')));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-harpon-'));
  logFile = path.join(dir, 'app-output.log');
  g = await launchApp({ language: 'en', userDataDir: dir, log: logFile });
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

test('a short table page copies as a table, and a selection inside a comment-like list item is kept', { timeout: 300000 }, async () => {
  const page = await open('/short', 'Short sheet');
  setClipboard('before');
  await menuAt(page, 'table');
  assert.equal(await invoke('test_context_pick', { id: 'clip.copyPage' }), true);
  await until(async () => clipboard() !== 'before', 'the short page reached the clipboard');
  assert.match(clipboard(), /\| Key \| Action \|\n\| --- \| --- \|\n\| j \| down \|\n\| k \| up \|/);
  await page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('quote')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  setClipboard('before');
  await menuAt(page, '#quote');
  assert.equal(await invoke('test_context_pick', { id: 'clip.copySelection' }), true);
  await until(async () => clipboard() !== 'before', 'the selection reached the clipboard');
  assert.match(clipboard(), /Rowspan 3\. Intro/);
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

const fresh = () => until(async () => !(await toast()), 'the previous toast went away', 8000);
async function pickToast(id, re, label) {
  await fresh();
  const started = Date.now();
  assert.equal(await invoke('test_context_pick', { id }), true);
  await toastWith(re, label);
  return Date.now() - started;
}
const stillThere = async (before, route, title) => {
  assert.equal((await tabs()).length, before, 'no tab was opened or closed');
  assert.equal((await tabs()).find((t) => t.active).title, title, 'no navigation');
  assert.ok(site(route), 'the page is still loaded');
};

test('a page with no article and one with no body shows a clear toast and changes nothing', { timeout: 300000 }, async () => {
  const page = await open('/empty', 'No article here');
  const count = (await tabs()).length;
  setClipboard('kept');
  await menuAt(page, '#foot');
  const elapsed = await pickToast('clip.copyPage', /Nothing to copy here|Capture failed/, 'a toast for the page without an article');
  assert.ok(elapsed < 4500, `answered in ${elapsed} ms`);
  assert.equal(clipboard(), 'kept');
  await stillThere(count, '/empty', 'No article here');
});

test('a selection in an iframe or in an input never navigates, never crashes and the input has no Harpon entry', { timeout: 300000 }, async () => {
  const page = await open('/iframe', 'Frame page');
  const count = (await tabs()).length;
  setClipboard('kept');
  await page.evaluate(() => { const f = document.getElementById('field'); f.focus(); f.select(); });
  const field = await menuAt(page, '#field');
  assert.equal(harpon(field), undefined, 'no Harpon entry in a text field');

  const frame = page.frameLocator('#f');
  await frame.locator('#inner').evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  await invoke('test_context_menu');
  const asked = () => invoke('test_context_menu').then((m) => (m && m.entries ? m : null));
  let menu = null;
  for (let attempt = 0; attempt < 3 && !menu; attempt++) {
    await frame.locator('#inner').click({ button: 'right' });
    menu = await until(asked, 'a menu from the frame', 4000).catch(() => null);
  }
  assert.ok(menu, 'the frame has a menu');
  const ids = harpon(menu) || [];
  const id = ids.includes('clip.copySelection') ? 'clip.copySelection' : 'clip.copyPage';
  const elapsed = await pickToast(id, /Copied|Nothing to copy here|Capture failed/, 'a toast for the frame');
  assert.ok(elapsed < 4500, `answered in ${elapsed} ms`);
  if (clipboard() !== 'kept') assert.doesNotMatch(clipboard(), /FIELD-TEXT/, 'the input text is never captured');
  await stillThere(count, '/iframe', 'Frame page');
});

test('a 5 MB page is cut at the ceiling with a clear toast, in time', { timeout: 300000 }, async () => {
  assert.ok(HUGE.length > 5 << 20, 'the page weighs more than 5 MB');
  const page = await open('/huge', 'Huge page');
  const count = (await tabs()).length;
  setClipboard('kept');
  await menuAt(page, 'h1');
  const elapsed = await pickToast('clip.copyPage', /cut because it was too long|Capture failed/, 'the cut toast');
  assert.match(await toastText(), /cut because it was too long/, 'the page was captured, then cut');
  assert.ok(elapsed < 6000, `answered in ${elapsed} ms`);
  const md = clipboard();
  assert.match(md, /HUGE-FIRST/);
  assert.doesNotMatch(md, /HUGE-LAST/, 'the end was cut');
  assert.ok(Buffer.byteLength(md) <= (1 << 20) + 400, `${Buffer.byteLength(md)} bytes`);
  await stillThere(count, '/huge', 'Huge page');
});

test('a PDF gives a clear toast and no navigation', { timeout: 300000 }, async () => {
  const active = (await tabs()).find((t) => t.active);
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [active.id, base + '/doc.pdf']);
  await until(async () => (await tabs()).find((t) => t.active && t.url === base + '/doc.pdf' && !t.loading), 'the PDF tab');
  const count = (await tabs()).length;
  setClipboard('kept');
  await invoke('test_context_menu');
  const asked = () => invoke('test_context_menu').then((m) => (m && m.entries ? m : null));
  const view = await until(async () => g.pages().find((p) => p.url() === base + '/doc.pdf'), 'the PDF page', 8000).catch(() => null);
  let menu = null;
  for (let attempt = 0; attempt < 3 && !menu && view; attempt++) {
    await view.mouse.click(60, 60, { button: 'right' }).catch(() => {});
    menu = await until(asked, 'a menu on the PDF', 4000).catch(() => null);
  }
  process.stdout.write('PDF menu: ' + (menu ? JSON.stringify(harpon(menu)) : 'none') + '\n');
  if (menu && (harpon(menu) || []).includes('clip.copyPage')) {
    const elapsed = await pickToast('clip.copyPage', /Nothing to copy here|Capture failed|Copied/, 'a toast for the PDF');
    assert.ok(elapsed < 4500, `answered in ${elapsed} ms`);
    if (clipboard() !== 'kept') assert.doesNotMatch(clipboard(), /%PDF/, 'raw PDF bytes are never copied');
  }
  assert.equal((await tabs()).length, count, 'no tab was opened or closed');
  assert.equal((await tabs()).find((t) => t.active).url, base + '/doc.pdf', 'no navigation');
});

test('a tab put to sleep after the menu opened gives the failure toast and nothing else', { timeout: 300000 }, async () => {
  const page = await open('/', 'Harbour notes');
  const original = (await tabs()).find((t) => t.active).id;
  setClipboard('kept');
  await menuAt(page, '#tail');
  await g.ui.evaluate(() => window.guppy.tabs.create('guppy://home'));
  const home = await until(async () => g.pages().find((p) => p.url().includes('guppy.localhost/home')), 'a home page');
  await home.waitForFunction(() => window.guppyInternal && window.guppyInternal.dashboard && window.guppyInternal.dashboard.sleepAll);
  await until(async () => (await home.evaluate(() => window.guppyInternal.dashboard.sleepAll())) >= 1 || (await tabs()).find((t) => t.id === original)?.discarded, 'the first tab sleeps');
  await until(async () => (await tabs()).find((t) => t.id === original)?.discarded, 'the tab is marked asleep');
  await pickToast('clip.copyPage', /Capture failed/, 'the failure toast');
  assert.equal(clipboard(), 'kept');
  assert.ok((await tabs()).find((t) => t.id === original)?.discarded, 'the tab is still asleep');
});

test('capture, pinning and the panel talk to the local origins only, and the captured text reaches no log', { timeout: 300000 }, async () => {
  const page = await open('/', 'Harbour notes');
  const before = requests.length;
  const resources = await page.evaluate(() => performance.getEntriesByType('resource').length);
  await menuAt(page, '#tail');
  await pickToast('clip.pinPage', /Pinned/, 'the pinned toast');
  const panel = await until(async () => { for (const p of g.pages().filter((q) => q.url().includes('clip.html'))) if (await p.locator('.pill').count()) return p; return null; }, 'the panel lists the pin');
  assert.match(await panel.locator('#view').textContent(), /BODY-ONE/, 'the panel shows the pinned text');
  const urls = await panel.evaluate(() => [location.href, ...performance.getEntriesByType('resource').map((r) => r.name)]);
  assert.ok(urls.length >= 2 && urls.every((u) => /^https?:\/\/(tauri|ipc|guppy)\.localhost\//.test(u)), `panel requests: ${urls.join(' ')}`);
  assert.equal(requests.length, before, 'the capture and the pin asked the local server for nothing');
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').length), resources, 'nor did the page load anything');

  const log = fs.readFileSync(logFile, 'utf8');
  assert.match(log, /clip: toast/, 'the log was captured');
  for (const text of ['BODY-ONE', 'BODY-TWO', 'OTHER-PANE-TEXT', 'HUGE-FIRST', 'OUTER-TEXT', 'INNER-FRAME-TEXT', 'FIELD-TEXT', 'Thrift']) assert.ok(!log.includes(text), `the log holds ${text}`);
});
