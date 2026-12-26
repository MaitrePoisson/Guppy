// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const FIXTURES = path.join(__dirname, '..', 'fixtures');
const SCRIPT = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'reader', 'extract.js'), 'utf8');
const IN_SELECTION_MODE = `(() => { globalThis.__harpon = 'selection'; try { return (${SCRIPT}\n); } finally { delete globalThis.__harpon; } })()`;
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
let tabId;

before(async () => {
  server = http.createServer((request, response) => {
    const route = request.url.split(/[#?]/)[0];
    const file = path.join(FIXTURES, route.startsWith('/reader/') ? 'reader' : 'harpon', path.basename(route));
    response.setHeader('content-type', 'text/html; charset=utf-8');
    if (!route.endsWith('.html') || !fs.existsSync(file)) { response.statusCode = 404; return response.end('not found'); }
    response.end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-harpon-extract-'));
  g = await launchApp({ language: 'en', userDataDir: dir });
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  await until(async () => (await tabs()).find((t) => t.active)?.title === 'Home', 'home');
  tabId = (await tabs()).find((t) => t.active).id;
});

after(async () => {
  await g?.close().catch(() => {});
  server?.closeAllConnections();
  server?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

async function open(route) {
  const url = `${base}${route}`;
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [tabId, url]);
  return until(async () => {
    const page = g.pages().find((p) => p.url() === url);
    return page && (await page.evaluate(() => document.readyState === 'complete')) ? page : null;
  }, `page ${route}`);
}

const select = (page, from, to) => page.evaluate(([a, b]) => {
  const point = ([selector, which, offset]) => {
    const el = document.querySelector(selector);
    return [which === 'last' ? el.lastChild : el.firstChild, offset];
  };
  const range = document.createRange();
  range.setStart(...point(a));
  range.setEnd(...point(b));
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}, [from, to]);

const pick = async (page, from, to) => {
  await select(page, from, to);
  const raw = await page.evaluate(IN_SELECTION_MODE);
  return raw === null ? null : JSON.parse(raw);
};

test('selection mode: a few words in one paragraph are returned alone, cut at the range bounds', { timeout: 240000 }, async () => {
  const page = await open('/selection.html');
  const before = await page.evaluate(() => document.documentElement.outerHTML);
  const article = await pick(page, ['#p1', 'first', 6], ['#p1', 'first', 24]);
  assert.ok(article.html.includes('one two three four'), article.html);
  assert.doesNotMatch(article.html, /Alpha|five|NOISE|Second/);
  assert.match(article.html, /^<p>/);
  assert.equal(await page.evaluate(() => document.documentElement.outerHTML), before);
  assert.equal(await page.evaluate(() => typeof globalThis.__harpon), 'undefined');
});

test('selection mode: a range across two paragraphs keeps the formatting and drops the noise inside it', { timeout: 240000 }, async () => {
  const page = await open('/selection.html');
  const article = await pick(page, ['#p1', 'first', 40], ['#p2', 'last', 5]);
  assert.ok(article.html.includes('nine ten.'), article.html);
  assert.ok(article.html.includes('<b>bold</b>'), article.html);
  assert.ok(article.html.includes('goes'), article.html);
  assert.doesNotMatch(article.html, /NOISE|Alpha|one two|<table/);
});

test('selection mode: two cells of a table come back inside a whole table, a code line inside a pre, one item inside its list', { timeout: 240000 }, async () => {
  const page = await open('/selection.html');
  const cells = await pick(page, ['#c1', 'first', 0], ['#c2', 'first', 1]);
  assert.match(cells.html, /<table>/);
  assert.ok(cells.html.includes('Tea') && cells.html.includes('3'), cells.html);
  assert.doesNotMatch(cells.html, /Milk|Name/);
  const code = await pick(page, ['#code code', 'first', 0], ['#code code', 'first', 21]);
  assert.match(code.html, /<pre>/);
  assert.ok(code.html.includes('let a = 1;') && code.html.includes('let b = 2;'), code.html);
  const item = await pick(page, ['#l2', 'first', 0], ['#l2', 'first', 11]);
  assert.match(item.html, /<ul><li>second item<\/li><\/ul>/);
  assert.doesNotMatch(item.html, /first item/);
});

test('selection mode: no selection, a collapsed one and a selection inside a field give null', { timeout: 240000 }, async () => {
  const page = await open('/selection.html');
  await page.evaluate(() => getSelection().removeAllRanges());
  assert.equal(await page.evaluate(IN_SELECTION_MODE), null);
  await select(page, ['#p1', 'first', 3], ['#p1', 'first', 3]);
  assert.equal(await page.evaluate(IN_SELECTION_MODE), null);
  await select(page, ['#p1', 'first', 3], ['#p1', 'first', 5]);
  await page.evaluate(() => { const field = document.getElementById('field'); field.focus(); field.select(); });
  assert.equal(await page.evaluate(IN_SELECTION_MODE), null);
});

test('selection mode off: a selection never changes what the extractor returns for the page', { timeout: 240000 }, async () => {
  const page = await open('/reader/article-noisy.html');
  await page.evaluate(() => getSelection().removeAllRanges());
  const plain = await page.evaluate(SCRIPT);
  await page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('p'));
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  assert.equal(await page.evaluate(SCRIPT), plain);
  assert.equal(typeof plain, 'string');
});
