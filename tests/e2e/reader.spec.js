// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'reader');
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

let server;
let dir;
let g;
let base;
const held = [];

const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
const active = async () => (await tabs()).find((t) => t.active);
const toggle = () => g.ui.evaluate(() => window.guppy.reader.toggle());
const open = async (route, title) => {
  const id = (await active()).id;
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, base + route]);
  await until(async () => { const t = await active(); return t.title === title && !t.loading && t.url === base + route; }, `${route} loaded`);
  return id;
};
const readerPage = () => until(async () => {
  const page = g.pages().find((p) => p.url().includes('guppy.localhost/reader'));
  return page && (await page.evaluate(() => document.readyState === 'complete' && document.getElementById('reader').children.length > 0)) ? page : null;
}, 'reader page drawn');
const inReader = async (code) => (await readerPage()).evaluate(code);
const asked = (page, command) => page.evaluate(async (c) => {
  try { return { ok: await (c === 'get' ? window.guppyInternal.reader.get() : window.guppyInternal.reader.exit()) }; } catch (error) { return { error: String(error?.message ?? error) }; }
}, command);

before(async () => {
  server = http.createServer((request, response) => {
    const route = request.url.split(/[#?]/)[0];
    if (route === '/slow') {
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.write('<!doctype html><title>Slow</title><p>still coming');
      held.push(response);
      return;
    }
    if (route === '/busy') {
      response.setHeader('content-type', 'text/html; charset=utf-8');
      const article = fs.readFileSync(path.join(FIXTURES, 'article-noisy.html'), 'utf8');
      return response.end(article.replace('</body>', '<script>setTimeout(() => { for (;;); }, 300)</script></body>'));
    }
    const file = path.join(FIXTURES, path.basename(route));
    if (!route.endsWith('.html') || !fs.existsSync(file)) { response.statusCode = 404; return response.end('not found'); }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-reader-'));
  g = await launchApp({ language: 'en', userDataDir: dir });
  await until(async () => (await active())?.title === 'Home', 'home');
});

after(async () => {
  await g?.close().catch(() => {});
  for (const response of held) response.destroy();
  server?.closeAllConnections();
  server?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test('the reader opens on the article without its noise, leaves to the page and is not recorded', { timeout: 240000 }, async () => {
  const id = await open('/article-noisy.html', 'The tidal garden | Example Daily');
  assert.deepEqual(await toggle(), { state: 'entered' });
  await until(async () => (await active()).reader, 'tab on the reader page');
  const tab = await active();
  assert.equal(tab.url, `${base}/article-noisy.html`, 'the address bar keeps the origin');
  const view = await inReader('window.guppyInternal.reader.get()');
  assert.equal(view.status, 'ok');
  assert.ok(view.article.html.includes('BODY-ONE') && view.article.html.includes('SUBTITLE-ONE'));
  assert.ok(!view.article.html.includes('NOISE-') && !view.article.title.includes('NOISE-'));
  const text = await inReader('document.getElementById("reader").textContent');
  assert.ok(text.includes('BODY-ONE') && !text.includes('NOISE-'), 'the page shows the article only');
  assert.equal(await until(async () => await invoke('test_has_focus', { label: 'tab-' + id }), 'focus'), true, 'the tab view has the focus');
  const urls = (await invoke('history_list', {})).map((e) => e.url);
  assert.ok(!urls.some((u) => u.startsWith('guppy://reader')), 'the reading view is not in the history');

  await g.ui.evaluate((i) => window.guppy.tabs.action(i, 'reload'), id);
  await sleep(600);
  assert.equal((await inReader('window.guppyInternal.reader.get()')).status, 'ok', 'reload keeps the reading view');
  assert.equal((await active()).reader, true);

  assert.deepEqual(await toggle(), { state: 'exited' });
  await until(async () => !(await active()).reader, 'back on the page');
  assert.equal((await invoke('test_state')).webviews.find((w) => w.label === 'tab-' + id).url, `${base}/article-noisy.html`);

  assert.deepEqual(await toggle(), { state: 'entered' });
  await until(async () => (await active()).reader, 'reader again');
  await g.ui.evaluate((i) => window.guppy.tabs.action(i, 'back'), id);
  await until(async () => !(await active()).reader && (await active()).url === `${base}/article-noisy.html`, 'Back returns to the origin');
});

test('the exit button path of the page returns to the origin, and a lost article is reported as missing', { timeout: 240000 }, async () => {
  const id = await open('/article-noisy.html', 'The tidal garden | Example Daily');
  assert.deepEqual(await toggle(), { state: 'entered' });
  await readerPage();
  await inReader('window.guppyInternal.reader.exit()');
  await until(async () => !(await active()).reader, 'exit by the page');
  assert.deepEqual(await toggle(), { state: 'entered' });
  await readerPage();
  await invoke('test_reader_set', { id, article: null });
  await g.ui.evaluate((i) => window.guppy.tabs.action(i, 'reload'), id);
  await until(async () => (await inReader('window.guppyInternal.reader.get()')).status === 'missing', 'missing after the store is emptied');
  assert.equal((await inReader('window.guppyInternal.reader.get()')).url, `${base}/article-noisy.html`);
  await toggle();
  await until(async () => !(await active()).reader, 'leave the lost view');
});

test('a page without an article opens the empty view', { timeout: 240000 }, async () => {
  await open('/no-content.html', 'Start page');
  assert.deepEqual(await toggle(), { state: 'entered' });
  await readerPage();
  const view = await inReader('window.guppyInternal.reader.get()');
  assert.deepEqual(view, { status: 'empty', url: `${base}/no-content.html` });
  assert.equal(await inReader('document.getElementById("reader").textContent'), 'No readable article was found on this page.');
  assert.deepEqual(await toggle(), { state: 'exited' });
  await until(async () => !(await active()).reader, 'back on the page');
});

test('only the reading page of a tab can read or leave the reading view', { timeout: 240000 }, async () => {
  await open('/article-noisy.html', 'The tidal garden | Example Daily');
  for (const command of ['reader_get', 'reader_exit']) {
    const result = await g.ui.evaluate((c) => window.__TAURI__.core.invoke(c).then(() => 'allowed', () => 'refused'), command);
    assert.equal(result, 'refused', `${command} from the interface`);
  }
  const web = g.pages().find((p) => p.url() === `${base}/article-noisy.html`);
  const fromWeb = await web.evaluate(async () => {
    try { await window.__TAURI_INTERNALS__.invoke('reader_get'); return 'allowed'; } catch { return 'refused'; }
  });
  assert.equal(fromWeb, 'refused', 'reader_get from a web page');
  await g.ui.evaluate(() => window.guppy.tabs.create('guppy://history'));
  const history = await until(async () => g.pages().find((p) => p.url().includes('guppy.localhost/history')), 'history page');
  await until(async () => history.evaluate(() => typeof window.guppyInternal?.reader?.get === 'function'), 'history bridge');
  for (const command of ['get', 'exit']) {
    const result = await asked(history, command);
    assert.ok(result.error && /not allowed|not the reader/.test(result.error), `${command} from another guppy page: ${JSON.stringify(result)}`);
  }
  assert.deepEqual(await toggle(), { state: 'unavailable' }, 'a guppy page other than the reader has no reading view');
  assert.equal((await active()).url, 'guppy://history');
});

test('a page still loading or that does not answer gives unavailable and no navigation', { timeout: 240000 }, async () => {
  const id = (await active()).id;
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, base + '/slow']);
  await until(async () => { const t = await active(); return t.url === base + '/slow' && t.loading; }, 'slow page loading');
  assert.deepEqual(await toggle(), { state: 'unavailable' });
  assert.equal((await active()).reader, false);
  await open('/busy', 'The tidal garden | Example Daily').catch(() => {});
  await until(async () => (await active()).url === base + '/busy', 'busy page');
  await sleep(900);
  const started = Date.now();
  assert.deepEqual(await toggle(), { state: 'unavailable' });
  assert.ok(Date.now() - started < 9000, 'answers within the delay');
  assert.equal((await active()).reader, false, 'no navigation');
  assert.equal((await active()).url, base + '/busy');
});
