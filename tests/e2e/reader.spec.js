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
const seen = [];
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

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
    if (route === '/big.html') {
      response.setHeader('content-type', 'text/html; charset=utf-8');
      const paragraph = `<p>${'The survey volunteers walked the quay at dawn and counted every plant they could find. '.repeat(3)}</p>\n`;
      return response.end(`<!doctype html><html lang="en"><title>Big page</title><body><main><article><h1>Big page</h1>${paragraph.repeat(Math.ceil(5000000 / paragraph.length))}</article></main></body></html>`);
    }
    if (route === '/giant.svg') {
      response.setHeader('content-type', 'image/svg+xml');
      return response.end('<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="3000"><rect width="4000" height="3000" fill="#789"/></svg>');
    }
    if (route.endsWith('.png')) {
      seen.push({ host: request.headers.host.split(':')[0], path: route, referer: request.headers.referer });
      response.setHeader('content-type', 'image/png');
      return response.end(PIXEL);
    }
    const file = path.join(FIXTURES, path.basename(route));
    if (!route.endsWith('.html') || !fs.existsSync(file)) { response.statusCode = 404; return response.end('not found'); }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-reader-'));
  g = await launchApp({ language: 'en', userDataDir: dir, env: { GUPPY_ADBLOCK_RULES: '||localhost^$third-party\n' } });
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
  assert.ok(text.includes('BODY-ONE') && text.includes('SUBTITLE-ONE') && !text.includes('NOISE-'), 'the page shows the article only');
  const shape = await inReader(`({ banner: document.querySelectorAll('header[role=banner]').length, main: document.querySelectorAll('main').length, article: document.querySelectorAll('main article').length, h1: document.querySelector('article h1').textContent, info: document.querySelector('.reader-info')?.textContent, lang: document.querySelector('article').lang, title: document.title })`);
  assert.equal(shape.banner, 1);
  assert.equal(shape.main, 1);
  assert.equal(shape.article, 1);
  assert.equal(shape.h1, view.article.title);
  assert.equal(shape.title, view.article.title);
  assert.equal(shape.lang, view.article.lang);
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
  assert.equal(await inReader('document.querySelector(".reader-state p").textContent'), 'No readable article was found on this page.');
  assert.equal(await inReader('document.activeElement.textContent'), 'Back to the page', 'the button has the focus');
  await inReader('document.activeElement.click()');
  await until(async () => !(await active()).reader, 'back on the page by the button');
  assert.equal((await active()).url, `${base}/no-content.html`);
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

const HOSTILE = (port) => `<p>SAFE-TEXT</p><script>window.__pwned = 1</script><img src="x" onerror="window.__pwned = 2"><a href="javascript:window.__pwned = 3">JSLINK</a><svg onload="window.__pwned = 4"><a href="http://a.test/svg">SVGLINK</a><script>window.__pwned = 6</script></svg><p style="color:red" class="c" id="i" data-x="1" onclick="window.__pwned = 5">STYLED</p><img srcset="http://127.0.0.1:${port}/srcset.png 1x" src="http://127.0.0.1:${port}/pixel.png" data-src="http://127.0.0.1:${port}/lazy.png" alt="PIX"><iframe src="http://127.0.0.1:${port}/slow"></iframe><a href="http://a.test/ok" target="_blank" onclick="window.__pwned = 7">OKLINK</a><img src="http://localhost:${port}/ad.png" alt="AD"><style>body{display:none}</style>`;

const enterWith = async (html, ...extra) => {
  const id = await open('/article-noisy.html', 'The tidal garden | Example Daily');
  assert.deepEqual(await toggle(), { state: 'entered' });
  await readerPage();
  const article = { title: 'Set title', byline: 'A. Writer', site: 'Example', date: '2026-03-05', lang: 'fr-CA', url: `${base}/article-noisy.html`, html, text: 100, images: [] };
  await invoke('test_reader_set', { id, article });
  await g.ui.evaluate((i) => window.guppy.tabs.action(i, 'reload'), id);
  await until(async () => (await readerPage()).evaluate(() => document.querySelector('.reader-body')?.textContent.length > 0 && document.title === 'Set title'), 'set article drawn');
  return id;
};
const leave = async () => {
  await inReader('document.getElementById("exit").click()');
  await until(async () => !(await active()).reader, 'left the reading view');
};

test('hostile content is neutralised, images load under the policy and the ad filter still applies', { timeout: 240000 }, async () => {
  seen.length = 0;
  const port = Number(new URL(base).port);
  await enterWith(HOSTILE(port));
  const page = await readerPage();
  await until(async () => seen.some((r) => r.path === '/pixel.png'), 'the article image is requested');
  await sleep(1200);
  const dom = await page.evaluate(() => {
    const allowed = { a: ['href', 'rel'], img: ['src', 'alt', 'referrerpolicy', 'loading', 'width', 'height'] };
    const body = document.querySelector('.reader-body');
    const bad = [...body.querySelectorAll('*')].flatMap((el) => [...el.attributes].filter((a) => !(allowed[el.localName] || []).includes(a.name)).map((a) => el.localName + '@' + a.name));
    const images = [...body.querySelectorAll('img')].map((i) => ({ alt: i.alt, loaded: i.naturalWidth, policy: i.getAttribute('referrerpolicy') }));
    const links = [...body.querySelectorAll('a')].map((a) => ({ text: a.textContent, href: a.getAttribute('href'), rel: a.rel, target: a.getAttribute('target') }));
    return { pwned: window.__pwned, bad, tags: [...body.querySelectorAll('script, svg, iframe, style, [style], [class], [id]')].length, images, links, text: body.textContent, display: getComputedStyle(document.body).display, lang: document.querySelector('article').lang };
  });
  assert.equal(dom.pwned, undefined, 'no script ran');
  assert.deepEqual(dom.bad, [], 'no attribute outside the white list');
  assert.equal(dom.tags, 0);
  assert.notEqual(dom.display, 'none');
  assert.ok(dom.text.includes('SAFE-TEXT') && dom.text.includes('STYLED') && dom.text.includes('JSLINK') && dom.text.includes('SVGLINK') === false);
  assert.deepEqual(dom.links, [{ text: 'OKLINK', href: 'http://a.test/ok', rel: 'noopener noreferrer', target: null }]);
  assert.deepEqual(dom.images.map((i) => i.alt), ['', 'PIX', 'AD']);
  assert.ok(dom.images[1].loaded > 0, 'the article image loads');
  assert.deepEqual(dom.images.map((i) => i.policy), ['no-referrer', 'no-referrer', 'no-referrer']);
  assert.equal(dom.lang, 'fr-CA');
  const shown = seen.filter((r) => r.path === '/pixel.png');
  assert.ok(shown.length && shown.every((r) => r.referer === undefined), 'no referrer sent with the image');
  assert.equal(dom.images[2].loaded, 0, 'the image of a filtered domain does not load ');
  assert.deepEqual(seen.filter((r) => r.path === '/ad.png' || r.path === '/srcset.png' || r.path === '/lazy.png'), [], 'the blocked and the forbidden images were never requested');
  assert.equal(await inReader('document.querySelector(".reader-info").textContent.startsWith("A. Writer · Example")'), true);
  await leave();
});

test('Escape and Back leave the reading view, a followed link returns to it with Back, the bookmark uses the origin', { timeout: 240000 }, async () => {
  const id = await enterWith(`<p>FIRST-PARA</p><p><a href="${base}/no-content.html">GO-ON</a></p>`);
  await invoke('test_shortcut', { chord: 'ctrl+d' });
  await until(async () => (await active()).bookmarked, 'bookmarked from the reading view');
  const marks = JSON.stringify(await invoke('bookmarks_list', {}));
  assert.ok(marks.includes(`${base}/article-noisy.html`) && !marks.includes('guppy://reader'), 'the bookmark holds the origin');
  await invoke('test_shortcut', { chord: 'ctrl+d' });
  await inReader('document.querySelector(".reader-body a").click()');
  await until(async () => { const t = await active(); return !t.reader && t.url === `${base}/no-content.html` && !t.loading; }, 'link followed');
  await g.ui.evaluate((i) => window.guppy.tabs.action(i, 'back'), id);
  await until(async () => (await active()).reader, 'Back returns to the reading view');
  await until(async () => (await readerPage()).evaluate(() => document.querySelector('.reader-body')?.textContent.includes('FIRST-PARA')), 'with its content');
  await (await readerPage()).keyboard.press('Escape');
  await until(async () => !(await active()).reader, 'Escape leaves');
  assert.equal((await active()).url, `${base}/article-noisy.html`);
});

test('a reading address without an article in memory shows the missing view with a way back', { timeout: 240000 }, async () => {
  const origin = `${base}/article-noisy.html`;
  await g.ui.evaluate((u) => window.guppy.tabs.create(u), 'guppy://reader?u=' + encodeURIComponent(origin));
  const page = await until(async () => g.pages().find((p) => p.url().includes('guppy.localhost/reader')), 'reader page');
  await until(async () => page.evaluate(() => document.querySelector('.reader-state')), 'missing state');
  assert.equal(await page.evaluate('document.querySelector(".reader-state p").textContent'), 'This reading view is no longer available. Go back to the page and open it again.');
  assert.equal(await page.evaluate('document.activeElement.textContent'), 'Back to the page');
  await page.evaluate('document.activeElement.click()');
  await until(async () => { const t = await active(); return !t.reader && t.url === origin; }, 'back to the origin');
});

test('a private window gives the same reading view', { timeout: 240000 }, async () => {
  const winId = await invoke('test_private_window');
  const ui = await until(async () => {
    for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
      if ((await page.evaluate(() => window.__TAURI__.core.invoke('window_id')).catch(() => null)) === winId) return page;
    }
    return null;
  }, 'private window interface');
  const list = () => ui.evaluate(() => window.guppy.tabs.list());
  const current = async () => (await list()).find((t) => t.active);
  await until(async () => (await current())?.id, 'private tab');
  await ui.evaluate(([i, u]) => window.__TAURI__.core.invoke('nav_go', { id: i, input: u }), [(await current()).id, `${base}/article-noisy.html`]);
  await until(async () => { const t = await current(); return t.title.startsWith('The tidal garden') && !t.loading; }, 'article loaded');
  assert.deepEqual(await ui.evaluate(() => window.guppy.reader.toggle()), { state: 'entered' });
  const page = await until(async () => g.pages().find((p) => p.url().includes('guppy.localhost/reader')), 'private reader page');
  await until(async () => page.evaluate(() => document.querySelector('.reader-body')?.textContent.includes('BODY-ONE')), 'article drawn');
  const text = await page.evaluate('document.getElementById("reader").textContent');
  assert.ok(text.includes('SUBTITLE-ONE') && !text.includes('NOISE-'));
  await page.keyboard.press('Escape');
  await until(async () => !(await current()).reader, 'Escape leaves in the private window');
  await invoke('test_window', { action: 'close', window: `win-${winId}` });
});

const WORDS = 'the harbour authority published its yearly survey and volunteers counted salt tolerant plants along the quay while channels were cleared every spring'.split(' ');
const LONG = Array.from({ length: 150 }, (_, i) => WORDS[(i * 7) % WORDS.length]).join(' ');
const LAYOUT = (port) => `<h2>SECOND-LEVEL</h2><p>${LONG}</p><p>See <a href="http://127.0.0.1:${port}/more">the report</a> and <a href="http://127.0.0.1:${port}/other">another</a>.</p><blockquote>A quoted line.</blockquote><pre>${'x'.repeat(300)}</pre><table><tr><th>Name</th><td>${'w'.repeat(200)}</td></tr></table><img src="http://127.0.0.1:${port}/wide.png" width="2000" height="100" alt="wide">`;

const PROBES = { bg: 'background-color', text: 'color', 'text-2': 'color', link: 'color', border: 'border-top-color', 'quote-bar': 'border-top-color', 'code-bg': 'background-color', focus: 'outline-color' };
const readColors = (page, theme, contrast) => page.evaluate(({ theme, contrast, probes }) => {
  const root = document.documentElement;
  if (theme === 'light') root.setAttribute('data-theme', 'light'); else root.removeAttribute('data-theme');
  if (contrast === 'high') root.setAttribute('data-reader-contrast', 'high'); else root.removeAttribute('data-reader-contrast');
  const probe = document.createElement('i');
  document.body.append(probe);
  const token = (name, property) => {
    probe.style.cssText = '';
    if (property === 'outline-color') probe.style.setProperty('outline', `1px solid var(--gp-reader-${name})`);
    else if (property.startsWith('border')) probe.style.setProperty('border', `1px solid var(--gp-reader-${name})`);
    else probe.style.setProperty(property, `var(--gp-reader-${name})`);
    return getComputedStyle(probe)[property === 'border-top-color' ? 'borderTopColor' : property === 'outline-color' ? 'outlineColor' : property === 'color' ? 'color' : 'backgroundColor'];
  };
  const style = (selector, property) => getComputedStyle(document.querySelector(selector))[property];
  const out = {
    body: { bg: style('body', 'backgroundColor'), text: style('.reader-body p', 'color') },
    link: style('.reader-body a', 'color'), info: style('.reader-info', 'color'),
    quote: { bar: style('blockquote', 'borderInlineStartColor'), text: style('blockquote', 'color') },
    cell: style('table td', 'borderTopColor'), code: style('pre', 'backgroundColor'),
    tokens: Object.fromEntries(Object.entries(probes).map(([name, property]) => [name, token(name, property)])),
  };
  probe.remove();
  return out;
}, { theme, contrast, probes: PROBES });

test('the reading view takes its colors from the reading tokens in both themes and in high contrast, on a readable column', { timeout: 240000 }, async () => {
  const port = Number(new URL(base).port);
  await enterWith(LAYOUT(port));
  const page = await readerPage();
  await page.setViewportSize({ width: 1100, height: 800 }).catch(() => {});
  await until(async () => (await page.evaluate('innerWidth')) >= 1000, 'wide enough');
  const seenSets = new Set();
  for (const [theme, contrast] of [['dark', 'normal'], ['light', 'normal'], ['dark', 'high'], ['light', 'high']]) {
    const c = await readColors(page, theme, contrast);
    const label = `${theme} ${contrast}`;
    assert.equal(c.body.bg, c.tokens.bg, `${label}: background`);
    assert.equal(c.body.text, c.tokens.text, `${label}: text`);
    assert.equal(c.info, c.tokens['text-2'], `${label}: secondary text`);
    assert.equal(c.link, c.tokens.link, `${label}: link`);
    assert.equal(c.cell, c.tokens.border, `${label}: border`);
    assert.equal(c.quote.bar, c.tokens['quote-bar'], `${label}: quote bar`);
    assert.equal(c.code, c.tokens['code-bg'], `${label}: code background`);
    seenSets.add(JSON.stringify(c.tokens));
    if (contrast === 'high') assert.equal(c.tokens.bg, theme === 'dark' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)', `${label}: near-pure background`);
    if (theme === 'dark' && contrast === 'normal') await g.screenshot('reader-dark', page);
    if (theme === 'light' && contrast === 'normal') await g.screenshot('reader-light', page);
  }
  assert.equal(seenSets.size, 4, 'four distinct sets of colors');
  await readColors(page, 'dark', 'normal');

  const shape = await page.evaluate(() => {
    const longText = document.querySelector('.reader-body p').firstChild;
    const range = document.createRange();
    const lines = new Map();
    for (let i = 0; i < longText.length; i++) {
      range.setStart(longText, i);
      range.setEnd(longText, i + 1);
      const rect = range.getClientRects()[0];
      if (rect) lines.set(Math.round(rect.top), (lines.get(Math.round(rect.top)) || 0) + 1);
    }
    const counts = [...lines.values()];
    const pre = document.querySelector('pre');
    const table = document.querySelector('table');
    return {
      width: innerWidth, size: getComputedStyle(document.querySelector('.reader-body p')).fontSize, counts: counts.slice(0, -1),
      underline: [...document.querySelectorAll('.reader-body a')].map((a) => getComputedStyle(a).textDecorationLine),
      imgWidth: document.querySelector('.reader-body img').getBoundingClientRect().width, column: document.querySelector('.reader-article').getBoundingClientRect().width,
      preScrolls: pre.scrollWidth > pre.clientWidth, tableScrolls: getComputedStyle(table).overflowX === 'auto', pageOverflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
  assert.equal(shape.size, '18px');
  assert.ok(shape.counts.length >= 5, `several lines: ${shape.counts}`);
  for (const count of shape.counts) assert.ok(count >= 60 && count <= 80, `${count} characters on a line of ${shape.width}px (${shape.counts})`);
  assert.deepEqual(shape.underline, ['underline', 'underline']);
  assert.ok(shape.imgWidth <= shape.column + 0.5, `image ${shape.imgWidth} in a column of ${shape.column}`);
  assert.ok(shape.preScrolls && shape.tableScrolls && !shape.pageOverflow, `scrolling blocks: ${JSON.stringify(shape)}`);
  await leave();
});

const prefsOf = (page) => page.evaluate(() => {
  const control = (id) => document.getElementById(id);
  const radio = (v) => document.querySelector(`[role=radio][data-contrast=${v}]`);
  const px = getComputedStyle(document.querySelector('.reader-body p')).fontSize;
  return {
    px, label: control('size').textContent, smallerOff: control('smaller').disabled, largerOff: control('larger').disabled,
    contrast: document.documentElement.dataset.readerContrast, checked: [radio('normal'), radio('high')].map((r) => r.getAttribute('aria-checked')),
    tabbable: [radio('normal'), radio('high')].map((r) => r.tabIndex), bg: getComputedStyle(document.body).backgroundColor, text: getComputedStyle(document.querySelector('.reader-body p')).color,
    status: control('announce').textContent,
  };
});

test('the size and the contrast change live by steps of two, are announced, are saved and reach a second reading view', { timeout: 240000 }, async () => {
  const port = Number(new URL(base).port);
  const first = await enterWith(LAYOUT(port));
  const page = await readerPage();
  const click = (id) => page.evaluate((i) => document.getElementById(i).click(), id);
  const settings = () => invoke('settings_get');
  const toolbar = await page.evaluate(() => ({
    toolbar: document.querySelector('[role=toolbar]')?.getAttribute('aria-label'), group: document.querySelector('[role=radiogroup]')?.getAttribute('aria-label'),
    radios: [...document.querySelectorAll('[role=radiogroup] > button[role=radio]')].map((r) => r.textContent), status: document.getElementById('announce').getAttribute('role'),
    names: ['smaller', 'larger'].map((i) => document.getElementById(i).getAttribute('aria-label')),
  }));
  assert.deepEqual(toolbar, { toolbar: 'Reading settings', group: 'Contrast', radios: ['Normal', 'High'], status: 'status', names: ['Smaller text', 'Larger text'] });
  let now = await prefsOf(page);
  assert.deepEqual([now.px, now.label, now.contrast, now.checked, now.tabbable], ['18px', '18 px', 'normal', ['true', 'false'], [0, -1]]);

  await click('larger');
  await until(async () => (await prefsOf(page)).px === '20px', '20 px');
  now = await prefsOf(page);
  assert.deepEqual([now.label, now.status], ['20 px', 'Text size 20 px. Contrast: Normal.']);
  await until(async () => (await settings()).readerFontSize === 20, 'saved 20');

  const sizes = [20];
  while (!(await prefsOf(page)).largerOff) { await click('larger'); sizes.push(parseInt((await until(async () => { const p = await prefsOf(page); return p.px !== `${sizes.at(-1)}px` ? p : null; }, 'next size')).px, 10)); }
  assert.deepEqual(sizes, [20, 22, 24, 26, 28]);
  assert.equal((await prefsOf(page)).label, '28 px');
  await page.evaluate(() => document.getElementById('larger').dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await sleep(300);
  assert.equal((await prefsOf(page)).px, '28px', 'never past the upper bound');
  const down = [];
  while (!(await prefsOf(page)).smallerOff) { const before = (await prefsOf(page)).px; await click('smaller'); down.push(parseInt((await until(async () => { const p = await prefsOf(page); return p.px !== before ? p : null; }, 'previous size')).px, 10)); }
  assert.deepEqual(down, [26, 24, 22, 20, 18, 16, 14]);
  assert.equal((await prefsOf(page)).largerOff, false);
  await until(async () => (await settings()).readerFontSize === 14, 'saved 14');
  assert.equal((await prefsOf(page)).status, 'Text size 14 px. Contrast: Normal.');
  await click('larger');
  await until(async () => (await settings()).readerFontSize === 16, 'saved 16');

  await page.evaluate(() => document.querySelector('[data-contrast=high]').click());
  await until(async () => (await prefsOf(page)).contrast === 'high', 'high contrast');
  now = await prefsOf(page);
  assert.deepEqual([now.checked, now.tabbable, now.bg, now.text, now.status], [['false', 'true'], [-1, 0], 'rgb(0, 0, 0)', 'rgb(255, 255, 255)', 'Text size 16 px. Contrast: High.']);
  await until(async () => (await settings()).readerContrast === 'high', 'saved high');
  await sleep(500);
  await g.screenshot('reader-high', page);

  await page.evaluate(() => { const r = document.querySelector('[data-contrast=high]'); r.focus(); r.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); });
  await until(async () => (await prefsOf(page)).contrast === 'normal', 'arrow key moves the choice');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.contrast), 'normal');
  await page.evaluate(() => document.querySelector('[data-contrast=high]').click());
  await until(async () => (await prefsOf(page)).contrast === 'high', 'high again');

  await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${base}/article-noisy.html`);
  const second = await until(async () => { const t = (await tabs()).find((x) => x.active && x.id !== first); return t && !t.loading && t.title.startsWith('The tidal garden') ? t.id : null; }, 'second tab loaded');
  assert.deepEqual(await toggle(), { state: 'entered' });
  const view = await until(async () => {
    const pages = g.pages().filter((p) => p.url().includes('guppy.localhost/reader'));
    for (const p of pages) if (p !== page && (await p.evaluate(() => document.querySelector('.reader-body')?.textContent.length > 0).catch(() => false))) return p;
    return null;
  }, 'second reading view drawn');
  now = await prefsOf(view);
  assert.deepEqual([now.px, now.contrast, now.bg], ['16px', 'high', 'rgb(0, 0, 0)'], 'a new view starts from the saved values');
  await page.evaluate(() => document.getElementById('larger').click());
  await until(async () => (await prefsOf(view)).px === '18px', 'the second view follows the size');
  await page.evaluate(() => document.querySelector('[data-contrast=normal]').click());
  await until(async () => (await prefsOf(view)).contrast === 'normal', 'the second view follows the contrast');
  assert.equal((await prefsOf(view)).status, '', 'only the view that was changed announces');
  assert.equal((await prefsOf(page)).label, '18 px');

  await invoke('settings_set', { patch: { readerFontSize: 18, readerContrast: 'normal' } });
  await g.ui.evaluate((i) => window.guppy.tabs.close(i), second);
  await until(async () => (await active())?.id === first, 'first tab active again');
  await leave();
});

const press = (chord) => invoke('test_shortcut', { chord });
const tabFocus = (id) => until(async () => await invoke('test_has_focus', { label: 'tab-' + id }), 'the tab view has the focus');
const reading = async (id) => (await tabs()).find((t) => t.id === id).reader;
const askPalette = async () => {
  await press('ctrl+k');
  const page = await until(async () => {
    const found = g.pages().find((p) => p.url().includes('palette.html'));
    return found && (await found.evaluate(() => document.activeElement.id === 'q' && document.getElementById('q').placeholder !== '' && !document.documentElement.classList.contains('i18n-pending'))) ? found : null;
  }, 'palette open with a focused field');
  await page.evaluate(() => { const q = document.getElementById('q'); q.value = 'reading mode'; q.dispatchEvent(new Event('input', { bubbles: true })); });
  await until(async () => page.evaluate(() => document.querySelector('[role=option]')?.textContent.includes('Reader view')), 'the reader action found');
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
  await until(async () => !g.pages().some((p) => p.url().includes('palette.html')), 'palette closed');
};

test('Ctrl+Alt+R, the menu entry and the palette open and leave the reading view, and Escape works right away', { timeout: 240000 }, async () => {
  const id = await open('/article-noisy.html', 'The tidal garden | Example Daily');
  const labels = (entries) => entries.flatMap((e) => (e.type === 'item' ? [[e.id, e.label, e.accel]] : e.type === 'submenu' ? labels(e.items) : []));
  assert.deepEqual(labels(await invoke('test_menu')).find((e) => e[0] === 'reader'), ['reader', 'Reader View', 'Ctrl+Alt+R']);

  assert.equal(await press('ctrl+alt+r'), true);
  await until(async () => reading(id), 'Ctrl+Alt+R opens the reading view');
  await tabFocus(id);
  assert.ok((await readerPage()).url().includes('guppy.localhost/reader'));
  await (await readerPage()).keyboard.press('Escape');
  await until(async () => !(await reading(id)), 'Escape leaves right after the shortcut');

  await press('ctrl+alt+r');
  await until(async () => reading(id), 'opened again');
  await press('ctrl+alt+r');
  await until(async () => !(await reading(id)), 'Ctrl+Alt+R leaves the reading view');
  assert.equal((await active()).url, `${base}/article-noisy.html`);

  assert.equal(await invoke('test_menu_pick', { id: 'reader' }), true);
  await until(async () => reading(id), 'the menu entry opens the reading view');
  await tabFocus(id);
  await invoke('test_menu_pick', { id: 'reader' });
  await until(async () => !(await reading(id)), 'the menu entry leaves it');

  await askPalette();
  await until(async () => reading(id), 'the palette opens the reading view');
  await tabFocus(id);
  await askPalette();
  await until(async () => !(await reading(id)), 'the palette leaves it');
  assert.equal((await active()).url, `${base}/article-noisy.html`);
});

test('the home page and an error page ignore the reading entries', { timeout: 240000 }, async () => {
  const id = (await active()).id;
  await invoke('nav_go', { id, input: 'guppy://home' });
  await until(async () => { const t = await active(); return t.url === 'guppy://home' && !t.loading; }, 'home');
  assert.equal(await press('ctrl+alt+r'), true);
  await invoke('test_menu_pick', { id: 'reader' });
  await sleep(800);
  assert.deepEqual([(await active()).reader, (await active()).url], [false, 'guppy://home']);

  await invoke('nav_go', { id, input: 'http://127.0.0.1:1/' });
  await until(async () => g.pages().some((p) => p.url().includes('guppy.localhost/error')) && !(await active()).loading, 'error page');
  await press('ctrl+alt+r');
  await sleep(800);
  assert.equal((await active()).reader, false);
  assert.ok(g.pages().some((p) => p.url().includes('guppy.localhost/error')) && !g.pages().some((p) => p.url().includes('guppy.localhost/reader')), 'still on the error page');
});

test('in a split view only the tab of the active pane is concerned', { timeout: 240000 }, async () => {
  await open('/article-noisy.html', 'The tidal garden | Example Daily');
  await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/article-noisy.html');
  const second = await until(async () => { const t = await active(); return t.title === 'The tidal garden | Example Daily' && !t.loading && (await tabs()).length > 1 ? t.id : null; }, 'second tab loaded');
  await press('ctrl+shift+s');
  const view = await until(async () => { const v = await invoke('split_state'); return v?.shown ? v : null; }, 'split view open');
  const panes = [view.left, view.right];
  assert.ok(panes.includes(second), `the new tab is in the view: ${JSON.stringify(view)}`);
  const side = async (id) => { await invoke('test_focus', { label: 'tab-' + id }); await until(async () => (await active()).id === id, `pane of tab ${id} active`); };
  for (const mine of [second, panes.find((id) => id !== second)]) {
    const other = panes.find((id) => id !== mine);
    await side(mine);
    await press('ctrl+alt+r');
    await until(async () => reading(mine), `the active pane ${mine} reads`);
    assert.equal(await reading(other), false, 'the other pane is untouched');
    await press('ctrl+alt+r');
    await until(async () => !(await reading(mine)), 'and leaves');
  }
  await press('ctrl+shift+s');
  await until(async () => !(await invoke('split_state')), 'split view closed');
  await g.ui.evaluate((i) => window.guppy.tabs.close(i), second);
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
  assert.equal(await press('ctrl+alt+r'), true);
  const asked = Date.now();
  assert.ok(Array.isArray(await tabs()) && Date.now() - asked < 2000, 'the application answers while the page does not');
});

test('the toolbar button opens and leaves the reading view, follows the page and the language, and announces when it cannot', { timeout: 240000 }, async () => {
  await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/article-noisy.html');
  const id = await until(async () => { const t = await active(); return t.title === 'The tidal garden | Example Daily' && !t.loading ? t.id : null; }, 'fresh tab loaded (the previous one is hung on purpose)');
  const button = () => g.ui.evaluate(() => { const b = document.getElementById('reader'); return { disabled: b.disabled, pressed: b.getAttribute('aria-pressed'), title: b.title, label: b.getAttribute('aria-label') }; });
  assert.deepEqual(await until(async () => { const b = await button(); return b.disabled ? null : b; }, 'button enabled on a web page'), { disabled: false, pressed: 'false', title: 'Reader view (Ctrl+Alt+R)', label: 'Reader view' });

  const order = await g.ui.evaluate(() => [...document.querySelectorAll('#toolbar button:not([hidden]):not(:disabled)')].map((b) => b.id));
  assert.ok(order.indexOf('star') < order.indexOf('reader') && order.indexOf('reader') < order.indexOf('menu'), `keyboard order follows the bar: ${order}`);
  await g.ui.evaluate(() => document.getElementById('reader').focus());
  assert.equal(await g.ui.evaluate(() => document.activeElement.id), 'reader');
  await g.ui.keyboard.press('Enter');
  await until(async () => reading(id), 'the button opens the reading view');
  assert.deepEqual(await until(async () => { const b = await button(); return b.pressed === 'true' ? b : null; }, 'pressed in the reading view'), { disabled: false, pressed: 'true', title: 'Exit reader view (Ctrl+Alt+R)', label: 'Exit reader view' });

  await invoke('settings_set', { patch: { language: 'fr' } });
  await until(async () => (await button()).title === 'Quitter le mode lecture (Ctrl+Alt+R)', 'French label while reading');
  await g.ui.click('#reader');
  await until(async () => !(await reading(id)), 'the button leaves the reading view');
  assert.deepEqual(await until(async () => { const b = await button(); return b.pressed === 'false' ? b : null; }, 'released'), { disabled: false, pressed: 'false', title: 'Mode lecture (Ctrl+Alt+R)', label: 'Mode lecture' });
  await invoke('settings_set', { patch: { language: 'en' } });
  await until(async () => (await button()).title === 'Reader view (Ctrl+Alt+R)', 'English again');

  await g.screenshot('toolbar-reader', g.ui);

  await invoke('nav_go', { id, input: 'guppy://home' });
  await until(async () => (await active()).url === 'guppy://home' && !(await active()).loading, 'home');
  assert.equal((await button()).disabled, true, 'disabled on the home page');
  await invoke('nav_go', { id, input: 'http://127.0.0.1:1/' });
  await until(async () => g.pages().some((p) => p.url().includes('guppy.localhost/error')) && !(await active()).loading, 'error page');
  assert.equal((await button()).disabled, true, 'disabled on an error page, whose shown address is a web one');

  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, base + '/slow']);
  await until(async () => { const t = await active(); return t.url === base + '/slow' && t.loading; }, 'slow page loading');
  const status = () => g.ui.evaluate(() => { const s = document.getElementById('reader-live'); return { role: s.getAttribute('role'), text: s.textContent }; });
  assert.deepEqual(await status(), { role: 'status', text: '' });
  await until(async () => !(await button()).disabled, 'button enabled while loading');
  await g.ui.click('#reader');
  assert.deepEqual(await until(async () => { const s = await status(); return s.text ? s : null; }, 'the unavailable announcement'), { role: 'status', text: 'Reader view unavailable on this page' });
  assert.equal(await reading(id), false);
  await until(async () => (await status()).text === '', 'the announcement goes away', 8000);
  await g.ui.evaluate((i) => window.guppy.tabs.close(i), id);
});

const FR_TITLE = fs.readFileSync(path.join(FIXTURES, 'lang-fr.html'), 'utf8').match(/<title>(.*?)<\/title>/)[1].replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
const focusOf = (page) => page.evaluate(() => {
  const el = document.activeElement;
  const style = getComputedStyle(el);
  return { name: el.id || el.dataset.contrast || (el.localName === 'a' ? 'link' : el.localName), outline: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 };
});
const stepTo = async (page, key, wanted) => {
  await page.keyboard.press(key);
  const now = await focusOf(page);
  assert.equal(now.name, wanted, `${key} reaches ${wanted}`);
  assert.ok(now.outline, `${wanted} shows a focus ring`);
};

test('the keyboard reaches every control in order with a visible focus, the article has the focus on entry, landmarks and language are exposed, Escape leaves', { timeout: 240000 }, async () => {
  const id = await open('/lang-fr.html', FR_TITLE);
  assert.deepEqual(await toggle(), { state: 'entered' });
  const page = await readerPage();
  const shape = await page.evaluate(() => ({
    focus: document.activeElement.localName, tabbable: document.activeElement.tabIndex,
    html: document.documentElement.lang, article: document.querySelector('main article').lang, banner: document.querySelectorAll('header[role=banner]').length, main: document.querySelectorAll('main').length,
    names: [...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') || b.textContent.trim()),
    order: [...document.querySelectorAll('button:not(:disabled):not([tabindex="-1"]), a[href]')].map((el) => el.id || el.dataset.contrast || 'link'),
    groups: [document.querySelector('[role=toolbar]').getAttribute('aria-label'), document.querySelector('[role=radiogroup]').getAttribute('aria-label')],
  }));
  assert.deepEqual(shape, {
    focus: 'article', tabbable: -1, html: 'en', article: 'fr', banner: 1, main: 1,
    names: ['Exit reader view', 'Smaller text', 'Larger text', 'Normal', 'High'], order: ['exit', 'smaller', 'larger', 'normal', 'link', 'link'], groups: ['Reading settings', 'Contrast'],
  });
  assert.ok(!(await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle !== 'none'; })), 'no ring around the whole article');

  await stepTo(page, 'Tab', 'link');
  await stepTo(page, 'Tab', 'link');
  for (const wanted of ['link', 'normal', 'larger', 'smaller', 'exit']) await stepTo(page, 'Shift+Tab', wanted);
  for (const wanted of ['smaller', 'larger', 'normal']) await stepTo(page, 'Tab', wanted);

  await page.keyboard.press('ArrowRight');
  await until(async () => (await prefsOf(page)).contrast === 'high', 'ArrowRight chooses High');
  assert.deepEqual([(await focusOf(page)).name, (await prefsOf(page)).checked], ['high', ['false', 'true']]);
  await page.keyboard.press('ArrowLeft');
  await until(async () => (await prefsOf(page)).contrast === 'normal', 'ArrowLeft chooses Normal');
  assert.equal((await focusOf(page)).name, 'normal');

  await tabFocus(id);
  await page.keyboard.press('Escape');
  await until(async () => !(await reading(id)), 'Escape leaves the reading view');
  assert.equal((await active()).url, `${base}/lang-fr.html`);
});

test('no horizontal scrolling from 360 to 1100 px with a wide table, a giant image, a long word and code, and forced colors keep borders and focus', { timeout: 240000 }, async () => {
  await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/wide.html');
  const id = await until(async () => { const t = await active(); return t.title === 'Wide things | Example Daily' && !t.loading ? t.id : null; }, 'wide page loaded');
  try {
    assert.deepEqual(await toggle(), { state: 'entered' });
    const page = await readerPage();
    await until(async () => page.evaluate(() => !!(document.querySelector('img') && document.querySelector('table td'))), 'the wide article drawn');
    const session = await page.context().newCDPSession(page);
    for (const width of [360, 600, 1100]) {
      await session.send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
      const m = await until(async () => {
        const r = await page.evaluate(() => ({ inner: innerWidth, scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth, bar: document.querySelector('.reader-bar').scrollWidth, img: document.querySelector('img').getBoundingClientRect().right, tableBox: document.querySelector('table').getBoundingClientRect().right, tableScrolls: document.querySelector('table').scrollWidth > document.querySelector('table').clientWidth, preScrolls: document.querySelector('pre').scrollWidth > document.querySelector('pre').clientWidth }));
        return r.inner === width ? r : null;
      }, `${width} px applied`);
      assert.ok(m.scroll <= m.client, `${width} px: page scrolls sideways ${JSON.stringify(m)}`);
      assert.ok(m.bar <= m.client && m.img <= m.client && m.tableBox <= m.client, `${width} px: something sticks out ${JSON.stringify(m)}`);
      if (width === 360) assert.ok(m.tableScrolls && m.preScrolls, `${width} px: wide blocks scroll by themselves ${JSON.stringify(m)}`);
      assert.equal(await page.evaluate(() => scrollY), 0, `${width} px: the toolbar stays in view on entry`);
    if (width === 360) {
      assert.ok(await page.evaluate(() => [...document.querySelectorAll('td, th')].every((c) => c.getBoundingClientRect().width >= 24)), 'table cells are not squeezed into columns of letters');
      await g.screenshot('reader-narrow', page);
    }
    }
    await session.send('Emulation.clearDeviceMetricsOverride');

    await page.emulateMedia({ forcedColors: 'active' });
    await page.evaluate(() => document.getElementById('exit').focus());
    await page.keyboard.press('Tab');
    const forced = await page.evaluate(() => {
      const style = (el) => getComputedStyle(el);
      const radio = (v) => document.querySelector(`[data-contrast=${v}]`);
      return {
        forced: matchMedia('(forced-colors: active)').matches, focus: style(document.activeElement).outlineStyle, button: style(document.getElementById('smaller')).borderTopStyle,
        cell: style(document.querySelector('td')).borderTopStyle,
        checked: style(radio('normal')).backgroundColor !== style(radio('high')).backgroundColor,
      };
    });
    assert.equal(forced.forced, true);
    assert.notEqual(forced.focus, 'none', 'focus ring in forced colors');
    assert.notEqual(forced.button, 'none', 'button border in forced colors');
    assert.notEqual(forced.cell, 'none', 'table border in forced colors');
    assert.ok(forced.checked, 'the chosen contrast is told apart in forced colors');
    await page.emulateMedia({ forcedColors: null });
  } finally {
    await g.ui.evaluate((i) => window.guppy.tabs.close(i), id).catch(() => {});
  }
});

test('French and light theme: every text of the page is translated, the empty view is drawn', { timeout: 240000 }, async () => {
  const fr = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'i18n', 'locales', 'fr.json'), 'utf8'));
  await invoke('settings_set', { patch: { language: 'fr', theme: 'light' } });
  try {
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/lang-fr.html');
    const id = await until(async () => { const t = await active(); return t.title === FR_TITLE && !t.loading ? t.id : null; }, 'French article loaded');
    assert.deepEqual(await toggle(), { state: 'entered' });
    const page = await readerPage();
    await until(async () => page.evaluate(() => document.documentElement.dataset.theme === 'light' && !document.documentElement.classList.contains('i18n-pending')), 'light and French');
    const seen = await page.evaluate(() => ({
      html: document.documentElement.lang, texts: [...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') || b.textContent.trim()), size: document.getElementById('size').textContent,
      groups: [document.querySelector('[role=toolbar]').getAttribute('aria-label'), document.querySelector('[role=radiogroup]').getAttribute('aria-label')], bg: getComputedStyle(document.body).backgroundColor,
    }));
    assert.equal(seen.html, 'fr');
    assert.deepEqual(seen.texts, [fr['reader.exit'], fr['reader.smaller'], fr['reader.larger'], fr['reader.contrast.normal'], fr['reader.contrast.high']]);
    assert.deepEqual(seen.groups, [fr['reader.tools'], fr['reader.contrast']]);
    assert.equal(seen.size, '18 px');
    assert.notEqual(seen.bg, 'rgb(0, 0, 0)');
    await g.screenshot('reader-fr-light', page);
    await leave();

    await open('/no-content.html', 'Start page');
    assert.deepEqual(await toggle(), { state: 'entered' });
    const empty = await readerPage();
    assert.equal(await empty.evaluate(() => document.querySelector('.reader-state p').textContent), fr['reader.empty']);
    assert.equal(await empty.evaluate(() => document.querySelector('.reader-state button').textContent), fr['reader.back']);
    await g.screenshot('reader-empty', empty);
    await leave();
    await g.ui.evaluate((i) => window.guppy.tabs.close(i), id);
  } finally {
    await invoke('settings_set', { patch: { language: 'en', theme: 'dark' } });
  }
});

test('a sleeping tab wakes on the same reading view, a 5 MB page opens within 3 s, closing the tab frees the article', { timeout: 240000 }, async () => {
  const id = await open('/article-noisy.html', 'The tidal garden | Example Daily');
  assert.deepEqual(await toggle(), { state: 'entered' });
  await readerPage();
  const before = await inReader('document.getElementById("reader").textContent');
  await g.ui.evaluate((u) => window.guppy.tabs.create(u), 'guppy://history');
  await until(async () => (await active()).id !== id, 'another tab in front');
  await invoke('palette_run', { kind: 'action', id: 'sleep-tabs', newTab: false });
  await until(async () => (await tabs()).find((t) => t.id === id).discarded, 'the reading tab sleeps');
  assert.equal(await invoke('test_reader_has', { id }), true, 'the article is kept while the tab sleeps');
  await g.ui.evaluate((i) => window.guppy.tabs.activate(i), id);
  await until(async () => !(await tabs()).find((t) => t.id === id).discarded, 'the tab woke up');
  await until(async () => inReader('document.getElementById("reader").textContent.length > 0').catch(() => false), 'reading view drawn again');
  assert.equal(await inReader('document.getElementById("reader").textContent'), before);
  assert.equal((await tabs()).find((t) => t.id === id).reader, true);
  await leave();

  await open('/big.html', 'Big page');
  const started = Date.now();
  assert.deepEqual(await toggle(), { state: 'entered' });
  await until(async () => inReader('document.querySelector(".reader-body")?.textContent.length > 100000').catch(() => false), 'the big article drawn', 3000);
  const took = Date.now() - started;
  assert.ok(took < 3000, `entering took ${took} ms`);
  assert.equal(await inReader('document.activeElement.localName'), 'article');
  await leave();

  await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/article-noisy.html');
  const closing = await until(async () => { const t = await active(); return t.title === 'The tidal garden | Example Daily' && !t.loading ? t.id : null; }, 'a tab to close');
  assert.deepEqual(await toggle(), { state: 'entered' });
  await readerPage();
  assert.equal(await invoke('test_reader_has', { id: closing }), true);
  await g.ui.evaluate((i) => window.guppy.tabs.close(i), closing);
  await until(async () => !(await invoke('test_reader_has', { id: closing })), 'the article is freed with the tab');
});
