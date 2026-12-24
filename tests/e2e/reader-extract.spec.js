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
const SCRIPT = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'reader', 'extract.js'), 'utf8');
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

const bigPage = () => {
  const paragraph = `<p>${'The survey volunteers walked the quay at dawn and counted every plant they could find. '.repeat(3)}</p>\n`;
  return `<!doctype html><html lang="en"><title>Big page</title><body><main><article><h1>Big page</h1>${paragraph.repeat(Math.ceil(5000000 / paragraph.length))}</article></main></body></html>`;
};

let server;
let dir;
let g;
let base;
let tabId;

before(async () => {
  server = http.createServer((request, response) => {
    const route = request.url.split(/[#?]/)[0];
    response.setHeader('content-type', 'text/html; charset=utf-8');
    if (route === '/big.html') return response.end(bigPage());
    const file = path.join(FIXTURES, path.basename(route));
    if (!route.endsWith('.html') || !fs.existsSync(file)) { response.statusCode = 404; return response.end('not found'); }
    if (route === '/trusted.html') response.setHeader('content-security-policy', "require-trusted-types-for 'script'");
    response.end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-reader-extract-'));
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

async function open(name) {
  const url = `${base}/${name}`;
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [tabId, url]);
  return until(async () => {
    const page = g.pages().find((p) => p.url() === url);
    return page && (await page.evaluate(() => document.readyState === 'complete')) ? page : null;
  }, `page ${name}`);
}

async function extract(name) {
  const page = await open(name);
  const raw = await page.evaluate(SCRIPT);
  return { page, raw, article: raw === null ? null : JSON.parse(raw) };
}

const NOISE = /NOISE-[A-Z]+/;

test('extractor: a noisy article keeps its content and loses every kind of noise, and the page is left untouched', { timeout: 240000 }, async () => {
  const page = await open('article-noisy.html');
  const before = await page.evaluate(() => document.documentElement.outerHTML);
  const raw = await page.evaluate(SCRIPT);
  assert.equal(typeof raw, 'string');
  const article = JSON.parse(raw);
  assert.equal(article.title, 'The tidal garden');
  assert.equal(article.site, 'Example Daily');
  assert.equal(article.byline, 'Ada Marsh');
  assert.equal(article.lang, 'en');
  assert.equal(article.url, `${base}/article-noisy.html`);
  for (const wanted of ['BODY-ONE', 'BODY-TWO', 'SUBTITLE-ONE']) assert.ok(article.html.includes(wanted), wanted);
  assert.doesNotMatch(article.html, NOISE);
  assert.doesNotMatch(article.html, /<h1/);
  assert.ok(article.html.includes(`<img src="${base}/img/tide.jpg" alt="Low tide at the quay">`), article.html);
  assert.ok(article.html.includes(`<a href="${base}/more">Read the full survey</a>`), article.html);
  assert.deepEqual(article.images, [`${base}/img/tide.jpg`]);
  assert.ok(article.text > 280);
  assert.equal(await page.evaluate(() => document.documentElement.outerHTML), before);
});

test('extractor: an article header gives its title, author and date', { timeout: 240000 }, async () => {
  const { article } = await extract('article-header.html');
  assert.equal(article.title, 'Le jardin des marées');
  assert.equal(article.byline, 'Ada Marsh');
  assert.equal(article.date, '2026-03-14T09:30:00Z');
  assert.equal(article.lang, 'fr');
  assert.ok(article.html.includes('BODY-ONE') && article.html.includes('SUBTITLE-ONE'));
  assert.doesNotMatch(article.html, NOISE);
});

test('extractor: a blog, a page without semantic tags and a whole-page form give a body and the right title', { timeout: 240000 }, async () => {
  const cases = [['blog.html', 'Salt notes'], ['soup.html', 'Notes on salt'], ['aspnet.html', 'Salt harvest']];
  for (const [name, title] of cases) {
    const { article } = await extract(name);
    assert.ok(article, name);
    assert.equal(article.title, title, name);
    for (const wanted of ['BODY-ONE', 'BODY-TWO', 'SUBTITLE-ONE']) assert.ok(article.html.includes(wanted), `${name} ${wanted}`);
    assert.doesNotMatch(article.html, NOISE, name);
    assert.doesNotMatch(article.html, /<(form|input)/, name);
    assert.ok(article.html.includes('<p>'), `${name} paragraphs`);
  }
  const soup = (await extract('soup.html')).article;
  assert.ok(soup.html.indexOf('BODY-ONE') < soup.html.indexOf('BODY-TWO'));
  assert.match(soup.html, /<p>[^<]*BODY-ONE[^<]*<\/p>/);
});

test('extractor: a page of links and a form has no article', { timeout: 240000 }, async () => {
  const { raw } = await extract('no-content.html');
  assert.equal(raw, null);
});

test('extractor: addresses are absolute, lazy and responsive images are read, pixels and script links are removed', { timeout: 240000 }, async () => {
  const { article } = await extract('lazy.html');
  assert.deepEqual(article.images, [`${base}/img/lazy.jpg`, `${base}/img/small-480.jpg`, `${base}/img/pic.jpg`]);
  assert.ok(article.html.includes(`<a href="${base}/relative/page">relative</a>`), article.html);
  assert.ok(article.html.includes('<a href="https://elsewhere.test/x?a=1&amp;b=2">absolute</a>'), article.html);
  assert.doesNotMatch(article.html, /javascript:|#top|tracker\.test|href="\/|src="\//);
  assert.ok(article.html.includes('script') && article.html.includes('anchor'));
});

test('extractor: scripts, handlers, frames and hidden elements are gone, ordinary class names do not hide content', { timeout: 240000 }, async () => {
  const page = await open('hostile.html');
  await sleep(500);
  const pwnedBefore = await page.evaluate(() => String(window.pwned));
  const article = JSON.parse(await page.evaluate(SCRIPT));
  assert.ok(article, 'extracted');
  for (const wanted of ['KEEP-READ', 'KEEP-SHADOW', 'KEEP-THREAD', 'BODY-ONE', 'BODY-TWO']) assert.ok(article.html.includes(wanted), wanted);
  assert.doesNotMatch(article.html, /NOISE|<script|<iframe|<svg|\son\w+=|javascript:|style=|class=|hidden/i);
  assert.equal(await page.evaluate(() => String(window.pwned)), pwnedBefore);
});

test('extractor: a page that requires Trusted Types is extracted without error', { timeout: 240000 }, async () => {
  const { article } = await extract('trusted.html');
  assert.ok(article.html.includes('BODY-ONE') && article.html.includes('BODY-TWO'));
});

test('extractor: a 5 MB page is cut at a block boundary under 1.5 MB', { timeout: 240000 }, async () => {
  const { article } = await extract('big.html');
  assert.ok(article.html.length <= 1500000, `length ${article.html.length}`);
  assert.ok(article.html.length > 1000000, `length ${article.html.length}`);
  assert.ok(article.html.endsWith('</p>'), article.html.slice(-40));
  assert.equal(article.title, 'Big page');
});
